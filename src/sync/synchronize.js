import { DEFAULT_SETTINGS } from '../storage/indexedDb.js';
import { mergeRecord, sameRecord } from './merge.js';

async function photoDigest(data) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data));
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function synchronize(storage, api, signal, onChange, onConflict) {
  const { closet, checkpoints } = await storage.syncState();
  const device = checkpoints.find((row) => row.id === 'initialized').device;
  const bases = new Map(checkpoints.map((row) => [row.id, row]));
  const conflicts = [];
  const issues = [];
  for (const kind of ['items', 'outfits', 'settings']) {
    const rows = kind === 'settings' ? [closet.settings] : closet[kind];
    const localRows = new Map(rows.map((row) => [row.id, row]));
    const remoteRows = new Map();
    let after = '';
    do {
      const page = await api.listRecords(kind, after, signal);
      for (const row of page.records) remoteRows.set(row.id, row);
      after = page.next;
    } while (after);
    const ids = new Set([...localRows.keys(), ...remoteRows.keys()]);
    for (const id of ids) {
      signal.throwIfAborted();
      const original = localRows.get(id) ?? null;
      const base = bases.get(kind + '/' + id);
      const priorRev = base?.rev ?? null;
      let ancestor = base ? base.value : (kind === 'settings' && remoteRows.has(id) ? DEFAULT_SETTINGS : null);
      const remote = remoteRows.get(id) ?? { rev: null, value: null };
      let local = original;
      const photo = original?.photoDataUrl;
      if (kind === 'items' && original) {
        const { photoDataUrl, ...fields } = original;
        local = { ...fields, photoHash: photoDataUrl ? await photoDigest(photoDataUrl) : null };
      }
      const deviceValue = local;
      let needsReview = false;
      // Rebase edits made after sending onto what the server actually committed.
      // The submitted merge may itself include fields received from another device.
      if (base?.pending && remote.acks?.[device]?.mutation === base.pending.mutation) {
        const replay = mergeRecord(base.pending.observed, local, base.pending.value);
        needsReview = Boolean(replay.conflict);
        if (!needsReview) local = replay.value;
        ancestor = base.pending.value;
      }
      if (remote.rev === priorRev && sameRecord(local, remote.value)) continue;
      async function hydrate(value) {
        if (!value || kind !== 'items') return value;
        const { photoHash, ...fields } = value;
        let data = null;
        if (photoHash) {
          data = photoHash === deviceValue?.photoHash ? photo : await api.getPhoto(photoHash, signal);
          if (await photoDigest(data) !== photoHash) throw new Error('Photo verification failed.');
        }
        return { ...fields, photoDataUrl: data };
      }
      const untrackedDeletion = !base && remote.rev && remote.value === null && local;
      const merged = needsReview || untrackedDeletion ? { conflict: true } : mergeRecord(ancestor, local, remote.value);
      if (merged.conflict) {
        const cloud = await hydrate(remote.value);
        conflicts.push({ kind, id, local: original, cloud, resolve: async (keepLocal) => {
          signal.throwIfAborted();
          if (!await storage.applySync(kind, id, priorRev, original, keepLocal ? original : cloud, remote)) {
            throw new Error('Record changed. Review the latest versions.');
          }
          await onChange();
        } });
        continue;
      }
      const next = merged.value;
      let rev = remote.rev;
      if (!sameRecord(next, remote.value)) {
        try {
          if (next?.photoHash && next.photoHash !== remote.value?.photoHash) {
            const data = next.photoHash === deviceValue?.photoHash ? photo : (await hydrate(next)).photoDataUrl;
            await api.putPhoto(next.photoHash, data, signal);
          }
          const mutation = await storage.stageSync(kind, id, priorRev, deviceValue, next);
          ({ rev } = await api.writeRecord({ kind, id, base: remote.rev, value: next, mutation, device }, signal));
        } catch (error) {
          if (![409, 413, 422].includes(error.status)) throw error;
          issues.push((original?.name || id) + ': ' + error.message);
          continue;
        }
      }
      if (rev !== priorRev) {
        const nextLocal = await hydrate(next);
        signal.throwIfAborted();
        if (await storage.applySync(kind, id, priorRev, original, nextLocal, { rev, value: next })
            && !sameRecord(original, nextLocal)) await onChange();
      }
    }
  }
  onConflict(conflicts, issues);
}
