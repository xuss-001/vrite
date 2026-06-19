import { UnderscoreID } from "./mongo";
import { jsonToBuffer, DocJSON } from "./content-processing/conversions";
import { ObjectId, Binary } from "mongodb";
import { LexoRank } from "lexorank";
import { FastifyInstance } from "fastify";
import { Context } from "./context";
import {
  blocks,
  embeds,
  getWorkspaceSettingsCollection,
  marks
} from "#collections/workspace-settings";
import { FullWorkspace, getWorkspacesCollection } from "#collections/workspaces";
import { getWorkspaceMembershipsCollection } from "#collections/workspace-memberships";
import { getRolesCollection } from "#collections/roles";
import { FullUser } from "#collections/users";
import {
  getContentGroupsCollection,
  getContentPieceVariantsCollection,
  getContentPiecesCollection,
  getContentVariantsCollection,
  getContentVersionsCollection,
  getContentsCollection,
  getVariantsCollection,
  getVersionsCollection,
  getWebhooksCollection,
  getTokensCollection,
  getTagsCollection,
  getSnippetsCollection,
  getSnippetContentsCollection,
  getCommentThreadsCollection,
  getCommentsCollection,
  getExtensionsCollection,
  getGitDataCollection,
  getTransformersCollection,
  getUserSettingsCollection
} from "#collections";
import initialContent from "#assets/initial-content.json";
import { updateSessionUser, updateSessionWorkspace } from "./session";

const createWorkspace = async (
  user: UnderscoreID<FullUser<ObjectId>>,
  fastify: FastifyInstance,
  config?: {
    name?: string;
    logo?: string;
    description?: string;
    newUser?: boolean;
    plan?: string;
  }
): Promise<{ workspaceId: ObjectId; contentPieceId?: ObjectId }> => {
  const db = fastify.mongo.db!;
  const workspacesCollection = getWorkspacesCollection(db);
  const workspaceSettingsCollection = getWorkspaceSettingsCollection(db);
  const workspaceMembershipsCollection = getWorkspaceMembershipsCollection(db);
  const contentPiecesCollection = getContentPiecesCollection(db);
  const contentsCollection = getContentsCollection(db);
  const rolesCollection = getRolesCollection(db);
  const contentGroupsCollection = getContentGroupsCollection(db);
  const adminRoleId = new ObjectId();
  const workspaceId = new ObjectId();
  const ideasContentGroupId = new ObjectId();
  const contentPieceId = new ObjectId();
  const contentGroups = [
    { _id: ideasContentGroupId, name: "Ideas", ancestors: [], descendants: [], workspaceId },
    { _id: new ObjectId(), name: "Drafts", ancestors: [], descendants: [], workspaceId },
    {
      _id: new ObjectId(),
      name: "Published",
      ancestors: [],
      descendants: [],
      workspaceId
    }
  ];
  const workspace: UnderscoreID<FullWorkspace<ObjectId>> = {
    name: config?.name || `${user.username}'s workspace`,
    _id: workspaceId,
    contentGroups: [],
    ...(config?.logo && { logo: config.logo }),
    ...(config?.description && { description: config.description }),
    ...(config?.newUser && {
      contentGroups: contentGroups.map(({ _id }) => _id)
    })
  };

  await workspaceSettingsCollection.insertOne({
    _id: new ObjectId(),
    workspaceId,
    blocks: [...blocks],
    embeds: [...embeds],
    marks: [...marks],
    prettierConfig: "{}"
  });
  await rolesCollection.insertMany([
    {
      _id: adminRoleId,
      name: "Admin",
      baseType: "admin",
      workspaceId,
      permissions: [
        "editContent",
        "editSnippets",
        "editMetadata",
        "manageDashboard",
        "manageTokens",
        "manageWebhooks",
        "manageWorkspace",
        "manageExtensions",
        "manageVariants"
      ]
    },
    {
      _id: new ObjectId(),
      name: "Viewer",
      baseType: "viewer",
      workspaceId,
      permissions: []
    }
  ]);
  await workspaceMembershipsCollection.insertOne({
    _id: new ObjectId(),
    workspaceId,
    userId: user._id,
    roleId: adminRoleId
  });
  await fastify.search.createTenant(workspaceId);

  if (fastify.hostConfig.billing) {
    const { customerId, subscription } = await fastify.billing.createCustomer({
      email: user.email,
      name: user.username,
      trial: config?.newUser,
      plan: config?.plan as "personal" | "team" | undefined
    });

    workspace.customerId = customerId;

    if (config?.newUser && subscription) {
      workspace.subscriptionStatus = subscription?.status;
      workspace.subscriptionPlan = "personal";
      workspace.subscriptionData = JSON.stringify(subscription);
      workspace.subscriptionExpiresAt = new Date(
        subscription.current_period_end * 1000
      ).toISOString();
    } else {
      workspace.subscriptionStatus = "canceled";
      workspace.subscriptionExpiresAt = new Date().toISOString();
    }
  }

  if (fastify.hostConfig.resend) {
    await fastify.email.addEmailToContactList(user.email, { username: user.username });
  }

  if (config?.newUser) {
    await contentGroupsCollection.insertMany(contentGroups);
    await contentPiecesCollection.insertOne({
      _id: contentPieceId,
      workspaceId,
      contentGroupId: ideasContentGroupId,
      title: "Hello World!",
      slug: "hello-world",
      members: [],
      tags: [],
      order: LexoRank.min().toString()
    });
    await contentsCollection.insertOne({
      _id: new ObjectId(),
      contentPieceId,
      content: new Binary(jsonToBuffer(initialContent as unknown as DocJSON))
    });
  }

  await workspacesCollection.insertOne(workspace);

  return { workspaceId, ...(config?.newUser && { contentPieceId }) };
};
const deleteWorkspace = async (workspaceId: ObjectId, ctx: Context): Promise<void> => {
  const { fastify, db } = ctx;
  const workspacesCollection = getWorkspacesCollection(db);
  const workspaceSettingsCollection = getWorkspaceSettingsCollection(db);
  const workspaceMembershipsCollection = getWorkspaceMembershipsCollection(db);
  const contentPiecesCollection = getContentPiecesCollection(db);
  const contentsCollection = getContentsCollection(db);
  const rolesCollection = getRolesCollection(db);
  const variantsCollection = getVariantsCollection(db);
  const contentPieceVariantsCollection = getContentPieceVariantsCollection(db);
  const contentVariantsCollection = getContentVariantsCollection(db);
  const versionsCollection = getVersionsCollection(db);
  const contentVersionsCollection = getContentVersionsCollection(db);
  const userSettingsCollection = getUserSettingsCollection(db);
  const webhooksCollection = getWebhooksCollection(db);
  const tokensCollection = getTokensCollection(db);
  const tagsCollection = getTagsCollection(db);
  const snippetsCollection = getSnippetsCollection(db);
  const snippetContentsCollection = getSnippetContentsCollection(db);
  const commentThreadsCollection = getCommentThreadsCollection(db);
  const commentsCollection = getCommentsCollection(db);
  const extensionsCollection = getExtensionsCollection(db);
  const gitDataCollection = getGitDataCollection(db);
  const transformersCollection = getTransformersCollection(db);
  const contentGroupsCollection = getContentGroupsCollection(db);

  const [contentPieceIds, snippetIds, affectedUserSettings, affectedUserIds] = await Promise.all([
    contentPiecesCollection
      .find({ workspaceId })
      .map(({ _id }) => _id)
      .toArray(),
    snippetsCollection
      .find({ workspaceId })
      .map(({ _id }) => _id)
      .toArray(),
    userSettingsCollection.find({ currentWorkspaceId: workspaceId }).toArray(),
    workspaceMembershipsCollection
      .find({ workspaceId })
      .map(({ userId }) => userId)
      .toArray()
  ]);

  await Promise.all([
    ...affectedUserSettings.map(async (userSetting) => {
      const alternativeMembership = await workspaceMembershipsCollection.findOne({
        userId: userSetting.userId,
        workspaceId: { $ne: workspaceId }
      });

      if (alternativeMembership) {
        await userSettingsCollection.updateOne(
          { _id: userSetting._id },
          { $set: { currentWorkspaceId: alternativeMembership.workspaceId } }
        );
      }
    }),
    ...affectedUserIds.map((userId) => updateSessionUser(ctx, `${userId}`))
  ]);

  await Promise.all([
    workspaceSettingsCollection.deleteOne({ workspaceId }),
    rolesCollection.deleteMany({ workspaceId }),
    workspaceMembershipsCollection.deleteMany({ workspaceId }),
    contentPiecesCollection.deleteMany({ workspaceId }),
    contentsCollection.deleteMany({ contentPieceId: { $in: contentPieceIds } }),
    variantsCollection.deleteMany({ workspaceId }),
    contentPieceVariantsCollection.deleteMany({ workspaceId }),
    contentVariantsCollection.deleteMany({ contentPieceId: { $in: contentPieceIds } }),
    versionsCollection.deleteMany({ workspaceId }),
    contentVersionsCollection.deleteMany({ workspaceId }),
    webhooksCollection.deleteMany({ workspaceId }),
    tokensCollection.deleteMany({ workspaceId }),
    tagsCollection.deleteMany({ workspaceId }),
    snippetsCollection.deleteMany({ workspaceId }),
    snippetContentsCollection.deleteMany({ snippetId: { $in: snippetIds } }),
    commentThreadsCollection.deleteMany({ workspaceId }),
    commentsCollection.deleteMany({ workspaceId }),
    extensionsCollection.deleteMany({ workspaceId }),
    gitDataCollection.deleteMany({ workspaceId }),
    transformersCollection.deleteMany({ workspaceId }),
    contentGroupsCollection.deleteMany({ workspaceId }),
    fastify.search.deleteTenant(workspaceId),
    fastify.billing.deleteCustomer(`${workspaceId}`)
  ]);

  await workspacesCollection.deleteOne({ _id: workspaceId });

  await fastify.redis.del(`workspace:${workspaceId}:sessions`);
};

export { createWorkspace, deleteWorkspace };
