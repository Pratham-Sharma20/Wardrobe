import { useState } from 'react';
import { createCloudClient } from '../api/cloudClient.js';
import { validateBackupPayload } from '../storage/indexedDb.js';
import { ConfirmDialog } from './ConfirmDialog.jsx';

import { apiUrl, sessionKey } from '../api/session.js';

function counts(snapshot) {
  const photos = snapshot.items.filter((item) => item.photoDataUrl).length;
  const quantity = (count, noun) => count + ' ' + noun + (count === 1 ? '' : 's');
  return quantity(snapshot.items.length, 'item') + ', ' + quantity(photos, 'photo')
    + ' and ' + quantity(snapshot.outfits.length, 'outfit record');
}

export function CloudBackupPanel({ exportLocal, restoreLocal, itemCount, outfitCount, session, setSession, enableSync, syncing }) {
  const [registering, setRegistering] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [preview, setPreview] = useState(null);
  const client = createCloudClient({ baseUrl: apiUrl, token: session?.accessToken });

  function changeSession(value) {
    setSession(value);
    setPreview(null);
    setPassword('');
    try {
      if (value) sessionStorage.setItem(sessionKey, JSON.stringify(value));
      else sessionStorage.removeItem(sessionKey);
    } catch {
      // Browser storage restrictions allow an in-memory session for this view.
    }
  }

  async function run(action) {
    if (busy) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      await action();
    } catch (err) {
      if (session && err.status === 401) {
        changeSession(null);
        setError('Your session ended. Sign in again to access your cloud backup.');
      } else {
        setError(err.message || 'Cloud request failed. Please retry.');
      }
    } finally {
      setBusy(false);
    }
  }

  async function prepare(kind) {
    const snapshot = kind === 'upload' ? await exportLocal() : await client.getBackup();
    const validation = validateBackupPayload(snapshot);
    if (!validation.valid) throw new Error(validation.error);
    setPreview({ kind, snapshot });
  }

  async function confirm() {
    const { kind, snapshot } = preview;
    setPreview(null);
    if (kind === 'sync') {
      await enableSync(snapshot);
    } else if (kind === 'upload') {
      const result = await client.saveBackup(snapshot);
      if (!result.verified) throw new Error('Cloud backup verification failed.');
      setStatus(`Backup verified for ${session.email}: ${counts(snapshot)}.`);
    } else if (kind === 'restore') {
      await restoreLocal(snapshot);
      setStatus(`Restored ${counts(snapshot)} from ${session.email}.`);
    } else {
      await client.deleteAccount();
      changeSession(null);
      setStatus('Cloud account and backup deleted. Your local closet is still available.');
    }
  }

  const uploading = preview?.kind === 'upload';
  const deleting = preview?.kind === 'delete';
  const connecting = preview?.kind === 'sync';
  let description = '';
  if (preview && session) {
    if (connecting) description = `Copy this browser’s ${counts(preview.snapshot)} into the synced closet for ${session.email}? Future edits, photos and deletions sync automatically while signed in. Signing out returns to the original local closet.`;
    else if (deleting) description = `Permanently delete the account for ${session.email} and all its cloud data?`;
    else if (uploading) description = `Send ${counts(preview.snapshot)}, including photo contents, wear history and settings, to ${session.email}? This replaces this account’s previous cloud backup.`;
    else description = `Restore ${counts(preview.snapshot)} from ${session.email}? This replaces this browser’s ${itemCount} items and ${outfitCount} outfit records, photos and settings.`;
  }

  return (
    <section className="panel-card" aria-labelledby="backup-heading">
      <h3 id="backup-heading">Cloud backup</h3>
      {session ? (
        <>
          <p>Signed in as <strong>{session.email}</strong></p>
          <div className="section-actions">
            {!syncing && <button className="btn btn-primary" disabled={busy} onClick={() => run(async () => {
              setPreview({ kind: 'sync', snapshot: await exportLocal() });
            })}>Enable ongoing sync</button>}
            <button className="btn btn-primary" disabled={busy} onClick={() => run(() => prepare('upload'))}>Back up closet</button>
            <button className="btn btn-secondary" disabled={busy} onClick={() => run(() => prepare('restore'))}>Restore from cloud</button>
            <button className="btn btn-ghost" disabled={busy} onClick={() => { changeSession(null); setError(''); setStatus('Signed out.'); }}>Sign out</button>
            <button className="btn btn-ghost btn-ghost-danger" disabled={busy} onClick={() => setPreview({ kind: 'delete' })}>Delete cloud account</button>
          </div>
        </>
      ) : (
        <form onSubmit={(event) => {
          event.preventDefault();
          run(async () => changeSession(await (registering ? client.register : client.login)(email.trim(), password)));
        }}>
          <p className="panel-desc">Sign in to back up this closet or restore a saved backup.</p>
          <div className="form-grid">
            <div className="form-field">
              <label htmlFor="cloud-email">Email</label>
              <input id="cloud-email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div className="form-field">
              <label htmlFor="cloud-password">Password</label>
              <input id="cloud-password" type="password" autoComplete={registering ? 'new-password' : 'current-password'}
                minLength={registering ? 6 : undefined} required value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
          </div>
          <div className="section-actions">
            <button type="submit" className="btn btn-primary" disabled={busy}>{registering ? 'Register account' : 'Sign in'}</button>
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => { setRegistering(!registering); setError(''); }}>
              {registering ? 'Use existing account' : 'Create an account'}
            </button>
          </div>
        </form>
      )}
      {busy && <p role="status">Working…</p>}
      {error && <p role="alert" className="field-error">{error}</p>}
      {status && <p role="status">{status}</p>}
      <ConfirmDialog open={Boolean(preview)} title={connecting ? 'Enable ongoing sync?' : deleting ? 'Delete cloud account?' : uploading ? 'Replace cloud backup?' : 'Replace local closet?'}
        message={description} confirmLabel={connecting ? 'Start syncing' : deleting ? 'Delete account' : uploading ? 'Upload backup' : 'Restore backup'}
        onConfirm={() => run(confirm)} onCancel={() => setPreview(null)} />
    </section>
  );
}
