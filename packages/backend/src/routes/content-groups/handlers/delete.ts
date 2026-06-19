import { z } from "zod";
import { ObjectId } from "mongodb";
import { AuthenticatedContext } from "#lib/middleware";
import {
  getWorkspacesCollection,
  getContentGroupsCollection,
  getContentPiecesCollection,
  getContentsCollection,
  getContentPieceVariantsCollection,
  getContentVariantsCollection,
  FullContentGroup,
  contentGroup,
  getVersionsCollection,
  getContentVersionsCollection
} from "#collections";
import { publishContentGroupEvent, publishContentPieceEvent } from "#events";
import { errors } from "#lib/errors";
import { UnderscoreID } from "#lib/mongo";

declare module "fastify" {
  interface RouteCallbacks {
    "contentGroups.delete": {
      ctx: AuthenticatedContext;
      data: {
        contentGroup: UnderscoreID<FullContentGroup<ObjectId>>;
        contentPieceIds: ObjectId[];
      };
    };
  }
}

const inputSchema = contentGroup.pick({ id: true });
const handler = async (
  ctx: AuthenticatedContext,
  input: z.infer<typeof inputSchema>
): Promise<void> => {
  const workspacesCollection = getWorkspacesCollection(ctx.db);
  const contentGroupsCollection = getContentGroupsCollection(ctx.db);
  const contentPiecesCollection = getContentPiecesCollection(ctx.db);
  const contentsCollection = getContentsCollection(ctx.db);
  const contentPieceVariantsCollection = getContentPieceVariantsCollection(ctx.db);
  const contentVariantsCollection = getContentVariantsCollection(ctx.db);
  const versionsCollection = getVersionsCollection(ctx.db);
  const contentVersionsCollection = getContentVersionsCollection(ctx.db);
  const contentGroupId = new ObjectId(input.id);
  const contentGroup = await contentGroupsCollection.findOne({
    _id: contentGroupId,
    workspaceId: ctx.auth.workspaceId
  });

  if (!contentGroup) throw errors.notFound("contentGroup");

  if (contentGroup.ancestors.length > 0) {
    await contentGroupsCollection.updateOne(
      { _id: contentGroup.ancestors[contentGroup.ancestors.length - 1] },
      { $pull: { descendants: contentGroupId } }
    );
  } else {
    await workspacesCollection.updateOne(
      { _id: ctx.auth.workspaceId },
      { $pull: { contentGroups: contentGroupId } }
    );
  }

  const nestedContentGroups = await contentGroupsCollection
    .find({
      ancestors: contentGroupId
    })
    .map(({ _id }) => _id)
    .toArray();
  const deletedContentGroupIds = [contentGroupId, ...nestedContentGroups];
  const contentPiecesWithGroup = await contentPiecesCollection
    .find({ contentGroupId: { $in: deletedContentGroupIds } })
    .project({ _id: true, contentGroupId: true })
    .toArray();
  const contentPieceIds = contentPiecesWithGroup.map(({ _id }) => _id);

  await contentGroupsCollection.deleteMany({
    _id: { $in: deletedContentGroupIds },
    workspaceId: ctx.auth.workspaceId
  });
  await contentPiecesCollection.deleteMany({
    _id: { $in: contentPieceIds },
    workspaceId: ctx.auth.workspaceId
  });
  await contentsCollection.deleteMany({
    contentPieceId: { $in: contentPieceIds }
  });
  await contentPieceVariantsCollection.deleteMany({
    contentPieceId: { $in: contentPieceIds },
    workspaceId: ctx.auth.workspaceId
  });
  await contentVariantsCollection.deleteMany({
    contentPieceId: { $in: contentPieceIds }
  });
  await versionsCollection.deleteMany({
    contentPieceId: { $in: contentPieceIds },
    workspaceId: ctx.auth.workspaceId
  });
  await contentVersionsCollection.deleteMany({
    contentPieceId: { $in: contentPieceIds }
  });
  publishContentGroupEvent(ctx, `${ctx.auth.workspaceId}`, {
    action: "delete",
    userId: `${ctx.auth.userId}`,
    data: input
  });
  contentPiecesWithGroup.forEach(({ _id, contentGroupId: pieceContentGroupId }) => {
    publishContentPieceEvent(ctx, `${pieceContentGroupId}`, {
      action: "delete",
      userId: `${ctx.auth.userId}`,
      data: { id: `${_id}` }
    });
  });
  ctx.fastify.routeCallbacks.run("contentGroups.delete", ctx, {
    contentGroup,
    contentPieceIds
  });
};

export { inputSchema, handler };
