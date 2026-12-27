import { useCallback, useEffect, useMemo, useState } from 'react';
import './App.css';
import { createCloudClient } from './api/cloudClient.js';
import { ClosetView } from './components/ClosetView.jsx';
import { ConfirmDialog } from './components/ConfirmDialog.jsx';
import { InsightsView } from './components/InsightsView.jsx';
import { ItemFormModal } from './components/ItemFormModal.jsx';
import { OutfitStudioView } from './components/OutfitStudioView.jsx';
import { SAMPLE_ITEMS } from './data/constants.js';
import { getWardrobeStats } from './engine/analytics.js';
import { createWardrobeStorage, DEFAULT_SETTINGS } from './storage/indexedDb.js';

export default function App() {
  const storage = useMemo(() => createWardrobeStorage(), []);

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
  const [pendingCloudDelete, setPendingCloudDelete] = useState(null);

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

  const notify = useCallback((msg, undoPayload = null) => {
    setStatusMessage(msg);
    setLastWearUndo(undoPayload);
  }, []);

  const handleSaveItem = async (record) => {
    try {
      setStorageError(null);
      await storage.saveItem(record);
      setItems((prev) => {
        const exists = prev.some((i) => i.id === record.id);
        return exists ? prev.map((i) => (i.id === record.id ? record : i)) : [record, ...prev];
      });
      setIsItemModalOpen(false);
      setEditingItem(null);
      notify(`Saved "${record.name}" locally.`);
    } catch (err) {
      setStorageError(err?.message || 'Failed to save item to local storage.');
    }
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

  const handleLogItemWear = async (itemId) => {
    const target = items.find((i) => i.id === itemId);
    if (!target || target.inLaundry || target.archived) return;
    const nowIso = new Date().toISOString();
    const updated = {
      ...target,
      wearCount: (target.wearCount ?? 0) + 1,
      lastWornAt: nowIso,
      updatedAt: nowIso,
    };
    try {
      setStorageError(null);
      await storage.saveItem(updated);
      setItems((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
      notify(`Logged wear for "${updated.name}" (${updated.wearCount}×).`, {
        previousItems: [target],
        previousOutfit: null,
        hadOutfitBefore: false,
      });
    } catch (err) {
      setStorageError(err?.message || 'Failed to log wear.');
    }
  };

  const handleUndoWear = async () => {
    if (!lastWearUndo) return;
    const { previousItems, previousOutfit, hadOutfitBefore, createdOutfitId } = lastWearUndo;
    try {
      setStorageError(null);
      await Promise.all(previousItems.map((item) => storage.saveItem(item)));
      setItems((prev) =>
        prev.map((i) => previousItems.find((p) => p.id === i.id) ?? i)
      );

      if (previousOutfit) {
        await storage.saveOutfit(previousOutfit);
        setOutfits((prev) =>
          prev.map((o) => (o.id === previousOutfit.id ? previousOutfit : o))
        );
      } else if (!hadOutfitBefore && createdOutfitId) {
        await storage.deleteOutfit(createdOutfitId);
        setOutfits((prev) => prev.filter((o) => o.id !== createdOutfitId));
      }

      setLastWearUndo(null);
      setStatusMessage('Undid last logged wear.');
    } catch (err) {
      setStorageError(err?.message || 'Failed to undo logged wear.');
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
      const restored = await storage.importBackup(payload);
      setItems(restored.items);
      setOutfits(restored.outfits);
      setSettings(restored.settings ?? DEFAULT_SETTINGS);
      notify(
        `Restored ${restored.items.length} items and ${restored.outfits.length} outfits from backup.`
      );
    } catch (err) {
      setStorageError(
        err instanceof SyntaxError
          ? 'Backup file is not valid JSON.'
          : err?.message || 'Failed to import backup file.'
      );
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

  const handleMigrateToCloud = async ({ baseUrl, token }) => {
    try {
      setStorageError(null);
      const backup = await storage.exportBackup();
      const client = createCloudClient({ baseUrl, token });
      const res = await client.migrateBackup(backup);
      if (res.verified) {
        notify(
          `Cloud migration verified: ${res.itemsImported} items, ${res.photosImported} photos, ${res.outfitsImported} outfits uploaded. Local copy kept.`
        );
      } else {
        setStorageError('Cloud migration did not pass verification. Local copy was kept intact.');
      }
    } catch (err) {
      setStorageError(err?.message || 'Cloud migration failed. Local copy was kept intact.');
    }
  };

  const handleConfirmDeleteCloudAccount = async () => {
    if (!pendingCloudDelete) return;
    const { baseUrl, token } = pendingCloudDelete;
    setPendingCloudDelete(null);
    try {
      setStorageError(null);
      const client = createCloudClient({ baseUrl, token });
      await client.deleteAccount();
      notify('Cloud account and all cloud wardrobe data deleted. Local browser copy remains.');
    } catch (err) {
      setStorageError(err?.message || 'Failed to delete cloud account.');
    }
  };

  const upsertOutfitRecord = async (outfit, patch) => {
    const existing = outfits.find((o) => o.signature === outfit.signature);
    const nowIso = new Date().toISOString();
    const nextRecord = {
      id: existing?.id ?? `outfit-${crypto.randomUUID()}`,
      signature: outfit.signature,
      itemIds: outfit.itemIds ?? outfit.items.map((i) => i.id),
      saved: existing?.saved ?? false,
      feedback: existing?.feedback ?? null,
      wearCount: existing?.wearCount ?? 0,
      lastWornAt: existing?.lastWornAt ?? null,
      createdAt: existing?.createdAt ?? nowIso,
      updatedAt: nowIso,
      ...patch,
    };

    try {
      setStorageError(null);
      await storage.saveOutfit(nextRecord);
      setOutfits((prev) =>
        existing
          ? prev.map((o) => (o.id === nextRecord.id ? nextRecord : o))
          : [nextRecord, ...prev]
      );
      return nextRecord;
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

  const handleWearOutfit = async (outfit) => {
    const nowIso = new Date().toISOString();
    const pieceIds = new Set(outfit.itemIds ?? outfit.items.map((i) => i.id));
    const previousItems = items.filter((i) => pieceIds.has(i.id));
    const updatedItems = previousItems.map((i) => ({
      ...i,
      wearCount: (i.wearCount ?? 0) + 1,
      lastWornAt: nowIso,
      updatedAt: nowIso,
    }));
    const existingOutfit = outfits.find((o) => o.signature === outfit.signature) ?? null;

    try {
      setStorageError(null);
      await Promise.all(updatedItems.map((i) => storage.saveItem(i)));
      setItems((prev) =>
        prev.map((i) => updatedItems.find((u) => u.id === i.id) ?? i)
      );
      const savedOutfit = await upsertOutfitRecord(outfit, {
        wearCount: (existingOutfit?.wearCount ?? 0) + 1,
        lastWornAt: nowIso,
      });

      notify(`Logged today's wear for ${updatedItems.length} pieces.`, {
        previousItems,
        previousOutfit: existingOutfit,
        hadOutfitBefore: Boolean(existingOutfit),
        createdOutfitId: savedOutfit?.id ?? null,
      });
    } catch (err) {
      setStorageError(err?.message || 'Failed to log outfit wear.');
    }
  };

  const handleRemoveSavedOutfit = async (outfit) => {
    try {
      setStorageError(null);
      if (outfit.feedback) {
        const updated = { ...outfit, saved: false, updatedAt: new Date().toISOString() };
        await storage.saveOutfit(updated);
        setOutfits((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
      } else {
        await storage.deleteOutfit(outfit.id);
        setOutfits((prev) => prev.filter((o) => o.id !== outfit.id));
      }
      notify('Removed saved outfit.');
    } catch (err) {
      setStorageError(err?.message || 'Failed to remove saved outfit.');
    }
  };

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

      <main id="main-content" className="app-main">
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
                onMigrateToCloud={handleMigrateToCloud}
                onDeleteCloudAccount={(creds) => setPendingCloudDelete(creds)}
              />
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

      <ConfirmDialog
        open={Boolean(pendingCloudDelete)}
        title="Delete cloud account and all cloud data?"
        message="This permanently deletes your cloud wardrobe items, photos, outfits, settings, and account. Your local browser copy will remain."
        confirmLabel="Delete cloud account"
        onConfirm={handleConfirmDeleteCloudAccount}
        onCancel={() => setPendingCloudDelete(null)}
      />
    </div>
  );
}
