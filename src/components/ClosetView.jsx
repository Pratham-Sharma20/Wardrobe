import { useMemo, useRef, useState } from 'react';
import {
  CATEGORIES,
  CATEGORY_MAP,
  COLOR_MAP,
  COMFORT_OPTIONS,
  OCCASIONS,
  SEASONS,
} from '../data/constants.js';
import { calculateCostPerWear, daysSinceDate, formatCurrency } from '../engine/analytics.js';

const COMFORT_LABEL_MAP = Object.fromEntries(COMFORT_OPTIONS.map((c) => [c.id, c.label]));

export function ClosetView({
  items,
  neglectedDaysThreshold = 30,
  aiUploadStatus = null,
  onAiPhotoUpload,
  onAddClick,
  onEditItem,
  onToggleArchive,
  onDeleteItem,
  onToggleLaundry,
  onLogWear,
  onLoadSample,
  onExportBackup,
  onImportBackup,
}) {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [seasonFilter, setSeasonFilter] = useState('all');
  const [occasionFilter, setOccasionFilter] = useState('all');
  const [laundryFilter, setLaundryFilter] = useState('all');
  const [archiveFilter, setArchiveFilter] = useState('active');
  const [neglectedOnly, setNeglectedOnly] = useState(false);
  const [isDraggingPhotos, setIsDraggingPhotos] = useState(false);

  const importInputRef = useRef(null);
  const aiPhotoInputRef = useRef(null);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (archiveFilter === 'active' && item.archived) return false;
      if (archiveFilter === 'archived' && !item.archived) return false;

      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (
        seasonFilter !== 'all' &&
        !(item.seasons ?? []).includes(seasonFilter) &&
        !(item.seasons ?? []).includes('all-season')
      ) {
        return false;
      }
      if (occasionFilter !== 'all' && !(item.occasions ?? []).includes(occasionFilter)) return false;
      if (laundryFilter === 'clean' && item.inLaundry) return false;
      if (laundryFilter === 'laundry' && !item.inLaundry) return false;

      if (neglectedOnly) {
        if (item.archived) return false;
        const wears = item.wearCount ?? 0;
        const refDate = wears === 0 ? item.createdAt : item.lastWornAt;
        const days = daysSinceDate(refDate);
        if (days !== null && days < neglectedDaysThreshold) return false;
      }

      if (q) {
        const haystack = [
          item.name,
          CATEGORY_MAP[item.category]?.label ?? item.category,
          COLOR_MAP[item.color]?.label ?? item.color,
          item.fabric ?? '',
          ...(item.tags ?? []),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      return true;
    });
  }, [
    items,
    search,
    categoryFilter,
    seasonFilter,
    occasionFilter,
    laundryFilter,
    archiveFilter,
    neglectedOnly,
    neglectedDaysThreshold,
  ]);

  const clearFilters = () => {
    setSearch('');
    setCategoryFilter('all');
    setSeasonFilter('all');
    setOccasionFilter('all');
    setLaundryFilter('all');
    setArchiveFilter('active');
    setNeglectedOnly(false);
  };

  const hasActiveFilters =
    search !== '' ||
    categoryFilter !== 'all' ||
    seasonFilter !== 'all' ||
    occasionFilter !== 'all' ||
    laundryFilter !== 'all' ||
    archiveFilter !== 'active' ||
    neglectedOnly;

  const handleImportChange = (e) => {
    const file = e.target.files?.[0];
    if (file) {
      onImportBackup(file);
    }
    e.target.value = '';
  };

  const handleAiFilesSelected = (files) => {
    if (!files || files.length === 0 || !onAiPhotoUpload) return;
    onAiPhotoUpload(Array.from(files));
  };

  const handleAiInputChange = (e) => {
    handleAiFilesSelected(e.target.files);
    e.target.value = '';
  };

  return (
    <section aria-labelledby="closet-heading" className="view-section">
      <div className="section-header">
        <div>
          <h2 id="closet-heading">Your Closet</h2>
          <p className="section-subtitle">
            {items.length} {items.length === 1 ? 'item' : 'items'} stored locally in IndexedDB.
            Upload photos for automatic AI tagging, or add/edit details manually.
          </p>
        </div>
        <div className="section-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onExportBackup}
            disabled={items.length === 0}
          >
            Export backup
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => importInputRef.current?.click()}
          >
            Import backup
          </button>
          <input
            ref={importInputRef}
            tabIndex={-1}
            type="file"
            accept="application/json,.json"
            onChange={handleImportChange}
            className="sr-only"
            aria-label="Import wardrobe backup JSON file"
          />
          {items.length === 0 && (
            <button type="button" className="btn btn-secondary" onClick={onLoadSample}>
              Load sample wardrobe
            </button>
          )}
          {onAiPhotoUpload && (
            <>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => aiPhotoInputRef.current?.click()}
                disabled={Boolean(aiUploadStatus?.active)}
              >
                {aiUploadStatus?.active
                  ? `Analyzing ${aiUploadStatus.processed}/${aiUploadStatus.total}…`
                  : 'Upload photos (AI)'}
              </button>
              <input
                ref={aiPhotoInputRef}
                tabIndex={-1}
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
                onChange={handleAiInputChange}
                className="sr-only"
                aria-label="Upload clothing photos for automatic AI tagging"
              />
            </>
          )}
          <button type="button" className="btn btn-secondary" onClick={onAddClick}>
            + Add item
          </button>
        </div>
      </div>

      {onAiPhotoUpload && (
        <div
          className={`panel-card ai-dropzone ${isDraggingPhotos ? 'ai-dropzone--active' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDraggingPhotos(true);
          }}
          onDragLeave={() => setIsDraggingPhotos(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDraggingPhotos(false);
            handleAiFilesSelected(e.dataTransfer?.files);
          }}
        >
          <div className="ai-dropzone-content">
            <div>
              <strong>Zero-Form AI Closet Upload</strong>
              <p className="panel-desc" style={{ margin: '4px 0 0' }}>
                Drop or select photos of your clothes—AI automatically detects category, color,
                fabric, season, occasion, and saves them to your closet.
              </p>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => aiPhotoInputRef.current?.click()}
              disabled={Boolean(aiUploadStatus?.active)}
            >
              {aiUploadStatus?.active
                ? `Analyzing ${aiUploadStatus.processed}/${aiUploadStatus.total}…`
                : 'Choose photos'}
            </button>
          </div>
          {aiUploadStatus?.error && (
            <div className="alert alert-error" role="alert" style={{ marginTop: '10px' }}>
              {aiUploadStatus.error}
            </div>
          )}
        </div>
      )}

      {items.length > 0 && (
        <div className="filter-bar" role="search" aria-label="Filter closet items">
          <div className="filter-field filter-field--search">
            <label htmlFor="closet-search" className="sr-only">
              Search closet items
            </label>
            <input
              id="closet-search"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, fabric, color, manual tags…"
            />
          </div>

          <div className="filter-field">
            <label htmlFor="filter-category" className="sr-only">
              Category
            </label>
            <select
              id="filter-category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
            >
              <option value="all">All categories</option>
              {CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>

          <div className="filter-field">
            <label htmlFor="filter-season" className="sr-only">
              Season
            </label>
            <select
              id="filter-season"
              value={seasonFilter}
              onChange={(e) => setSeasonFilter(e.target.value)}
            >
              <option value="all">All seasons</option>
              {SEASONS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>

          <div className="filter-field">
            <label htmlFor="filter-occasion" className="sr-only">
              Occasion
            </label>
            <select
              id="filter-occasion"
              value={occasionFilter}
              onChange={(e) => setOccasionFilter(e.target.value)}
            >
              <option value="all">All occasions</option>
              {OCCASIONS.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>

          <div className="filter-field">
            <label htmlFor="filter-laundry" className="sr-only">
              Laundry status
            </label>
            <select
              id="filter-laundry"
              value={laundryFilter}
              onChange={(e) => setLaundryFilter(e.target.value)}
            >
              <option value="all">Clean &amp; Laundry</option>
              <option value="clean">Clean only</option>
              <option value="laundry">In laundry only</option>
            </select>
          </div>

          <div className="filter-field">
            <label htmlFor="filter-archive" className="sr-only">
              Archive status
            </label>
            <select
              id="filter-archive"
              value={archiveFilter}
              onChange={(e) => setArchiveFilter(e.target.value)}
            >
              <option value="active">Active items</option>
              <option value="archived">Archived only</option>
              <option value="all">Active &amp; Archived</option>
            </select>
          </div>

          <label className="pill-checkbox">
            <input
              type="checkbox"
              checked={neglectedOnly}
              onChange={(e) => setNeglectedOnly(e.target.checked)}
            />
            <span>Neglected ({neglectedDaysThreshold}d+)</span>
          </label>

          {hasActiveFilters && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={clearFilters}>
              Reset
            </button>
          )}
        </div>
      )}

      {items.length === 0 ? (
        <div className="empty-state">
          <h3>Your local closet is empty</h3>
          <p>
            Add your everyday, traditional, or fusion pieces with optional photos, comfort notes, and
            manual tags—or restore from a backup file.
          </p>
          <div className="empty-state-actions">
            {onAiPhotoUpload && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => aiPhotoInputRef.current?.click()}
                disabled={Boolean(aiUploadStatus?.active)}
              >
                Upload photos (AI)
              </button>
            )}
            <button type="button" className="btn btn-secondary" onClick={onAddClick}>
              Add your first item
            </button>
            <button type="button" className="btn btn-secondary" onClick={onLoadSample}>
              Load sample wardrobe
            </button>
          </div>
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="empty-state">
          <h3>No items match your filters</h3>
          <p>Try clearing a filter or switching between Active and Archived items.</p>
          <button type="button" className="btn btn-secondary" onClick={clearFilters}>
            Clear filters
          </button>
        </div>
      ) : (
        <div className="item-grid">
          {filteredItems.map((item) => {
            const cat = CATEGORY_MAP[item.category];
            const color = COLOR_MAP[item.color];
            const cpw = calculateCostPerWear(item.price, item.wearCount ?? 0);
            const daysSince = daysSinceDate(item.lastWornAt);

            return (
              <article
                key={item.id}
                className={`item-card ${item.inLaundry || item.archived ? 'item-card--laundry' : ''}`}
              >
                <div className="item-card-media">
                  {item.photoDataUrl ? (
                    <img src={item.photoDataUrl} alt={item.name} />
                  ) : (
                    <div className="item-media-fallback" aria-hidden="true">
                      <span
                        className="fallback-dot"
                        style={{ backgroundColor: color?.hex ?? '#999' }}
                      />
                      <span className="fallback-role">{cat?.group ?? 'Wardrobe'}</span>
                    </div>
                  )}
                  {item.archived ? (
                    <span className="badge badge-warning">Archived</span>
                  ) : (
                    item.inLaundry && <span className="badge badge-warning">In laundry</span>
                  )}
                </div>

                <div className="item-card-body">
                  <div className="item-card-top">
                    <h3 className="item-title">{item.name}</h3>
                    <span className="item-category">{cat?.label ?? item.category}</span>
                  </div>

                  <div className="item-meta-row">
                    <span className="meta-pill">
                      <span
                        className="color-swatch color-swatch--sm"
                        style={{ backgroundColor: color?.hex ?? '#ccc' }}
                        aria-hidden="true"
                      />
                      {color?.label ?? item.color}
                    </span>
                    {item.fabric && <span className="meta-pill">{item.fabric}</span>}
                    {item.price != null && (
                      <span className="meta-pill">{formatCurrency(item.price)}</span>
                    )}
                  </div>

                  <div className="item-stats-row">
                    <span>
                      Worn: <strong>{item.wearCount ?? 0}×</strong>
                    </span>
                    <span>
                      Last worn:{' '}
                      <strong>
                        {daysSince === null
                          ? 'Never'
                          : daysSince === 0
                            ? 'Today'
                            : `${daysSince}d ago`}
                      </strong>
                    </span>
                    {cpw !== null && (
                      <span>
                        CPW: <strong>{formatCurrency(cpw)}</strong>
                      </span>
                    )}
                  </div>

                  {(item.comfort ?? []).length > 0 && (
                    <div className="item-comfort-row">
                      {item.comfort.slice(0, 3).map((c) => (
                        <span key={c} className="comfort-tag">
                          {COMFORT_LABEL_MAP[c] ?? c}
                        </span>
                      ))}
                      {item.comfort.length > 3 && (
                        <span className="comfort-tag">+{item.comfort.length - 3} more</span>
                      )}
                    </div>
                  )}

                  {(item.tags ?? []).length > 0 && (
                    <div className="item-tags-row" aria-label="Manual tags">
                      {item.tags.map((t) => (
                        <span key={t} className="manual-tag">
                          #{t}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="item-card-actions">
                    {!item.archived && (
                      <>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => onToggleLaundry(item)}
                          aria-pressed={Boolean(item.inLaundry)}
                        >
                          {item.inLaundry ? 'Mark clean' : 'Send to laundry'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => onLogWear(item.id)}
                          disabled={Boolean(item.inLaundry)}
                          title={
                            item.inLaundry ? 'Clean item before logging wear' : 'Log a wear today'
                          }
                        >
                          +1 Wear
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => onEditItem(item)}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => onToggleArchive(item)}
                    >
                      {item.archived ? 'Unarchive' : 'Archive'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm btn-ghost-danger"
                      onClick={() => onDeleteItem(item)}
                    >
                      Delete
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
