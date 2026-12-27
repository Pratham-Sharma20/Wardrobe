import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  createWardrobeStorage,
  StorageError,
  validateBackupPayload,
} from '../src/storage/indexedDb.js';

function createMockIndexedDb({ failOnPutErrorName = null } = {}) {
  const databases = new Map();

  function makeRequest() {
    return {
      result: null,
      error: null,
      onsuccess: null,
      onerror: null,
      onupgradeneeded: null,
    };
  }

  return {
    open(name) {
      const req = makeRequest();
      queueMicrotask(() => {
        let dbState = databases.get(name);
        const needsUpgrade = !dbState;
        if (!dbState) {
          dbState = { stores: new Map() };
          databases.set(name, dbState);
        }

        const db = {
          objectStoreNames: {
            contains: (storeName) => dbState.stores.has(storeName),
          },
          createObjectStore: (storeName) => {
            if (!dbState.stores.has(storeName)) {
              dbState.stores.set(storeName, new Map());
            }
          },
          close: () => {},
          transaction: (storeName) => {
            const tx = {
              error: null,
              oncomplete: null,
              onerror: null,
              onabort: null,
              objectStore: () => ({
                getAll: () => {
                  const r = makeRequest();
                  queueMicrotask(() => {
                    const map = dbState.stores.get(storeName) ?? new Map();
                    r.result = Array.from(map.values());
                    r.onsuccess?.({ target: r });
                    tx.oncomplete?.();
                  });
                  return r;
                },
                put: (value) => {
                  const r = makeRequest();
                  queueMicrotask(() => {
                    if (failOnPutErrorName) {
                      const err = new Error(`Simulated ${failOnPutErrorName}`);
                      err.name = failOnPutErrorName;
                      r.error = err;
                      tx.error = err;
                      r.onerror?.({ target: r });
                      tx.onerror?.({ target: tx });
                      return;
                    }
                    const map = dbState.stores.get(storeName);
                    map.set(value.id, structuredClone(value));
                    r.result = value.id;
                    r.onsuccess?.({ target: r });
                    tx.oncomplete?.();
                  });
                  return r;
                },
                delete: (key) => {
                  const r = makeRequest();
                  queueMicrotask(() => {
                    const map = dbState.stores.get(storeName);
                    map.delete(key);
                    r.onsuccess?.({ target: r });
                    tx.oncomplete?.();
                  });
                  return r;
                },
                clear: () => {
                  const r = makeRequest();
                  queueMicrotask(() => {
                    const map = dbState.stores.get(storeName);
                    map.clear();
                    r.onsuccess?.({ target: r });
                    tx.oncomplete?.();
                  });
                  return r;
                },
              }),
            };
            return tx;
          },
        };

        if (needsUpgrade && req.onupgradeneeded) {
          req.onupgradeneeded({ target: { result: db } });
        }
        req.result = db;
        req.onsuccess?.({ target: req });
      });
      return req;
    },
  };
}

test('IndexedDB storage CRUD, settings, and backup export/import work end-to-end', async () => {
  const storage = createWardrobeStorage(createMockIndexedDb());

  const initial = await storage.loadAllData();
  assert.equal(initial.items.length, 0);
  assert.equal(initial.outfits.length, 0);
  assert.equal(initial.settings.neglectedDaysThreshold, 30);

  const item = {
    id: 'item-1',
    name: 'Silk Kurta',
    category: 'kurta',
    color: 'ivory',
    photoDataUrl: 'data:image/webp;base64,AAAA',
    tags: ['festive', 'handloom'],
    wearCount: 0,
    archived: false,
  };

  await storage.saveItem(item);
  await storage.saveSettings({ neglectedDaysThreshold: 14 });
  await storage.saveOutfit({ id: 'outfit-1', signature: 'item-1', itemIds: ['item-1'], saved: true });

  const backup = await storage.exportBackup();
  assert.equal(backup.items.length, 1);
  assert.equal(backup.outfits.length, 1);
  assert.equal(backup.settings.neglectedDaysThreshold, 14);

  // Delete everything, then restore from backup
  await storage.deleteItem('item-1');
  await storage.deleteOutfit('outfit-1');
  const cleared = await storage.loadAllData();
  assert.equal(cleared.items.length, 0);

  const restored = await storage.importBackup(backup);
  assert.equal(restored.items.length, 1);
  assert.equal(restored.items[0].photoDataUrl, 'data:image/webp;base64,AAAA');
  assert.equal(restored.outfits.length, 1);
  assert.equal(restored.settings.neglectedDaysThreshold, 14);
});

test('validateBackupPayload and importBackup reject invalid payloads', async () => {
  assert.equal(validateBackupPayload(null).valid, false);
  assert.equal(validateBackupPayload({ items: [{ id: '1' }] }).valid, false);

  const storage = createWardrobeStorage(createMockIndexedDb());
  await assert.rejects(
    () => storage.importBackup({ bad: true }),
    (err) => err instanceof StorageError && err.code === 'INVALID_BACKUP'
  );
});

test('IndexedDB storage surfaces clear errors when unavailable or quota exceeded', async () => {
  const unavailable = createWardrobeStorage(null);
  await assert.rejects(
    () => unavailable.loadAllData(),
    (err) => err instanceof StorageError && err.code === 'IDB_UNAVAILABLE'
  );

  const quotaFull = createWardrobeStorage(
    createMockIndexedDb({ failOnPutErrorName: 'QuotaExceededError' })
  );
  await assert.rejects(
    () => quotaFull.saveItem({ id: 'item-x', name: 'Test' }),
    (err) => err instanceof StorageError && err.code === 'QUOTA_EXCEEDED'
  );
});
