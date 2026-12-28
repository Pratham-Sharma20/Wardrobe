import { CATEGORY_MAP, COLOR_MAP } from '../data/constants.js';
import {
  calculateCostPerWear,
  formatCurrency,
  getNeglectedItems,
  getWardrobeStats,
} from '../engine/analytics.js';

export function InsightsView({
  items,
  outfits,
  neglectedDaysThreshold = 30,
  onChangeNeglectedThreshold,
  onLogWear,
  onEditItem,
  onWearOutfit,
  onRemoveSavedOutfit,
  children,
}) {
  const stats = getWardrobeStats(items, outfits, { daysThreshold: neglectedDaysThreshold });
  const neglected = getNeglectedItems(items, { daysThreshold: neglectedDaysThreshold });
  const savedOutfits = outfits.filter((o) => o.saved);
  const itemMap = Object.fromEntries(items.map((i) => [i.id, i]));

  return (
    <section aria-labelledby="insights-heading" className="view-section">
      <div className="section-header">
        <div>
          <h2 id="insights-heading">Saved Outfits &amp; Wardrobe Insights</h2>
          <p className="section-subtitle">
            Track wears, resurface neglected pieces, and review cost per wear locally.
          </p>
        </div>
      </div>

      <div className="stats-grid" aria-label="Wardrobe summary">
        <div className="stat-card">
          <span className="stat-value">{stats.activeCount}</span>
          <span className="stat-label">
            Active items ({stats.cleanCount} clean, {stats.archivedCount} archived)
          </span>
        </div>
        <div className="stat-card">
          <span className="stat-value">{stats.totalWears}</span>
          <span className="stat-label">Total logged wears</span>
        </div>
        <div className="stat-card">
          <span className="stat-value">{stats.neglectedCount}</span>
          <span className="stat-label">Neglected ({neglectedDaysThreshold}d+ unworn)</span>
        </div>
        <div className="stat-card">
          <span className="stat-value">{stats.savedOutfitsCount}</span>
          <span className="stat-label">Saved outfits</span>
        </div>
      </div>

      <div className="insights-columns">
        <section aria-labelledby="neglected-heading" className="panel-card">
          <div className="panel-header-row">
            <div>
              <h3 id="neglected-heading">Neglected &amp; Low-Wear Items</h3>
              <p className="panel-desc">
                Active items not worn in {neglectedDaysThreshold} days (counted from date added if
                never worn).
              </p>
            </div>
            <div className="threshold-control">
              <label htmlFor="neglected-days-input">Period (days)</label>
              <input
                id="neglected-days-input"
                type="number"
                min="1"
                max="365"
                value={neglectedDaysThreshold}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (!Number.isNaN(val) && val >= 1) {
                    onChangeNeglectedThreshold(Math.min(365, Math.round(val)));
                  }
                }}
              />
            </div>
          </div>

          {neglected.length === 0 ? (
            <p className="empty-inline">
              {stats.activeCount === 0
                ? 'Add active items to your closet to track neglected pieces.'
                : `No active items have gone ${neglectedDaysThreshold}+ days without a wear!`}
            </p>
          ) : (
            <ul className="neglected-list">
              {neglected.map(({ item, wearCount, daysSince, countedFrom }) => {
                const cpw = calculateCostPerWear(item.price, wearCount);
                return (
                  <li key={item.id} className="neglected-row">
                    <div>
                      <strong>{item.name}</strong>
                      <div className="neglected-meta">
                        <span>{CATEGORY_MAP[item.category]?.label ?? item.category}</span>
                        <span>•</span>
                        <span>
                          {wearCount === 0
                            ? `Never worn (added ${daysSince ?? 0}d ago)`
                            : `Last worn ${daysSince}d ago (${wearCount}×)`}
                        </span>
                        {countedFrom === 'added' && wearCount === 0 && (
                          <span className="sr-only">Counted from date added</span>
                        )}
                        {cpw !== null && (
                          <>
                            <span>•</span>
                            <span>CPW: {formatCurrency(cpw)}</span>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="neglected-actions">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={Boolean(item.inLaundry)}
                        onClick={() => onLogWear(item.id)}
                      >
                        +1 Wear
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => onEditItem(item)}
                      >
                        Edit
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section aria-labelledby="saved-outfits-heading" className="panel-card">
          <h3 id="saved-outfits-heading">Saved Outfits</h3>
          <p className="panel-desc">
            Your bookmarked combinations. Permanently deleted items are shown as removed.
          </p>

          {savedOutfits.length === 0 ? (
            <p className="empty-inline">
              No saved outfits yet. Save a combination from the Outfit Studio.
            </p>
          ) : (
            <ul className="saved-outfits-list">
              {savedOutfits.map((outfit) => {
                const pieceEntries = (outfit.itemIds ?? []).map((id) => ({
                  id,
                  item: itemMap[id] ?? null,
                }));
                const resolvedItems = pieceEntries.map((p) => p.item).filter(Boolean);
                const hasRemoved = pieceEntries.some((p) => !p.item);
                const hasUnavailable = resolvedItems.some((i) => i.inLaundry || i.archived);

                return (
                  <li key={outfit.id} className="saved-outfit-card">
                    <div className="saved-outfit-pieces">
                      {pieceEntries.map(({ id, item }) =>
                        item ? (
                          <span key={id} className="meta-pill">
                            <span
                              className="color-swatch color-swatch--sm"
                              style={{ backgroundColor: COLOR_MAP[item.color]?.hex ?? '#ccc' }}
                              aria-hidden="true"
                            />
                            {item.name}
                          </span>
                        ) : (
                          <span key={id} className="meta-pill meta-pill--removed">
                            [Removed item]
                          </span>
                        )
                      )}
                    </div>
                    <div className="saved-outfit-footer">
                      <span className="field-hint">
                        Worn {outfit.wearCount ?? 0}×
                        {hasRemoved ? ' • Contains removed item' : ''}
                        {!hasRemoved && hasUnavailable ? ' • Contains laundry/archived item' : ''}
                      </span>
                      <div className="neglected-actions">
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={resolvedItems.length === 0 || hasRemoved || hasUnavailable}
                          onClick={() => onWearOutfit({ ...outfit, items: resolvedItems })}
                        >
                          Wear today
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm btn-ghost-danger"
                          onClick={() => onRemoveSavedOutfit(outfit)}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {children}
      <section className="panel-card roadmap-card">
        <h4>Later Phases (Roadmap)</h4>
        <ul className="roadmap-list">
          <li>
            <strong>Phase 3 — AI Assistance:</strong> Opt-in background removal (rembg), opt-in
            vision-assisted tagging with user confirmation, Open-Meteo weather integration, and AI
            ranking evaluated against the rule-based baseline.
          </li>
          <li>
            <strong>Phase 4 — Purchase &amp; Next-Life Advice:</strong> Potential purchase comparison
            against owned clothes and restyling, repair, swap, or donation suggestions.
          </li>
        </ul>
      </section>
    </section>
  );
}
