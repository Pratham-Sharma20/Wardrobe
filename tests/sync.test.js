import { expect, it } from 'vitest';
import { mergeRecord } from '../src/sync/merge.js';

it('combines independent wears and keeps the later wear date', () => {
  const base = { wearCount: 3, lastWornAt: null };
  const local = { wearCount: 4, lastWornAt: '2026-01-01T12:00:00Z' };
  const peer = { wearCount: 4, lastWornAt: '2026-01-02T12:00:00Z' };
  expect(mergeRecord(base, local, peer)).toEqual({ value: { ...peer, wearCount: 5 } });
});

it('preserves both sides of an edit versus an offline deletion for review', () => {
  const base = { name: 'Coat' };
  expect(mergeRecord(base, null, { name: 'Wool coat' })).toEqual({ conflict: true });
  expect(mergeRecord(base, { name: 'Wool coat' }, null)).toEqual({ conflict: true });
  expect(mergeRecord(base, null, base)).toEqual({ value: null });
});

it('recovers a merged write whose acknowledgement was lost without reverting peer fields', async () => {
  const { IDBFactory } = await import('fake-indexeddb');
  const { createWardrobeStorage, DEFAULT_SETTINGS } = await import('../src/storage/indexedDb.js');
  const { synchronize } = await import('../src/sync/synchronize.js');
  const storage = createWardrobeStorage(new IDBFactory());
  const item = { id: 'a', name: 'Dress', fabric: 'cotton', photoDataUrl: null };
  await storage.initializeSync({ items: [item], outfits: [], settings: DEFAULT_SETTINGS });
  const records = new Map();
  let loseResponse = false;
  const api = {
    listRecords: async (kind) => ({ records: [...records.values()].filter(row => row.kind === kind) }),
    writeRecord: async (change) => {
      const key = change.kind + '/' + change.id;
      const previous = records.get(key);
      expect(change.base).toBe(previous?.rev ?? null);
      const rev = crypto.randomUUID();
      records.set(key, { ...change, rev, acks: { [change.device]: { mutation: change.mutation, rev } } });
      if (loseResponse) throw new Error('Lost acknowledgement');
      return { rev };
    },
  };
  const sync = () => synchronize(storage, api, new AbortController().signal, () => {}, rows => expect(rows).toEqual([]));
  await sync();
  const peer = records.get('items/a');
  records.set('items/a', { ...peer, rev: crypto.randomUUID(), value: { ...peer.value, fabric: 'linen' } });
  await storage.saveItem({ ...item, name: 'Blue dress' });
  loseResponse = true;
  await expect(sync()).rejects.toThrow('Lost acknowledgement');
  loseResponse = false;
  await storage.saveItem({ ...item, name: 'Weekend dress' });
  await sync();
  expect((await storage.loadAllData()).items[0]).toMatchObject({ name: 'Weekend dress', fabric: 'linen' });
  expect(records.get('items/a').value).toMatchObject({ name: 'Weekend dress', fabric: 'linen' });
});
