import { createCloudClient } from './api/cloudClient.js';
import { synchronize } from './sync/synchronize.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './App.css';
import { apiUrl, loadSession } from './api/session.js';
import { CloudBackupPanel } from './components/CloudBackupPanel.jsx';
import { ClosetView } from './components/ClosetView.jsx';
import { ConfirmDialog } from './components/ConfirmDialog.jsx';
import { InsightsView } from './components/InsightsView.jsx';
import { ItemFormModal } from './components/ItemFormModal.jsx';
import { OutfitStudioView } from './components/OutfitStudioView.jsx';
import { SAMPLE_ITEMS } from './data/constants.js';
import { getWardrobeStats } from './engine/analytics.js';
import { createWardrobeStorage, DEFAULT_SETTINGS, validateBackupPayload } from './storage/indexedDb.js';
import { processPhotoFile } from './utils/photo.js';

export default function App() {
  const [session, setSession] = useState(loadSession);
  const [activated, setActivated] = useState(0);
  const account = session && 'wardrobe-sync/' + apiUrl + '/' + session.userId;
  let synced = false;
  try { synced = account && localStorage.getItem(account) === 'enabled'; } catch { /* local-only mode */ }
  const scope = synced ? account : undefined;
  const storage = useMemo(() => createWardrobeStorage(globalThis.indexedDB, scope), [scope]);
  async function enableSync(snapshot) {
    const target = createWardrobeStorage(globalThis.indexedDB, account);
    await target.initializeSync(snapshot);
    localStorage.setItem(account, 'enabled');
    setActivated(activated + 1);
  }
  return <Wardrobe key={scope || 'local'} storage={storage} session={session} setSession={setSession}
    synced={Boolean(synced)} enableSync={enableSync} />;
}

function Wardrobe({ storage, session, setSession, synced, enableSync }) {

  const [items, setItems] = useState([]);
  const [outfits, setOutfits] = useState([]);
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [activeTab, setActiveTab] = useState('closet');
  const [isLoading, setIsLoading] = useState(true);
  const [storageError, setStorageError] = useState(null);
  const [statusMessage, setStatusMessage] = useState(null);
  const [lastWearUndo, setLastWearUndo] = useState(null);

  const [isItemModalOpen, setIsItemModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState(null);
  const [deletingItem, setDeletingItem] = useState(null);

  const [pendingBackup, setPendingBackup] = useState(null);
  const [aiUploadStatus, setAiUploadStatus] = useState(null);
  const wearInFlight = useRef(false);

  const aiClient = useMemo(
    () => createCloudClient({ baseUrl: apiUrl, token: session?.accessToken }),
    [session?.accessToken]
  );

  const handleAiPhotoUpload = async (files) => {
    const fileList = Array.from(files || []);
    if (fileList.length === 0) return;
    setStorageError(null);
    setAiUploadStatus({ active: true, processed: 0, total: fileList.length, error: null });

    let savedCount = 0;
    const errors = [];

    for (let i = 0; i < fileList.length; i += 1) {
      setAiUploadStatus({ active: true, processed: i, total: fileList.length, error: null });
      const file = fileList[i];
      const { dataUrl, error } = await processPhotoFile(file);
      if (error || !dataUrl) {
        errors.push(`${file.name}: ${error || 'Invalid image'}`);
        continue;
      }

      try {
        const analyzed = await aiClient.analyzeItemPhoto(dataUrl);
        const nowIso = new Date().toISOString();
        const record = {
          id: `item-${crypto.randomUUID()}`,
          name: analyzed.name,
          category: analyzed.category,
          color: analyzed.color,
          seasons: analyzed.seasons,
          occasions: analyzed.occasions,
          fabric: analyzed.fabric || '',
          price: null,
          inLaundry: false,
          archived: false,
          comfort: analyzed.comfort || [],
          tags: analyzed.tags || [],
          photoDataUrl: dataUrl,
          aiAnalyzed: true,
          aiSummary: analyzed.aiSummary || '',
          wearCount: 0,
          lastWornAt: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        await storage.saveItem(record);
        setItems((prev) => [record, ...prev]);
        savedCount += 1;
      } catch (err) {
        errors.push(`${file.name}: ${err?.message || 'AI analysis failed'}`);
      }
    }

    setAiUploadStatus({
      active: false,
      processed: fileList.length,
      total: fileList.length,
      error: errors.length > 0 ? errors.join(' · ') : null,
    });

    if (savedCount > 0) {
      notify(`AI added ${savedCount} ${savedCount === 1 ? 'item' : 'items'} to your closet.`);
    }
  };

  const handleAiPairOutfits = async ({ occasion, season, weather, limit }) => {
    const cleanItems = items.filter((item) => !item.archived && !item.inLaundry);
    const res = await aiClient.pairOutfitsAi({
      items: cleanItems,
      occasion,
      season,
      weather,
      limit,
    });
    const itemMap = new Map(cleanItems.map((i) => [i.id, i]));
    return (res.outfits || [])
      .map((o) => {
        const resolvedItems = (o.itemIds || []).map((id) => itemMap.get(id)).filter(Boolean);
        const signature = [...resolvedItems.map((i) => i.id)].sort().join('|');
        const explanation = o.stylingNotes
          ? `${o.stylingNotes} (${(o.reasons || []).join('; ')})`
          : (o.reasons || []).join(' · ');
        return {
          ...o,
          items: resolvedItems,
          signature,
          explanation,
          source: 'ai',
        };
      })
      .filter((o) => o.items.length >= 2);
  };

  const handleGenerateOutfitImage = async (outfit) => {
    const res = await aiClient.generateOutfitImage({
      items: outfit.items || [],
      title: outfit.title || outfit.outfitType || 'Styled Outfit',
      stylingNotes: outfit.stylingNotes || outfit.explanation || '',
    });
    return res.imageDataUrl;
  };

  useEffect(() => {
    let active = true;
    storage
      .loadAllData()
      .then(({ items: loadedItems, outfits: loadedOutfits, settings: loadedSettings }) => {
        if (!active) return;
        setItems(loadedItems);
        setOutfits(loadedOutfits);
        setSettings(loadedSettings ?? DEFAULT_SETTINGS);
      })
      .catch((err) => {
        if (!active) return;
        setStorageError(err?.message || 'Unable to load local wardrobe data from IndexedDB.');
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [storage]);

  const [syncMessage, setSyncMessage] = useState('');
  const [conflicts, setConflicts] = useState([]);
  const [syncAttempt, setSyncAttempt] = useState(0);
  useEffect(() => {
    if (!synced || !session || isLoading || isItemModalOpen) return;
    const controller = new AbortController();
    const { signal } = controller;
    const api = createCloudClient({ baseUrl: apiUrl, token: session.accessToken });
    let running = false;
    async function refresh() {
      const data = await storage.loadAllData();
      if (signal.aborted) return;
      setItems(data.items);
      setOutfits(data.outfits);
      setSettings(data.settings);
      setLastWearUndo(null);
    }
    async function tick() {
      if (running || signal.aborted) return;
      running = true;
      try {
        await synchronize(storage, api, signal, refresh, (rows, issues) => {
          if (!signal.aborted) {
            setConflicts(rows);
            setSyncMessage(issues.length ? issues.join(' · ') : rows.length ? 'Review conflicting edits' : 'Synced');
          }
        });
      } catch (err) {
        if (!signal.aborted) setSyncMessage(err.status === 401 ? 'Session ended. Sign out and sign in again to resume sync.'
          : err.status === 409 ? 'A record changed. Retrying sync…'
          : err.status === 413 || err.status === 422 ? err.message + ' Local edits are saved.'
          : 'Sync paused. Local edits are saved. Retrying…');
      } finally {
        running = false;
      }
    }
    function schedule() {
      if (!navigator.locks) return tick();
      return navigator.locks.request('wardrobe-sync/' + apiUrl + '/' + session.userId,
        { ifAvailable: true }, (lock) => lock && tick());
    }
    schedule();
    const timer = setInterval(schedule, 3000);
    window.addEventListener('online', schedule);
    return () => {
      controller.abort();
      clearInterval(timer);
      window.removeEventListener('online', schedule);
    };
  }, [synced, session, storage, syncAttempt, isLoading, isItemModalOpen]);

  const notify = useCallback((msg, undoPayload = null) => {
    setStatusMessage(msg);
    setLastWearUndo(undoPayload);
  }, []);

  const handleSaveItem = async (record) => {
    setStorageError(null);
    await storage.saveItem(record);
    setItems((prev) => {
      const exists = prev.some((i) => i.id === record.id);
      return exists ? prev.map((i) => (i.id === record.id ? record : i)) : [record, ...prev];
    });
    setIsItemModalOpen(false);
    setEditingItem(null);
    notify(`Saved "${record.name}" locally.`);
  };

  const handleConfirmDeleteItem = async () => {
    if (!deletingItem) return;
    const target = deletingItem;
    setDeletingItem(null);
    try {
      setStorageError(null);
      await storage.deleteItem(target.id);
      setItems((prev) => prev.filter((i) => i.id !== target.id));
      notify(`Deleted "${target.name}".`);
    } catch (err) {
      setStorageError(err?.message || 'Failed to delete item from local storage.');
    }
  };

  const handleToggleArchive = async (item) => {
    const updated = {
      ...item,
      archived: !item.archived,
      updatedAt: new Date().toISOString(),
    };
    try {
      setStorageError(null);
      await storage.saveItem(updated);
      setItems((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
      notify(
        updated.archived
          ? `Archived "${updated.name}" (wear history kept, hidden from suggestions).`
          : `Unarchived "${updated.name}".`
      );
    } catch (err) {
      setStorageError(err?.message || 'Failed to update archive status.');
    }
  };

  const handleToggleLaundry = async (item) => {
    const updated = {
      ...item,
      inLaundry: !item.inLaundry,
      updatedAt: new Date().toISOString(),
    };
    try {
      setStorageError(null);
      await storage.saveItem(updated);
      setItems((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
      notify(
        updated.inLaundry
          ? `Marked "${updated.name}" as in laundry.`
          : `Marked "${updated.name}" as clean.`
      );
    } catch (err) {
      setStorageError(err?.message || 'Failed to update laundry status.');
    }
  };

  const applyWearItems = (records) => {
    const byId = new Map(records.map((record) => [record.id, record]));
    setItems((prev) => prev.map((item) => byId.has(item.id)
      ? { ...byId.get(item.id), photoDataUrl: item.photoDataUrl }
      : item));
  };

  const showOutfit = (record) => {
    setOutfits((prev) => [record, ...prev.filter((outfit) => outfit.id !== record.id)]);
  };

  const handleWear = async (itemIds, signature) => {
    if (wearInFlight.current) return;
    wearInFlight.current = true;
    try {
      setStorageError(null);
      setStatusMessage(null);
      const change = await storage.logWear(itemIds, signature);
      applyWearItems(change.updatedItems);
      if (change.updatedOutfit) showOutfit(change.updatedOutfit);
      const [item] = change.updatedItems;
      notify(signature
        ? `Logged today's wear for ${change.updatedItems.length} pieces.`
        : `Logged wear for "${item.name}" (${item.wearCount}×).`, change);
    } catch (err) {
      setStorageError(err?.message || 'Failed to log wear.');
    } finally {
      wearInFlight.current = false;
    }
  };

  const handleUndoWear = async () => {
    if (!lastWearUndo || wearInFlight.current) return;
    wearInFlight.current = true;
    try {
      setStorageError(null);
      await storage.undoWear(lastWearUndo);
      applyWearItems(lastWearUndo.previousItems);
      if (lastWearUndo.previousOutfit) showOutfit(lastWearUndo.previousOutfit);
      else if (lastWearUndo.updatedOutfit) {
        setOutfits((prev) => prev.filter((row) => row.id !== lastWearUndo.updatedOutfit.id));
      }
      notify('Undid last logged wear.');
    } catch (err) {
      setStorageError(err?.message || 'Failed to undo logged wear.');
    } finally {
      wearInFlight.current = false;
    }
  };

  const handleLoadSampleWardrobe = async () => {
    const now = Date.now();
    const created = SAMPLE_ITEMS.map((sample) => {
      const { lastWornDaysAgo, createdDaysAgo, ...rest } = sample;
      const lastWornAt =
        lastWornDaysAgo != null
          ? new Date(now - lastWornDaysAgo * 24 * 60 * 60 * 1000).toISOString()
          : null;
      const createdAt = new Date(
        now - (createdDaysAgo ?? 0) * 24 * 60 * 60 * 1000
      ).toISOString();
      const updatedAt = new Date(now).toISOString();
      return {
        ...rest,
        id: `item-${crypto.randomUUID()}`,
        photoDataUrl: null,
        lastWornAt,
        createdAt,
        updatedAt,
      };
    });

    try {
      setStorageError(null);
      await Promise.all(created.map((item) => storage.saveItem(item)));
      setItems((prev) => [...created, ...prev]);
      notify(`Added ${created.length} sample items to your local closet.`);
    } catch (err) {
      setStorageError(err?.message || 'Failed to save sample items locally.');
    }
  };

  const handleExportBackup = async () => {
    try {
      setStorageError(null);
      const backup = await storage.exportBackup();
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ai-wardrobe-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      notify(`Exported ${backup.items.length} items and ${backup.outfits.length} outfits.`);
    } catch (err) {
      setStorageError(err?.message || 'Failed to export backup file.');
    }
  };

  const handleImportBackup = async (file) => {
    try {
      setStorageError(null);
      const text = await file.text();
      const payload = JSON.parse(text);
      const validation = validateBackupPayload(payload);
      if (!validation.valid) throw new Error(validation.error);
      setPendingBackup(payload);
    } catch (err) {
      setStorageError(err instanceof SyntaxError ? 'Backup file is not valid JSON.' : err.message);
    }
  };

  const restoreLocal = async (snapshot) => {
    const restored = await storage.importBackup(snapshot);
    setItems(restored.items);
    setOutfits(restored.outfits);
    setSettings(restored.settings);
    setLastWearUndo(null);
    setStatusMessage(null);
    setStorageError(null);
    return restored;
  };

  const handleConfirmRestore = async () => {
    const payload = pendingBackup;
    setPendingBackup(null);
    try {
      const restored = await restoreLocal(payload);
      notify(
        `Restored ${restored.items.length} items and ${restored.outfits.length} outfits from backup.`
      );
    } catch (err) {
      setStorageError(err?.message || 'Failed to restore backup.');
    }
  };

  const handleUpdateSettings = async (patch) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    try {
      setStorageError(null);
      await storage.saveSettings(next);
    } catch (err) {
      setStorageError(err?.message || 'Failed to save preferences.');
    }
  };

  const upsertOutfitRecord = async (outfit, patch) => {
    try {
      setStorageError(null);
      const record = await storage.patchOutfit({
        signature: outfit.signature,
        itemIds: outfit.itemIds ?? outfit.items.map((item) => item.id),
      }, patch);
      showOutfit(record);
      return record;
    } catch (err) {
      setStorageError(err?.message || 'Failed to save outfit preference.');
      return null;
    }
  };

  const handleSaveOutfit = async (outfit, shouldSave) => {
    const saved = await upsertOutfitRecord(outfit, { saved: shouldSave });
    if (saved) {
      notify(shouldSave ? 'Outfit saved.' : 'Removed from saved outfits.');
    }
  };

  const handleFeedbackOutfit = async (outfit, feedback) => {
    const updated = await upsertOutfitRecord(outfit, { feedback });
    if (updated) {
      if (feedback === 'like') notify('Outfit liked — similar combinations will be boosted.');
      else if (feedback === 'dislike') notify('Outfit disliked — this combination will be hidden.');
      else notify('Outfit feedback cleared.');
    }
  };

  const handleWearOutfit = (outfit) =>
    handleWear(outfit.itemIds ?? outfit.items.map((item) => item.id), outfit.signature);

  const handleLogItemWear = (id) => handleWear([id]);

  const handleRemoveSavedOutfit = (outfit) => handleSaveOutfit(outfit, false);

  const stats = useMemo(
    () =>
      getWardrobeStats(items, outfits, {
        daysThreshold: settings.neglectedDaysThreshold,
      }),
    [items, outfits, settings.neglectedDaysThreshold]
  );

  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      <header className="app-header">
        <div className="brand-block">
          <h1 className="brand-title">AI Wardrobe</h1>
          <p className="brand-subtitle">
            Local-first closet &amp; rule-based outfit studio
          </p>
        </div>

        <nav className="main-nav" aria-label="Primary sections">
          <button
            type="button"
            className={`nav-tab ${activeTab === 'closet' ? 'nav-tab--active' : ''}`}
            aria-current={activeTab === 'closet' ? 'page' : undefined}
            onClick={() => setActiveTab('closet')}
          >
            Closet ({stats.activeCount})
          </button>
          <button
            type="button"
            className={`nav-tab ${activeTab === 'studio' ? 'nav-tab--active' : ''}`}
            aria-current={activeTab === 'studio' ? 'page' : undefined}
            onClick={() => setActiveTab('studio')}
          >
            Outfit Studio
          </button>
          <button
            type="button"
            className={`nav-tab ${activeTab === 'insights' ? 'nav-tab--active' : ''}`}
            aria-current={activeTab === 'insights' ? 'page' : undefined}
            onClick={() => setActiveTab('insights')}
          >
            Saved &amp; Insights ({stats.neglectedCount})
          </button>
        </nav>
      </header>

      <main tabIndex={-1} id="main-content" className="app-main">
        {synced && <section aria-label="Device sync" className="panel-card">
          <p>{session.email} · {syncMessage || 'Syncing…'}</p>
          {conflicts.map((conflict) => (
            <details key={conflict.kind + '/' + conflict.id}>
              <summary>Resolve conflicting {conflict.kind} · {conflict.local?.name || conflict.cloud?.name || conflict.id}</summary>
              {[['Device', conflict.local], ['Cloud', conflict.cloud]].map(([label, row]) => (
                <div key={label}><strong>{label}</strong>
                  {row?.photoDataUrl && <img width="80" alt={label + ' photo'} src={row.photoDataUrl} />}
                  <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{row ? JSON.stringify({ ...row, photoDataUrl: undefined }, null, 2) : 'Deleted'}</pre>
                  <button className="btn btn-secondary" onClick={async () => {
                    try { await conflict.resolve(label === 'Device'); }
                    catch { setSyncMessage('Record changed. Refreshing the conflict.'); }
                    setSyncAttempt((value) => value + 1);
                  }}>Use {label.toLowerCase()} version</button>
                </div>
              ))}
            </details>
          ))}
        </section>}

        {storageError && (
          <div className="alert alert-error" role="alert">
            <span>{storageError}</span>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setStorageError(null)}
              aria-label="Dismiss storage error"
            >
              Dismiss
            </button>
          </div>
        )}

        {statusMessage && (
          <div className="toast-banner" role="status" aria-live="polite">
            <span>{statusMessage}</span>
            <div className="toast-actions">
              {lastWearUndo && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={handleUndoWear}
                >
                  Undo wear
                </button>
              )}
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setStatusMessage(null);
                  setLastWearUndo(null);
                }}
                aria-label="Dismiss notification"
              >
                ×
              </button>
            </div>
          </div>
        )}

        {isLoading ? (
          <div className="empty-state" role="status">
            <p>Loading your local wardrobe…</p>
          </div>
        ) : (
          <>
            {activeTab === 'closet' && (
              <ClosetView
                items={items}
                neglectedDaysThreshold={settings.neglectedDaysThreshold}
                aiUploadStatus={aiUploadStatus}
                onAiPhotoUpload={handleAiPhotoUpload}
                onAddClick={() => {
                  setEditingItem(null);
                  setIsItemModalOpen(true);
                }}
                onEditItem={(item) => {
                  setEditingItem(item);
                  setIsItemModalOpen(true);
                }}
                onToggleArchive={handleToggleArchive}
                onDeleteItem={(item) => setDeletingItem(item)}
                onToggleLaundry={handleToggleLaundry}
                onLogWear={handleLogItemWear}
                onLoadSample={handleLoadSampleWardrobe}
                onExportBackup={handleExportBackup}
                onImportBackup={handleImportBackup}
              />
            )}

            {activeTab === 'studio' && (
              <OutfitStudioView
                items={items}
                outfits={outfits}
                colorPairs={settings.colorPairs}
                onUpdateColorPairs={(colorPairs) => handleUpdateSettings({ colorPairs })}
                onSaveOutfit={handleSaveOutfit}
                onFeedbackOutfit={handleFeedbackOutfit}
                onWearOutfit={handleWearOutfit}
                onGoToCloset={() => setActiveTab('closet')}
                onAiPairOutfits={handleAiPairOutfits}
                onGenerateOutfitImage={handleGenerateOutfitImage}
              />
            )}

            {activeTab === 'insights' && (
              <InsightsView
                items={items}
                outfits={outfits}
                neglectedDaysThreshold={settings.neglectedDaysThreshold}
                onChangeNeglectedThreshold={(neglectedDaysThreshold) =>
                  handleUpdateSettings({ neglectedDaysThreshold })
                }
                onLogWear={handleLogItemWear}
                onEditItem={(item) => {
                  setEditingItem(item);
                  setIsItemModalOpen(true);
                }}
                onWearOutfit={handleWearOutfit}
                onRemoveSavedOutfit={handleRemoveSavedOutfit}
              >
                <CloudBackupPanel session={session} setSession={setSession} enableSync={enableSync} syncing={synced} exportLocal={storage.exportBackup} restoreLocal={restoreLocal}
                  itemCount={items.length} outfitCount={outfits.length} />
              </InsightsView>
            )}
          </>
        )}
      </main>

      {isItemModalOpen && (
        <ItemFormModal
          key={editingItem?.id ?? 'new'}
          open={isItemModalOpen}
          initialItem={editingItem}
          onSave={handleSaveItem}
          onClose={() => {
            setIsItemModalOpen(false);
            setEditingItem(null);
          }}
        />
      )}

      <ConfirmDialog
        open={Boolean(pendingBackup)}
        title="Replace your local closet?"
        message={pendingBackup && `Replace ${items.length} items and ${outfits.length} outfit records with ${pendingBackup.items.length} items and ${pendingBackup.outfits?.length ?? 0} outfit records from this backup? This also replaces photos and settings.`}
        confirmLabel="Restore backup"
        onConfirm={handleConfirmRestore}
        onCancel={() => setPendingBackup(null)}
      />

      <ConfirmDialog
        open={Boolean(deletingItem)}
        title="Delete wardrobe item permanently?"
        message={
          deletingItem
            ? `Are you sure you want to permanently delete "${deletingItem.name}"? Saved outfits will show this item as removed. Use Archive instead to keep wear history.`
            : ''
        }
        confirmLabel="Delete permanently"
        onConfirm={handleConfirmDeleteItem}
        onCancel={() => setDeletingItem(null)}
      />


    </div>
  );
}
