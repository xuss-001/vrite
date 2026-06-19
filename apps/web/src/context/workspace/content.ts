import { Collection as LocalDBCollection } from "@signaldb/core";
import { createIndexedDBAdapter } from "./persistence";
import { Collection, Entry, client, currentWorkspaceID } from "#web/lib/client";
import solidReactivityAdapter from "@signaldb/solid";
import { useConnectivitySignal } from "@solid-primitives/connectivity";
import { ObjectId } from "bson";
import { toEntryID, toCollectionID } from "#web/lib/id";
import { LexoRank } from "lexorank";
import { createAsync, query } from "@solidjs/router";
import { ORPCError } from "@orpc/client";

const explorerTreeQuery = query(async (workspaceID: string) => {
  const explorerTree = await client.sync.getExplorerTree();

  return explorerTree;
}, "explorerTree");

const isNetworkError = (error: unknown): boolean => {
  return !(error instanceof ORPCError);
};

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const withRetry = async <T>(
  fn: () => Promise<T>,
  options: {
    maxRetries?: number;
    initialDelay?: number;
    shouldRetry?: (error: unknown) => boolean;
  } = {}
): Promise<T> => {
  const { maxRetries = 3, initialDelay = 1000, shouldRetry = isNetworkError } = options;

  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;

      if (attempt === maxRetries || !shouldRetry(error)) {
        throw error;
      }

      const delayMs = initialDelay * Math.pow(2, attempt);
      await delay(delayMs);
    }
  }

  throw lastError;
};
const useWorkspaceContent = () => {
  const explorerTree = createAsync(() => {
    const workspaceID = currentWorkspaceID();
    if (!workspaceID) return null;
    return explorerTreeQuery(workspaceID);
  });
  const entriesCollection = new LocalDBCollection<Entry>({
    persistence: createIndexedDBAdapter("entries", {
      databaseName: "andesine",
      prefix: "",
      storeName: "entries"
    }),
    reactivity: solidReactivityAdapter
  });
  const collectionsCollection = new LocalDBCollection<Collection>({
    persistence: createIndexedDBAdapter("collections", {
      databaseName: "andesine",
      prefix: "",
      storeName: "collections"
    }),
    reactivity: solidReactivityAdapter
  });
  const getContentTreeLevel = (ancestorID: string | null) => {
    const collections = () => {
      return collectionsCollection
        .find({
          ...(ancestorID === null
            ? { ancestors: { $size: 0 } }
            : {
                $and: [
                  { "ancestors.0": { $exists: true } },
                  {
                    $expr: {
                      $eq: [{ $last: "$ancestors" }, ancestorID]
                    }
                  }
                ]
              })
        })
        .fetch();
    };
    const entries = () => {
      return entriesCollection
        .find({
          ...(ancestorID === null
            ? { collectionID: { $exists: false } }
            : { collectionID: ancestorID })
        })
        .fetch();
    };

    return { collections, entries };
  };
  const isOnline = useConnectivitySignal();
  const readOnly = () => !isOnline();
  const loading = () => false;
  const getCollection = (id: string) => {
    return collectionsCollection.findOne({ id });
  };
  const getEntry = (id: string) => {
    return entriesCollection.findOne({ id });
  };
  const createEntry = async (collectionID?: string): Promise<Entry> => {
    const tempEntry: Entry = {
      id: toEntryID(new ObjectId()),
      order: `${LexoRank.min()}`,
      name: "Untitled",
      collectionID
    };
    entriesCollection.insert(tempEntry);

    try {
      const createdEntry = await withRetry(
        () =>
          client.entries.create({
            order: tempEntry.order,
            name: tempEntry.name,
            collectionID: tempEntry.collectionID
          }),
        { shouldRetry: isNetworkError }
      );

      entriesCollection.removeOne({ id: tempEntry.id });
      entriesCollection.insert(createdEntry);

      return createdEntry;
    } catch (error) {
      entriesCollection.removeOne({ id: tempEntry.id });
      throw error;
    }
  };
  const createCollection = async (collectionID?: string): Promise<Collection> => {
    const ancestors = collectionID
      ? [...(getCollection(collectionID)?.ancestors || []), collectionID]
      : [];
    const tempCollection: Collection = {
      id: toCollectionID(new ObjectId()),
      name: "Untitled",
      descendants: [],
      ancestors
    };

    collectionsCollection.insert(tempCollection);

    try {
      const createdCollection = await withRetry(
        () =>
          client.collections.create({
            name: tempCollection.name,
            ancestors: tempCollection.ancestors,
            descendants: tempCollection.descendants
          }),
        { shouldRetry: isNetworkError }
      );

      collectionsCollection.removeOne({ id: tempCollection.id });
      collectionsCollection.insert(createdCollection);

      return createdCollection;
    } catch (error) {
      collectionsCollection.removeOne({ id: tempCollection.id });
      throw error;
    }
  };
  const updateCollection = (collectionID: string, props: Partial<Collection>) => {
    const original = getCollection(collectionID);
    if (!original) return;

    const updated = { ...original, ...props };
    collectionsCollection.updateOne({ id: collectionID }, { $set: props });

    withRetry(() => client.collections.update(updated), {
      shouldRetry: isNetworkError
    }).catch((error) => {
      collectionsCollection.updateOne({ id: collectionID }, { $set: original });
    });
  };
  const updateEntry = (entryID: string, props: Partial<Entry>) => {
    const original = getEntry(entryID);

    if (!original) return;

    const updated = { ...original, ...props };

    entriesCollection.updateOne({ id: entryID }, { $set: props });

    withRetry(() => client.entries.update(updated), {
      shouldRetry: isNetworkError
    }).catch((error) => {
      entriesCollection.updateOne({ id: entryID }, { $set: original });
    });
  };
  const moveCollection = (collectionID: string, newParentID: string | null) => {
    const original = getCollection(collectionID);
    if (!original) return;

    const updatedAncestors = newParentID
      ? [...(getCollection(newParentID)?.ancestors || []), newParentID]
      : [];
    const updated = { ...original, ancestors: updatedAncestors };

    collectionsCollection.updateOne(
      { id: collectionID },
      { $set: { ancestors: updatedAncestors } }
    );

    withRetry(
      () =>
        client.collections.move({
          id: collectionID,
          newParentID
        }),
      { shouldRetry: isNetworkError }
    ).catch(() => {
      collectionsCollection.updateOne(
        { id: collectionID },
        { $set: { ancestors: original.ancestors } }
      );
    });
  };
  const moveEntry = (
    entryID: string,
    options: { collectionID?: string | null; order?: string }
  ) => {
    const original = getEntry(entryID);
    if (!original) return;

    const updated: Partial<Entry> = {};
    if (options.collectionID !== undefined) {
      updated.collectionID = options.collectionID ?? undefined;
    }
    if (options.order !== undefined) {
      updated.order = options.order;
    }

    entriesCollection.updateOne({ id: entryID }, { $set: updated });

    withRetry(
      () =>
        client.entries.move({
          id: entryID,
          order: options.order || original.order,
          collectionID: options.collectionID
        }),
      { shouldRetry: isNetworkError }
    ).catch(() => {
      entriesCollection.updateOne(
        { id: entryID },
        { $set: { collectionID: original.collectionID, order: original.order } }
      );
    });
  };
  const deleteCollections = (collectionIDs: string[]) => {
    const originals = collectionIDs
      .map((id) => collectionsCollection.findOne({ id }))
      .filter((c): c is Collection => c !== undefined);

    for (const id of collectionIDs) {
      collectionsCollection.removeOne({ id });
    }

    withRetry(() => client.collections.delete({ ids: collectionIDs }), {
      shouldRetry: isNetworkError
    }).catch(() => {
      for (const original of originals) {
        collectionsCollection.insert(original);
      }
    });
  };
  const deleteEntries = (entryIDs: string[]) => {
    const originals = entryIDs
      .map((id) => entriesCollection.findOne({ id }))
      .filter((e): e is Entry => e !== undefined);

    for (const id of entryIDs) {
      entriesCollection.removeOne({ id });
    }

    withRetry(() => client.entries.delete({ ids: entryIDs }), {
      shouldRetry: isNetworkError
    }).catch(() => {
      for (const original of originals) {
        entriesCollection.insert(original);
      }
    });
  };

  return {
    entriesCollection,
    collectionsCollection,
    loading,
    readOnly,
    getContentTreeLevel,
    getCollection,
    getEntry,
    createEntry,
    createCollection,
    updateCollection,
    updateEntry,
    moveCollection,
    moveEntry,
    deleteCollections,
    deleteEntries
  };
};

export { useWorkspaceContent };
