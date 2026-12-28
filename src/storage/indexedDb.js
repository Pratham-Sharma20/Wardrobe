import { sameRecord } from '../sync/merge.js';
import { DEFAULT_COLOR_PAIRS } from '../data/constants.js';

const DB_NAME = 'ai-wardrobe-local-db';
const DB_VERSION = 3;
const SYNC = 'sync';

export const STORES = {
  ITEMS: 'items',
  PHOTOS: 'photos',
  OUTFITS: 'outfits',
  SETTINGS: 'settings',
};

export const DEFAULT_SETTINGS = {
  id: 'user-settings',
  neglectedDaysThreshold: 30,
  colorPairs: DEFAULT_COLOR_PAIRS,
};

export class StorageError extends Error {
  constructor(message, code = 'STORAGE_ERROR', cause = null) {
    super(message);
    this.name = 'StorageError';
    this.code = code;
    this.cause = cause;
  }
}

function classifyError(err, fallbackMessage) {
  if (err instanceof StorageError) return err;
  const name = err?.name || '';
  if (name === 'QuotaExceededError') {
    return new StorageError(
      'Local browser storage is full. Export a backup, then remove unused items or large photos.',
      'QUOTA_EXCEEDED',
      err
    );
  }
  if (name === 'SecurityError' || name === 'InvalidStateError') {
    return new StorageError(
      'Local storage is blocked by browser privacy settings.',
      'STORAGE_BLOCKED',
      err
    );
  }
  return new StorageError(err?.message || fallbackMessage, 'STORAGE_ERROR', err);
}

const nonempty = (value) => typeof value === 'string' && value.trim().length > 0;
const stringList = (value) => Array.isArray(value) && value.every(nonempty);
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function validHistory(row) {
  return (row.wearCount == null || (Number.isSafeInteger(row.wearCount) && row.wearCount >= 0))
    && ['createdAt', 'updatedAt', 'lastWornAt'].every((key) => row[key] == null
      || (typeof row[key] === 'string' && Number.isFinite(Date.parse(row[key]))));
}

function validItem(item) {
  return nonempty(item.name) && validHistory(item)
    && ['category', 'color', 'fabric'].every((key) => item[key] == null || typeof item[key] === 'string')
    && ['archived', 'inLaundry'].every((key) => item[key] == null || typeof item[key] === 'boolean')
    && ['occasions', 'seasons', 'comfort', 'tags'].every((key) => item[key] == null || stringList(item[key]))
    && (item.price == null || (Number.isFinite(item.price) && item.price >= 0))
    && (item.photoDataUrl == null || (typeof item.photoDataUrl === 'string'
      && /^data:image[/][a-z0-9.+-]+;base64,[a-z0-9+/]+=*$/i.test(item.photoDataUrl)));
}

function validOutfit(outfit) {
  return validHistory(outfit) && nonempty(outfit.signature) && stringList(outfit.itemIds)
    && outfit.itemIds.length > 0 && new Set(outfit.itemIds).size === outfit.itemIds.length
    && (outfit.saved == null || typeof outfit.saved === 'boolean')
    && (outfit.feedback == null || ['like', 'dislike'].includes(outfit.feedback));
}

function validRows(rows, validate) {
  const ids = new Set();
  return Array.isArray(rows) && rows.every((row) => {
    if (!isRecord(row) || !nonempty(row.id) || ids.has(row.id)) return false;
    ids.add(row.id);
    return validate(row);
  });
}

function validSettings(settings) {
  if (!isRecord(settings)) return false;
  const { neglectedDaysThreshold: days, colorPairs: pairs } = settings;
  return (days === undefined || (Number.isInteger(days) && days >= 1 && days <= 365))
    && (pairs === undefined || (Array.isArray(pairs) && pairs.every((pair) => isRecord(pair)
      && nonempty(pair.a) && nonempty(pair.b) && ['great', 'good', 'clash'].includes(pair.rating))));
}

export function validateBackupPayload(payload) {
  if (!isRecord(payload) || ('app' in payload && payload.app !== 'ai-wardrobe')
      || ('version' in payload && payload.version !== 1)) {
    return { valid: false, error: 'Unrecognized wardrobe backup format or version.' };
  }
  if (!validRows(payload.items, validItem)) {
    return { valid: false, error: 'Backup contains invalid items or duplicate item IDs.' };
  }
  if (!validRows(payload.outfits ?? [], validOutfit)) {
    return { valid: false, error: 'Backup contains invalid outfits or duplicate outfit IDs.' };
  }
  if (payload.settings != null && !validSettings(payload.settings)) {
    return { valid: false, error: 'Backup contains invalid wardrobe settings.' };
  }
  return { valid: true, error: null };
}

function read(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * Creates an IndexedDB persistence adapter.
 * Accepts an optional idbFactory (defaults to globalThis.indexedDB) for testing.
 */
export function createWardrobeStorage(idbFactory = globalThis.indexedDB, dbName = DB_NAME) {
  function openDb() {
    return new Promise((resolve, reject) => {
      if (!idbFactory || typeof idbFactory.open !== 'function') {
        reject(
          new StorageError(
            'IndexedDB is not available in this environment. Changes cannot be saved locally.',
            'IDB_UNAVAILABLE'
          )
        );
        return;
      }

      let request;
      try {
        request = idbFactory.open(dbName, DB_VERSION);
      } catch (err) {
        reject(classifyError(err, 'Could not open local wardrobe database.'));
        return;
      }

      request.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains(SYNC)) db.createObjectStore(SYNC, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(STORES.ITEMS)) {
          db.createObjectStore(STORES.ITEMS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORES.PHOTOS)) {
          db.createObjectStore(STORES.PHOTOS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORES.OUTFITS)) {
          db.createObjectStore(STORES.OUTFITS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORES.SETTINGS)) {
          db.createObjectStore(STORES.SETTINGS, { keyPath: 'id' });
        }
      };

      request.onsuccess = (event) => {
        resolve(event.target.result);
      };

      request.onerror = (event) => {
        reject(classifyError(event.target?.error, 'Failed to open local wardrobe database.'));
      };
    });
  }

  // Only await IndexedDB requests inside operation, so the transaction stays active.
  async function transaction(names, mode, operation) {
    const db = await openDb();
    try {
      const tx = db.transaction(names, mode);
      let result;
      let failure;
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error ?? failure ?? new Error('Wardrobe transaction aborted.'));
        const abort = (err) => {
          failure ??= err;
          try {
            tx.abort();
          } catch (abortError) {
            // A failed request may have already started the automatic abort.
            if (abortError.name !== 'InvalidStateError') reject(abortError);
          }
        };
        try {
          Promise.resolve(operation(tx)).then((value) => { result = value; }, abort);
        } catch (err) {
          abort(err);
        }
      });
      return result;
    } catch (err) {
      throw classifyError(err, 'Wardrobe storage operation failed.');
    } finally {
      db.close();
    }
  }

  const allStores = Object.values(STORES);
  async function snapshot(tx) {
    const [items, photos, outfits, settings] = await Promise.all([
      read(tx.objectStore(STORES.ITEMS).getAll()),
      read(tx.objectStore(STORES.PHOTOS).getAll()),
      read(tx.objectStore(STORES.OUTFITS).getAll()),
      read(tx.objectStore(STORES.SETTINGS).get(DEFAULT_SETTINGS.id)),
    ]);
    const photosById = new Map(photos.map((photo) => [photo.id, photo.dataUrl]));
    return {
      items: items.map((item) => ({ archived: false, ...item, photoDataUrl: photosById.get(item.id) ?? null })),
      outfits,
      settings: { ...DEFAULT_SETTINGS, ...settings },
    };
  }

  function loadAllData() {
    return transaction(allStores, 'readonly', snapshot);
  }

  function putItem(tx, item) {
    const { photoDataUrl, ...record } = item;
    tx.objectStore(STORES.ITEMS).put(record);
    const photos = tx.objectStore(STORES.PHOTOS);
    if (photoDataUrl) {
      photos.put({ id: item.id, dataUrl: photoDataUrl, updatedAt: new Date().toISOString() });
    } else {
      photos.delete(item.id);
    }
  }

  function saveItem(item) {
    return transaction([STORES.ITEMS, STORES.PHOTOS], 'readwrite', (tx) => {
      putItem(tx, item);
      return item;
    });
  }

  function deleteItem(itemId) {
    return transaction([STORES.ITEMS, STORES.PHOTOS], 'readwrite', (tx) => {
      tx.objectStore(STORES.ITEMS).delete(itemId);
      tx.objectStore(STORES.PHOTOS).delete(itemId);
    });
  }

  function saveOutfit(outfit) {
    return transaction(STORES.OUTFITS, 'readwrite', (tx) => {
      tx.objectStore(STORES.OUTFITS).put(outfit);
      return outfit;
    });
  }

  function deleteOutfit(id) {
    return transaction(STORES.OUTFITS, 'readwrite', (tx) => { tx.objectStore(STORES.OUTFITS).delete(id); });
  }

  function saveSettings(settings) {
    const record = { ...DEFAULT_SETTINGS, ...settings, id: DEFAULT_SETTINGS.id };
    return transaction(STORES.SETTINGS, 'readwrite', (tx) => {
      tx.objectStore(STORES.SETTINGS).put(record);
      return record;
    });
  }

  async function exportBackup() {
    return { app: 'ai-wardrobe', version: 1, exportedAt: new Date().toISOString(), ...await loadAllData() };
  }

  async function importBackup(payload) {
    const validation = validateBackupPayload(payload);
    if (!validation.valid) throw new StorageError(validation.error, 'INVALID_BACKUP');
    return transaction(allStores, 'readwrite', (tx) => {
      for (const name of allStores) tx.objectStore(name).clear();
      for (const item of payload.items) putItem(tx, { archived: false, ...item });
      for (const outfit of payload.outfits ?? []) tx.objectStore(STORES.OUTFITS).put(outfit);
      tx.objectStore(STORES.SETTINGS).put({ ...DEFAULT_SETTINGS, ...payload.settings, id: DEFAULT_SETTINGS.id });
      return snapshot(tx);
    });
  }

  async function findOutfit(store, signature) {
    const records = await read(store.getAll());
    return records.find((record) => record.signature === signature);
  }

  function newOutfit(signature, itemIds, timestamp) {
    return {
      id: 'outfit-' + crypto.randomUUID(), signature, itemIds, saved: false, feedback: null,
      wearCount: 0, lastWornAt: null, createdAt: timestamp, updatedAt: timestamp,
    };
  }

  function patchOutfit(outfit, patch) {
    return transaction(STORES.OUTFITS, 'readwrite', async (tx) => {
      const store = tx.objectStore(STORES.OUTFITS);
      const now = new Date().toISOString();
      const existing = await findOutfit(store, outfit.signature);
      const record = existing ?? newOutfit(outfit.signature, outfit.itemIds, now);
      const updated = { ...record, ...patch, updatedAt: now };
      store.put(updated);
      return updated;
    });
  }

  function logWear(itemIds, signature = null) {
    return transaction([STORES.ITEMS, STORES.OUTFITS], 'readwrite', async (tx) => {
      const items = tx.objectStore(STORES.ITEMS);
      const outfits = tx.objectStore(STORES.OUTFITS);
      const previousItems = await Promise.all([...new Set(itemIds)].map((id) => read(items.get(id))));
      if (!previousItems.length || previousItems.some((item) => !item || item.inLaundry || item.archived)) {
        throw new StorageError('One or more pieces are unavailable for wear.');
      }
      const previousOutfit = signature ? await findOutfit(outfits, signature) : null;
      const now = new Date().toISOString();
      const increment = (row) => ({ ...row, wearCount: (row.wearCount ?? 0) + 1, lastWornAt: now, updatedAt: now });
      const updatedItems = previousItems.map(increment);
      for (const row of updatedItems) items.put(row);
      let updatedOutfit = null;
      if (signature) {
        updatedOutfit = increment(previousOutfit ?? newOutfit(signature, itemIds, now));
        outfits.put(updatedOutfit);
      }
      return { previousItems, previousOutfit, updatedItems, updatedOutfit };
    });
  }

  function undoWear({ previousItems, previousOutfit, updatedItems, updatedOutfit }) {
    return transaction([STORES.ITEMS, STORES.OUTFITS], 'readwrite', async (tx) => {
      const items = tx.objectStore(STORES.ITEMS);
      const outfits = tx.objectStore(STORES.OUTFITS);
      async function assertUnchanged(store, expected) {
        const current = await read(store.get(expected.id));
        if (!current || current.updatedAt !== expected.updatedAt || current.wearCount !== expected.wearCount) {
          throw new StorageError('This wear can no longer be undone because the wardrobe changed.');
        }
      }
      await Promise.all(updatedItems.map((item) => assertUnchanged(items, item)));
      if (updatedOutfit) await assertUnchanged(outfits, updatedOutfit);
      for (const item of previousItems) items.put(item);
      if (previousOutfit) outfits.put(previousOutfit);
      else if (updatedOutfit) outfits.delete(updatedOutfit.id);
    });
  }

  function initializeSync(payload) {
    return transaction([...allStores, SYNC], 'readwrite', async (tx) => {
      const journal = tx.objectStore(SYNC);
      if (await read(journal.get('initialized'))) return;
      for (const item of payload.items) putItem(tx, item);
      for (const outfit of payload.outfits) tx.objectStore(STORES.OUTFITS).put(outfit);
      tx.objectStore(STORES.SETTINGS).put(payload.settings);
      journal.put({ id: 'initialized', device: crypto.randomUUID() });
    });
  }

  function syncState() {
    return transaction([...allStores, SYNC], 'readonly', async (tx) => ({
      closet: await snapshot(tx),
      checkpoints: await read(tx.objectStore(SYNC).getAll()),
    }));
  }

  function stageSync(kind, id, priorRev, observed, value) {
    return transaction(SYNC, 'readwrite', async (tx) => {
      const journal = tx.objectStore(SYNC);
      const key = kind + '/' + id;
      const row = await read(journal.get(key)) ?? { id: key, kind, recordId: id, rev: null, value: null };
      if (row.rev !== priorRev) throw new Error('Checkpoint changed. Retry sync.');
      if (row.pending && sameRecord(row.pending.value, value)) return row.pending.mutation;
      const pending = { mutation: crypto.randomUUID(), observed, value };
      journal.put({ ...row, pending });
      return pending.mutation;
    });
  }

  // Commit the common ancestor together with its local record. A write made
  // while the network request was in flight remains available for the next pass.
  function applySync(kind, id, priorRev, observed, next, remote) {
    return transaction([...allStores, SYNC], 'readwrite', async (tx) => {
      const journal = tx.objectStore(SYNC);
      const key = kind + '/' + id;
      const prior = await read(journal.get(key));
      if ((prior?.rev ?? null) !== priorRev) return false;
      const store = tx.objectStore(kind);
      let current = await read(store.get(id)) ?? null;
      if (current && kind === STORES.ITEMS) {
        const photo = await read(tx.objectStore(STORES.PHOTOS).get(id));
        current = { archived: false, ...current, photoDataUrl: photo?.dataUrl ?? null };
      }
      if (kind === STORES.SETTINGS) current = { ...DEFAULT_SETTINGS, ...current };
      if (!sameRecord(current, observed)) return false;
      if (!sameRecord(current, next)) {
        if (next === null) {
          store.delete(id);
          if (kind === STORES.ITEMS) tx.objectStore(STORES.PHOTOS).delete(id);
        } else if (kind === STORES.ITEMS) putItem(tx, next);
        else store.put(next);
      }
      journal.put({ id: key, kind, recordId: id, rev: remote.rev, value: remote.value });
      return true;
    });
  }

  return {
    loadAllData, saveItem, deleteItem, saveOutfit, deleteOutfit, saveSettings,
    exportBackup, importBackup, patchOutfit, logWear, undoWear, initializeSync, syncState, stageSync, applySync,
  };
}
