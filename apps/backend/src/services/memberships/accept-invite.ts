import {
  invitesDB,
  membershipDB,
  toMembershipID,
  toRoleID,
  toUserID,
  toWorkspaceID,
  usersDB,
  workspacesDB
} from "#backend/db";
import { createHash } from "node:crypto";
import { ObjectId } from "mongodb";
import { Auth } from "#backend/services/auth";
import { ORPCError } from "@orpc/server";

const acceptInvite = async (input: {
  token: string;
  userID: string;
}): Promise<{
  workspaceID: string;
  workspaceName: string;
  alreadyAccepted?: boolean;
  alreadyMember?: boolean;
  membership: { id: string; userID: string; roleID: string };
}> => {
  const tokenHash = createHash("sha256").update(input.token).digest("hex");

  const invite = await invitesDB.findOne({
    token: tokenHash
  });

  if (!invite) {
    throw new ORPCError("BAD_REQUEST", { message: "Invalid or expired invite" });
  }

  if (invite.status === "accepted") {
    const userID = new ObjectId(input.userID);
    const user = await usersDB.findOne({ _id: userID });
    const userEmail = (user?.email || "").trim().toLowerCase();
    const inviteEmail = invite.email.trim().toLowerCase();
    const isInvitedUser = userEmail === inviteEmail;

    const workspace = await workspacesDB.findOne({ _id: invite.workspaceID });
    const existingMembership = await membershipDB.findOne({
      userID,
      workspaceID: invite.workspaceID
    });

    if (isInvitedUser) {
      if (existingMembership && workspace) {
        return {
          workspaceID: toWorkspaceID(workspace._id),
          workspaceName: workspace.name,
          alreadyAccepted: true,
          membership: {
            id: toMembershipID(existingMembership._id),
            userID: toUserID(existingMembership.userID),
            roleID: toRoleID(existingMembership.roleID)
          }
        };
      }

      if (workspace) {
        throw new ORPCError("BAD_REQUEST", {
          message: `You were previously a member of ${workspace.name} but have been removed. This invite link has already been used. Please ask a workspace admin to send you a new invite.`
        });
      }

      throw new ORPCError("BAD_REQUEST", {
        message: "This invite has already been used"
      });
    }

    if (existingMembership && workspace) {
      return {
        workspaceID: toWorkspaceID(workspace._id),
        workspaceName: workspace.name,
        alreadyMember: true,
        membership: {
          id: toMembershipID(existingMembership._id),
          userID: toUserID(existingMembership.userID),
          roleID: toRoleID(existingMembership.roleID)
        }
      };
    }

    throw new ORPCError("BAD_REQUEST", {
      message: "This invite was sent to a different email address. It has already been accepted."
    });
  }

  if (invite.status === "expired") {
    throw new ORPCError("BAD_REQUEST", { message: "Invite has expired" });
  }

  if (invite.expiresAt < new Date()) {
    await invitesDB.updateOne({ _id: invite._id }, { $set: { status: "expired" } });

    throw new ORPCError("BAD_REQUEST", { message: "Invite has expired" });
  }

  const userID = new ObjectId(input.userID);
  const [workspace, user] = await Promise.all([
    workspacesDB.findOne({ _id: invite.workspaceID }),
    usersDB.findOne({ _id: userID })
  ]);

  if (!workspace) {
    throw new ORPCError("NOT_FOUND", { message: "Workspace not found" });
  }

  if (!user) {
    throw new ORPCError("UNAUTHORIZED", { message: "User not found" });
  }

  if ((user.email || "").trim().toLowerCase() !== invite.email.trim().toLowerCase()) {
    throw new ORPCError("FORBIDDEN", {
      message: `This invite was sent to ${invite.email}. Sign in with that account to accept it.`
    });
  }

  const existingMembership = await membershipDB.findOne({
    userID,
    workspaceID: invite.workspaceID
  });

  if (existingMembership) {
    await invitesDB.updateOne({ _id: invite._id }, { $set: { status: "accepted" } });

    return {
      workspaceID: toWorkspaceID(workspace._id),
      workspaceName: workspace.name,
      alreadyAccepted: true,
      membership: {
        id: toMembershipID(existingMembership._id),
        userID: toUserID(existingMembership.userID),
        roleID: toRoleID(existingMembership.roleID)
      }
    };
  }

  const membershipID = new ObjectId();
  await membershipDB.insertOne({
    _id: membershipID,
    userID,
    workspaceID: invite.workspaceID,
    roleID: invite.roleID
  });

  await invitesDB.updateOne({ _id: invite._id }, { $set: { status: "accepted" } });

  await usersDB.updateOne({ _id: userID }, { $set: { currentWorkspaceID: invite.workspaceID } });

  await Auth.invalidateSessionData({
    userID: input.userID,
    workspaceID: toWorkspaceID(workspace._id)
  });

  return {
    workspaceID: toWorkspaceID(workspace._id),
    workspaceName: workspace.name,
    membership: {
      id: toMembershipID(membershipID),
      userID: toUserID(userID),
      roleID: toRoleID(invite.roleID)
    }
  };
};

export { acceptInvite };
