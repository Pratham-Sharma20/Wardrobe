import { useMemo, useState } from 'react';
import {
  CATEGORY_MAP,
  COLORS,
  COLOR_MAP,
  COMFORT_OPTIONS,
  OCCASIONS,
  SEASONS,
  WEATHER_OPTIONS,
} from '../data/constants.js';
import { generateOutfits } from '../engine/outfitEngine.js';

export function OutfitStudioView({
  items,
  outfits,
  colorPairs,
  onUpdateColorPairs,
  onSaveOutfit,
  onFeedbackOutfit,
  onWearOutfit,
  onGoToCloset,
}) {
  const [occasion, setOccasion] = useState('any');
  const [season, setSeason] = useState('any');
  const [weather, setWeather] = useState('any');
  const [comfort, setComfort] = useState([]);
  const [seed, setSeed] = useState(0);

  const [showColorTable, setShowColorTable] = useState(false);
  const [pairA, setPairA] = useState('denim');
  const [pairB, setPairB] = useState('terracotta');
  const [pairRating, setPairRating] = useState('great');

  const toggleComfort = (id) => {
    setComfort((prev) => (prev.includes(id) ? prev.filter((c) => c !== id) : [...prev, id]));
  };

  const result = useMemo(
    () =>
      generateOutfits(items, {
        occasion,
        season,
        weather,
        comfort,
        feedbackOutfits: outfits,
        colorPairs,
        limit: 5,
        seed,
      }),
    [items, occasion, season, weather, comfort, outfits, colorPairs, seed]
  );

  const outfitMapBySig = useMemo(
    () => Object.fromEntries(outfits.map((o) => [o.signature, o])),
    [outfits]
  );

  const nonNeutralColors = useMemo(
    () => COLORS.filter((c) => c.family !== 'neutral'),
    []
  );

  const handleAddColorPair = (e) => {
    e.preventDefault();
    if (pairA === pairB) return;
    const filtered = colorPairs.filter(
      (p) => !((p.a === pairA && p.b === pairB) || (p.a === pairB && p.b === pairA))
    );
    onUpdateColorPairs([...filtered, { a: pairA, b: pairB, rating: pairRating }]);
  };

  const handleRemoveColorPair = (index) => {
    onUpdateColorPairs(colorPairs.filter((_, i) => i !== index));
  };

  return (
    <section aria-labelledby="studio-heading" className="view-section">
      <div className="section-header">
        <div>
          <h2 id="studio-heading">Outfit Studio</h2>
          <p className="section-subtitle">
            Rule-based outfit suggestions across Separates, One-piece, Saree, Kurta, and Lehenga.
            Archived and laundry items are excluded.
          </p>
        </div>
        <div className="section-actions">
          <button
            type="button"
            className="btn btn-secondary"
            aria-expanded={showColorTable}
            onClick={() => setShowColorTable((v) => !v)}
          >
            {showColorTable ? 'Hide color rules' : 'Edit color rules'}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setSeed((s) => s + 1)}
            disabled={items.length === 0}
          >
            Shuffle combinations
          </button>
        </div>
      </div>

      {showColorTable && (
        <section className="panel-card color-table-panel" aria-labelledby="color-table-heading">
          <h3 id="color-table-heading">Color Compatibility Rules</h3>
          <p className="panel-desc">
            Neutrals (black, white, ivory, beige, grey, navy, brown, gold, silver) match anything
            automatically. Edit non-neutral pairs below:
          </p>

          <form onSubmit={handleAddColorPair} className="color-pair-form">
            <select
              aria-label="First color"
              value={pairA}
              onChange={(e) => setPairA(e.target.value)}
            >
              {nonNeutralColors.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
            <span>+</span>
            <select
              aria-label="Second color"
              value={pairB}
              onChange={(e) => setPairB(e.target.value)}
            >
              {nonNeutralColors.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
            <select
              aria-label="Compatibility rating"
              value={pairRating}
              onChange={(e) => setPairRating(e.target.value)}
            >
              <option value="great">Great match</option>
              <option value="good">Good match</option>
              <option value="clash">Avoid / Clash</option>
            </select>
            <button type="submit" className="btn btn-secondary btn-sm" disabled={pairA === pairB}>
              Save pair
            </button>
          </form>

          <ul className="color-pair-list">
            {colorPairs.map((pair, idx) => (
              <li key={`${pair.a}-${pair.b}`} className="tag-chip">
                <span>
                  {COLOR_MAP[pair.a]?.label ?? pair.a} + {COLOR_MAP[pair.b]?.label ?? pair.b}:{' '}
                  <strong>{pair.rating}</strong>
                </span>
                <button
                  type="button"
                  className="tag-remove-btn"
                  aria-label={`Remove ${pair.a} and ${pair.b} rule`}
                  onClick={() => handleRemoveColorPair(idx)}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="studio-controls" aria-label="Outfit context constraints">
        <div className="studio-select-row">
          <div className="form-field">
            <label htmlFor="studio-occasion">Occasion</label>
            <select
              id="studio-occasion"
              value={occasion}
              onChange={(e) => setOccasion(e.target.value)}
            >
              <option value="any">Any occasion</option>
              {OCCASIONS.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>

          <div className="form-field">
            <label htmlFor="studio-season">Season</label>
            <select
              id="studio-season"
              value={season}
              onChange={(e) => setSeason(e.target.value)}
            >
              <option value="any">Any season</option>
              {SEASONS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>

          <div className="form-field">
            <label htmlFor="studio-weather">Manual weather</label>
            <select
              id="studio-weather"
              value={weather}
              onChange={(e) => setWeather(e.target.value)}
            >
              {WEATHER_OPTIONS.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <fieldset className="studio-comfort-fieldset">
          <legend className="field-legend">Comfort, modesty &amp; accessibility constraints</legend>
          <div className="pill-group">
            {COMFORT_OPTIONS.map((c) => (
              <label key={c.id} className="pill-checkbox">
                <input
                  type="checkbox"
                  checked={comfort.includes(c.id)}
                  onChange={() => toggleComfort(c.id)}
                />
                <span>{c.label}</span>
              </label>
            ))}
          </div>
        </fieldset>
      </div>

      {result.status !== 'ok' ? (
        <div className="empty-state" role="status">
          <h3>No outfit suggestions yet</h3>
          <p>{result.message}</p>
          <div className="empty-state-actions">
            {(result.status === 'empty_wardrobe' ||
              result.status === 'insufficient_items' ||
              result.status === 'all_archived') && (
              <button type="button" className="btn btn-primary" onClick={onGoToCloset}>
                Go to Closet
              </button>
            )}
            {(occasion !== 'any' || season !== 'any' || weather !== 'any' || comfort.length > 0) && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setOccasion('any');
                  setSeason('any');
                  setWeather('any');
                  setComfort([]);
                }}
              >
                Reset context filters
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="outfit-grid">
          {result.outfits.map((outfit, index) => {
            const existing = outfitMapBySig[outfit.signature];
            const isSaved = Boolean(existing?.saved);
            const feedback = existing?.feedback ?? null;

            return (
              <article key={outfit.id} className="outfit-card">
                <div className="outfit-card-header">
                  <span className="outfit-rank">
                    Suggestion #{index + 1} • {outfit.outfitType}
                  </span>
                  <span className="badge badge-neutral">Rule-based</span>
                </div>

                <ul className="outfit-pieces">
                  {outfit.items.map((item) => {
                    const cat = CATEGORY_MAP[item.category];
                    const color = COLOR_MAP[item.color];
                    return (
                      <li key={item.id} className="outfit-piece">
                        <div className="outfit-piece-thumb">
                          {item.photoDataUrl ? (
                            <img src={item.photoDataUrl} alt={item.name} />
                          ) : (
                            <span
                              className="thumb-dot"
                              style={{ backgroundColor: color?.hex ?? '#ccc' }}
                              aria-hidden="true"
                            />
                          )}
                        </div>
                        <div className="outfit-piece-info">
                          <strong>{item.name}</strong>
                          <span>
                            {cat?.label ?? item.category} • {color?.label ?? item.color}
                          </span>
                        </div>
                      </li>
                    );
                  })}
                </ul>

                <p className="outfit-explanation">{outfit.explanation}</p>

                <div className="outfit-actions">
                  <button
                    type="button"
                    className={`btn btn-sm ${feedback === 'like' ? 'btn-primary' : 'btn-secondary'}`}
                    aria-pressed={feedback === 'like'}
                    onClick={() => onFeedbackOutfit(outfit, feedback === 'like' ? null : 'like')}
                  >
                    {feedback === 'like' ? 'Liked' : 'Like'}
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${feedback === 'dislike' ? 'btn-danger' : 'btn-secondary'}`}
                    aria-pressed={feedback === 'dislike'}
                    onClick={() =>
                      onFeedbackOutfit(outfit, feedback === 'dislike' ? null : 'dislike')
                    }
                  >
                    Dislike
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${isSaved ? 'btn-primary' : 'btn-secondary'}`}
                    aria-pressed={isSaved}
                    onClick={() => onSaveOutfit(outfit, !isSaved)}
                  >
                    {isSaved ? 'Saved' : 'Save'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => onWearOutfit(outfit)}
                  >
                    Wear today
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
