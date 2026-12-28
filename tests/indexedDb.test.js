import assert from 'node:assert/strict';
import { test, vi } from 'vitest';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import {
  createWardrobeStorage,
  StorageError,
  validateBackupPayload,
} from '../src/storage/indexedDb.js';

test('IndexedDB storage CRUD, settings, and backup export/import work end-to-end', async () => {
  const storage = createWardrobeStorage(new IDBFactory());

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

  const storage = createWardrobeStorage(new IDBFactory());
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

  const quotaFull = createWardrobeStorage(new IDBFactory());
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(() => {
    throw new DOMException('Simulated full disk', 'QuotaExceededError');
  });
  try {
    await assert.rejects(
      () => quotaFull.saveItem({ id: 'item-x', name: 'Test' }),
      (err) => err instanceof StorageError && err.code === 'QUOTA_EXCEEDED'
    );
  } finally {
    vi.restoreAllMocks();
  }
});

// Replace one put with two inserts of the same key. IndexedDB rejects the second
// request asynchronously, after the preceding writes in the transaction ran.
async function failWrite(storeName, action) {
  const original = IDBObjectStore.prototype.put;
  let injected = false;
  const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (record) {
    if (this.name === storeName && !injected) {
      injected = true;
      this.delete(record.id);
      this.add(record);
      return this.add(record);
    }
    return original.call(this, record);
  });
  try {
    await assert.rejects(action, StorageError);
    assert.equal(injected, true);
  } finally {
    spy.mockRestore();
  }
}

const originalBackup = {
  items: [
    { id: 'a', name: 'Scarf', photoDataUrl: 'data:image/png;base64,AAAA', wearCount: 3 },
    { id: 'b', name: 'Coat', wearCount: 1 },
  ],
  outfits: [{ id: 'ab', signature: 'a|b', itemIds: ['a', 'b'], saved: true, wearCount: 2 }],
  settings: { neglectedDaysThreshold: 14, colorPairs: [] },
};

test('a late restore failure preserves all four stores when reopened', async () => {
  const db = new IDBFactory();
  const storage = createWardrobeStorage(db);
  const before = await storage.importBackup(originalBackup);
  await failWrite('settings', () => storage.importBackup({
    items: [{ id: 'new', name: 'Dress', photoDataUrl: 'data:image/webp;base64,BBBB' }],
    outfits: [], settings: { neglectedDaysThreshold: 7 },
  }));
  assert.deepEqual(await createWardrobeStorage(db).loadAllData(), before);
});

test('invalid backups leave the existing closet intact and legacy backups can reference removed items', async () => {
  const storage = createWardrobeStorage(new IDBFactory());
  const before = await storage.importBackup(originalBackup);
  for (const invalid of [
    { version: 2 }, { items: [before.items[0], before.items[0]] }, { outfits: [{ id: 'broken' }] },
    { items: [{ ...before.items[0], photoDataUrl: 'broken' }] }, { settings: { colorPairs: [{}] } },
  ]) {
    await assert.rejects(() => storage.importBackup({ ...originalBackup, ...invalid }),
      (err) => err.code === 'INVALID_BACKUP');
    assert.deepEqual(await storage.loadAllData(), before);
  }
  const legacy = await storage.importBackup({ items: [], outfits: originalBackup.outfits });
  assert.deepEqual(legacy.outfits, before.outfits);
  assert.equal(legacy.settings.neglectedDaysThreshold, 30);
});

test('failed photo, outfit wear and undo writes preserve the complete committed closet', async () => {
  const db = new IDBFactory();
  const storage = createWardrobeStorage(db);
  const before = await storage.importBackup(originalBackup);
  await failWrite('photos', () => storage.saveItem({ ...before.items[0], name: 'Changed' }));
  assert.deepEqual(await storage.loadAllData(), before);
  await failWrite('outfits', () => storage.logWear(['a', 'b'], 'a|b'));
  assert.deepEqual(await storage.loadAllData(), before);

  const change = await storage.logWear(['a', 'b'], 'a|b');
  const worn = await storage.loadAllData();
  assert.deepEqual(worn.items.map((row) => row.wearCount), [4, 2]);
  assert.equal(worn.outfits[0].wearCount, 3);
  await failWrite('outfits', () => storage.undoWear(change));
  assert.deepEqual(await createWardrobeStorage(db).loadAllData(), worn);
  await storage.undoWear(change);
  assert.deepEqual(await createWardrobeStorage(db).loadAllData(), before);
});

test('concurrent logs use committed counts, stale undo is rejected, and unsaving preserves history', async () => {
  const storage = createWardrobeStorage(new IDBFactory());
  await storage.importBackup(originalBackup);
  const [first, second] = await Promise.all([
    storage.logWear(['a', 'b'], 'a|b'), storage.logWear(['a', 'b'], 'a|b'),
  ]);
  const state = await storage.loadAllData();
  assert.deepEqual(state.items.map((row) => row.wearCount), [5, 3]);
  assert.equal(state.outfits[0].wearCount, 4);
  await assert.rejects(() => storage.undoWear(first), /no longer be undone/);
  assert.deepEqual(await storage.loadAllData(), state);
  await storage.undoWear(second);
  await storage.patchOutfit(state.outfits[0], { saved: false });
  const [unsaved] = (await storage.loadAllData()).outfits;
  assert.equal(unsaved.saved, false);
  assert.equal(unsaved.wearCount, 3);
});

test('undo restores a single item and removes an outfit created solely for that wear', async () => {
  const storage = createWardrobeStorage(new IDBFactory());
  const before = await storage.importBackup({ items: originalBackup.items });
  for (const change of [() => storage.logWear(['a']), () => storage.logWear(['a', 'b'], 'a|b')]) {
    await storage.undoWear(await change());
    assert.deepEqual(await storage.loadAllData(), before);
  }
});
