import { DEFAULT_COLOR_PAIRS } from '../data/constants.js';

const DB_NAME = 'ai-wardrobe-local-db';
const DB_VERSION = 2;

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

/**
 * Validates an imported backup JSON object.
 */
export function validateBackupPayload(payload) {
  if (!payload || typeof payload !== 'object') {
    return { valid: false, error: 'Backup file is not a valid JSON object.' };
  }
  if (!Array.isArray(payload.items)) {
    return { valid: false, error: 'Backup file is missing an "items" list.' };
  }
  if (payload.outfits != null && !Array.isArray(payload.outfits)) {
    return { valid: false, error: 'Backup file has an invalid "outfits" field.' };
  }
  for (const item of payload.items) {
    if (!item || typeof item !== 'object' || !item.id || !item.name) {
      return { valid: false, error: 'Backup contains an item missing required id or name.' };
    }
  }
  return { valid: true, error: null };
}

/**
 * Creates an IndexedDB persistence adapter.
 * Accepts an optional idbFactory (defaults to globalThis.indexedDB) for testing.
 */
export function createWardrobeStorage(idbFactory = globalThis.indexedDB) {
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
        request = idbFactory.open(DB_NAME, DB_VERSION);
      } catch (err) {
        reject(classifyError(err, 'Could not open local wardrobe database.'));
        return;
      }

      request.onupgradeneeded = (event) => {
        const db = event.target.result;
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

  async function withStore(storeName, mode, operation) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      let tx;
      try {
        tx = db.transaction(storeName, mode);
      } catch (err) {
        db.close?.();
        reject(classifyError(err, `Failed to start ${mode} transaction on ${storeName}.`));
        return;
      }

      const store = tx.objectStore(storeName);
      let result;

      tx.oncomplete = () => {
        db.close?.();
        resolve(result);
      };

      tx.onerror = (event) => {
        db.close?.();
        reject(classifyError(event.target?.error || tx.error, `Storage error in ${storeName}.`));
      };

      tx.onabort = (event) => {
        db.close?.();
        reject(classifyError(event.target?.error || tx.error, `Storage transaction aborted in ${storeName}.`));
      };

      try {
        const req = operation(store);
        if (req && typeof req === 'object' && 'onsuccess' in req) {
          req.onsuccess = () => {
            result = req.result;
          };
          req.onerror = (event) => {
            reject(classifyError(event.target?.error, `Request failed in ${storeName}.`));
          };
        } else {
          result = req;
        }
      } catch (err) {
        reject(classifyError(err, `Operation failed in ${storeName}.`));
      }
    });
  }

  async function getAll(storeName) {
    const rows = await withStore(storeName, 'readonly', (store) => store.getAll());
    return Array.isArray(rows) ? rows : [];
  }

  async function loadAllData() {
    const [items, photos, outfits, settingsRows] = await Promise.all([
      getAll(STORES.ITEMS),
      getAll(STORES.PHOTOS),
      getAll(STORES.OUTFITS),
      getAll(STORES.SETTINGS),
    ]);

    const photoMap = Object.fromEntries(photos.map((p) => [p.id, p.dataUrl]));
    const hydratedItems = items.map((item) => ({
      archived: false,
      ...item,
      photoDataUrl: photoMap[item.id] ?? null,
    }));

    const storedSettings = settingsRows.find((s) => s.id === DEFAULT_SETTINGS.id);
    const settings = {
      ...DEFAULT_SETTINGS,
      ...storedSettings,
      colorPairs: storedSettings?.colorPairs ?? DEFAULT_SETTINGS.colorPairs,
    };

    return { items: hydratedItems, outfits, settings };
  }

  async function saveItem(item) {
    const { photoDataUrl, ...record } = item;
    await withStore(STORES.ITEMS, 'readwrite', (store) => store.put(record));

    if (photoDataUrl) {
      await withStore(STORES.PHOTOS, 'readwrite', (store) =>
        store.put({ id: item.id, dataUrl: photoDataUrl, updatedAt: new Date().toISOString() })
      );
    } else {
      await withStore(STORES.PHOTOS, 'readwrite', (store) => store.delete(item.id));
    }

    return item;
  }

  async function deleteItem(itemId) {
    await withStore(STORES.ITEMS, 'readwrite', (store) => store.delete(itemId));
    await withStore(STORES.PHOTOS, 'readwrite', (store) => store.delete(itemId));
  }

  async function saveOutfit(outfit) {
    await withStore(STORES.OUTFITS, 'readwrite', (store) => store.put(outfit));
    return outfit;
  }

  async function deleteOutfit(outfitId) {
    await withStore(STORES.OUTFITS, 'readwrite', (store) => store.delete(outfitId));
  }

  async function saveSettings(settings) {
    const record = { ...DEFAULT_SETTINGS, ...settings, id: DEFAULT_SETTINGS.id };
    await withStore(STORES.SETTINGS, 'readwrite', (store) => store.put(record));
    return record;
  }

  async function exportBackup() {
    const data = await loadAllData();
    return {
      app: 'ai-wardrobe',
      version: 1,
      exportedAt: new Date().toISOString(),
      items: data.items,
      outfits: data.outfits,
      settings: data.settings,
    };
  }

  async function importBackup(payload) {
    const validation = validateBackupPayload(payload);
    if (!validation.valid) {
      throw new StorageError(validation.error, 'INVALID_BACKUP');
    }

    // Clear existing stores before restoring so backup is a clean restore
    await Promise.all([
      withStore(STORES.ITEMS, 'readwrite', (store) => store.clear()),
      withStore(STORES.PHOTOS, 'readwrite', (store) => store.clear()),
      withStore(STORES.OUTFITS, 'readwrite', (store) => store.clear()),
    ]);

    for (const item of payload.items) {
      await saveItem({ archived: false, ...item });
    }

    for (const outfit of payload.outfits ?? []) {
      await saveOutfit(outfit);
    }

    if (payload.settings) {
      await saveSettings(payload.settings);
    }

    return loadAllData();
  }

  return {
    loadAllData,
    saveItem,
    deleteItem,
    saveOutfit,
    deleteOutfit,
    saveSettings,
    exportBackup,
    importBackup,
  };
}
