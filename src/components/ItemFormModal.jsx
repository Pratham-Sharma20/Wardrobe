import { useEffect, useRef, useState } from 'react';
import {
  CATEGORIES,
  COLORS,
  COLOR_MAP,
  COMFORT_OPTIONS,
  OCCASIONS,
  SEASONS,
} from '../data/constants.js';
import { processPhotoFile } from '../utils/photo.js';

const CATEGORY_GROUPS = ['Western', 'Traditional & Fusion', 'Layers & Finishing'];

function buildInitialState(initialItem) {
  if (initialItem) {
    return {
      name: initialItem.name ?? '',
      category: initialItem.category ?? 'top',
      color: initialItem.color ?? 'black',
      seasons: initialItem.seasons ?? ['all-season'],
      occasions: initialItem.occasions ?? ['casual'],
      fabric: initialItem.fabric ?? '',
      price: initialItem.price != null ? String(initialItem.price) : '',
      inLaundry: Boolean(initialItem.inLaundry),
      archived: Boolean(initialItem.archived),
      comfort: initialItem.comfort ?? [],
      tags: initialItem.tags ?? [],
      photoDataUrl: initialItem.photoDataUrl ?? null,
    };
  }
  return {
    name: '',
    category: 'top',
    color: 'ivory',
    seasons: ['all-season'],
    occasions: ['casual'],
    fabric: '',
    price: '',
    inLaundry: false,
    archived: false,
    comfort: [],
    tags: [],
    photoDataUrl: null,
  };
}

export function ItemFormModal({ open, initialItem, onSave, onClose }) {
  const [form, setForm] = useState(() => buildInitialState(initialItem));
  const [tagInput, setTagInput] = useState('');
  const [editingTagIndex, setEditingTagIndex] = useState(null);
  const [editingTagValue, setEditingTagValue] = useState('');
  const [photoError, setPhotoError] = useState(null);
  const [formError, setFormError] = useState(null);
  const [isReadingPhoto, setIsReadingPhoto] = useState(false);

  const nameInputRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    nameInputRef.current?.focus();

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const toggleMulti = (field, value) => {
    setForm((prev) => {
      const exists = prev[field].includes(value);
      return {
        ...prev,
        [field]: exists ? prev[field].filter((v) => v !== value) : [...prev[field], value],
      };
    });
  };

  const handlePhotoChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPhotoError(null);
    setIsReadingPhoto(true);
    const { dataUrl, error } = await processPhotoFile(file);
    setIsReadingPhoto(false);
    if (error) {
      setPhotoError(error);
      return;
    }
    setForm((prev) => ({ ...prev, photoDataUrl: dataUrl }));
  };

  const handleAddTag = () => {
    const cleaned = tagInput.trim().toLowerCase();
    if (!cleaned) return;
    if (!form.tags.includes(cleaned)) {
      setForm((prev) => ({ ...prev, tags: [...prev.tags, cleaned] }));
    }
    setTagInput('');
  };

  const handleRemoveTag = (index) => {
    setForm((prev) => ({
      ...prev,
      tags: prev.tags.filter((_, i) => i !== index),
    }));
    if (editingTagIndex === index) {
      setEditingTagIndex(null);
    }
  };

  const startEditTag = (index) => {
    setEditingTagIndex(index);
    setEditingTagValue(form.tags[index]);
  };

  const commitEditTag = (index) => {
    const cleaned = editingTagValue.trim().toLowerCase();
    if (!cleaned) {
      handleRemoveTag(index);
      return;
    }
    setForm((prev) => {
      const next = [...prev.tags];
      next[index] = cleaned;
      return { ...prev, tags: Array.from(new Set(next)) };
    });
    setEditingTagIndex(null);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setFormError(null);

    const trimmedName = form.name.trim();
    if (!trimmedName) {
      setFormError('Please enter an item name.');
      nameInputRef.current?.focus();
      return;
    }

    let parsedPrice = null;
    if (form.price.trim() !== '') {
      const num = Number(form.price);
      if (Number.isNaN(num) || num < 0) {
        setFormError('Price must be a valid non-negative number.');
        return;
      }
      parsedPrice = num;
    }

    const nowIso = new Date().toISOString();
    const record = {
      id: initialItem?.id ?? `item-${crypto.randomUUID()}`,
      name: trimmedName,
      category: form.category,
      color: form.color,
      seasons: form.seasons,
      occasions: form.occasions,
      fabric: form.fabric.trim(),
      price: parsedPrice,
      inLaundry: form.inLaundry,
      archived: form.archived,
      comfort: form.comfort,
      tags: form.tags,
      photoDataUrl: form.photoDataUrl,
      wearCount: initialItem?.wearCount ?? 0,
      lastWornAt: initialItem?.lastWornAt ?? null,
      createdAt: initialItem?.createdAt ?? nowIso,
      updatedAt: nowIso,
    };

    onSave(record);
  };

  const selectedColor = COLOR_MAP[form.color];

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="modal-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="item-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2 id="item-modal-title" className="modal-title">
            {initialItem ? 'Edit Wardrobe Item' : 'Add Wardrobe Item'}
          </h2>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={onClose}
            aria-label="Close modal"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} className="item-form" noValidate>
          {formError && (
            <div className="alert alert-error" role="alert">
              {formError}
            </div>
          )}

          <div className="form-grid">
            <div className="form-field">
              <label htmlFor="item-name">
                Item name <span aria-hidden="true">*</span>
              </label>
              <input
                ref={nameInputRef}
                id="item-name"
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                placeholder="e.g., Handloom Cotton Kurta"
              />
            </div>

            <div className="form-field">
              <label htmlFor="item-category">Category (Western, Traditional & Fusion)</label>
              <select
                id="item-category"
                value={form.category}
                onChange={(e) => setForm((prev) => ({ ...prev, category: e.target.value }))}
              >
                {CATEGORY_GROUPS.map((group) => (
                  <optgroup key={group} label={group}>
                    {CATEGORIES.filter((c) => c.group === group).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>

            <div className="form-field">
              <label htmlFor="item-color">Primary color</label>
              <div className="color-select-wrap">
                <span
                  className="color-swatch"
                  style={{ backgroundColor: selectedColor?.hex ?? '#ccc' }}
                  aria-hidden="true"
                />
                <select
                  id="item-color"
                  value={form.color}
                  onChange={(e) => setForm((prev) => ({ ...prev, color: e.target.value }))}
                >
                  {COLORS.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="form-field">
              <label htmlFor="item-fabric">Fabric (optional)</label>
              <input
                id="item-fabric"
                type="text"
                value={form.fabric}
                onChange={(e) => setForm((prev) => ({ ...prev, fabric: e.target.value }))}
                placeholder="e.g., Cotton, Silk, Linen, Denim"
              />
            </div>

            <div className="form-field">
              <label htmlFor="item-price">Price (optional, for cost per wear)</label>
              <input
                id="item-price"
                type="number"
                min="0"
                step="0.01"
                value={form.price}
                onChange={(e) => setForm((prev) => ({ ...prev, price: e.target.value }))}
                placeholder="e.g., 45.00"
              />
            </div>

            <div className="form-field form-field--checkbox">
              <label className="checkbox-inline">
                <input
                  type="checkbox"
                  checked={form.inLaundry}
                  onChange={(e) => setForm((prev) => ({ ...prev, inLaundry: e.target.checked }))}
                />
                <span>Currently in laundry (exclude from outfit suggestions)</span>
              </label>
            </div>
          </div>

          <div className="form-section">
            <span className="field-legend">Photo preview (optional, stored locally)</span>
            <div className="photo-upload-row">
              {form.photoDataUrl ? (
                <div className="photo-preview-box">
                  <img src={form.photoDataUrl} alt={`${form.name || 'Item'} preview`} />
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      setForm((prev) => ({ ...prev, photoDataUrl: null }));
                      setPhotoError(null);
                    }}
                  >
                    Remove photo
                  </button>
                </div>
              ) : (
                <div className="photo-placeholder-box">No photo selected</div>
              )}
              <div className="photo-input-col">
                <label htmlFor="item-photo" className="btn btn-secondary">
                  {isReadingPhoto ? 'Reading image…' : 'Choose image'}
                </label>
                <input
                  id="item-photo"
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
                  onChange={handlePhotoChange}
                  className="sr-only"
                />
                <p className="field-hint">JPEG, PNG, WebP, GIF, or AVIF up to 5 MB.</p>
                {photoError && (
                  <p className="field-error" role="alert">
                    {photoError}
                  </p>
                )}
              </div>
            </div>
          </div>

          <fieldset className="form-section">
            <legend className="field-legend">Seasons / Weather</legend>
            <div className="pill-group">
              {SEASONS.map((s) => (
                <label key={s.id} className="pill-checkbox">
                  <input
                    type="checkbox"
                    checked={form.seasons.includes(s.id)}
                    onChange={() => toggleMulti('seasons', s.id)}
                  />
                  <span>{s.label}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset className="form-section">
            <legend className="field-legend">Occasions</legend>
            <div className="pill-group">
              {OCCASIONS.map((o) => (
                <label key={o.id} className="pill-checkbox">
                  <input
                    type="checkbox"
                    checked={form.occasions.includes(o.id)}
                    onChange={() => toggleMulti('occasions', o.id)}
                  />
                  <span>{o.label}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset className="form-section">
            <legend className="field-legend">Comfort, Modesty & Accessibility Preferences</legend>
            <div className="pill-group">
              {COMFORT_OPTIONS.map((c) => (
                <label key={c.id} className="pill-checkbox">
                  <input
                    type="checkbox"
                    checked={form.comfort.includes(c.id)}
                    onChange={() => toggleMulti('comfort', c.id)}
                  />
                  <span>{c.label}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <div className="form-section">
            <label htmlFor="item-tag-input" className="field-legend">
              Manual tags (user-entered, click any tag to edit)
            </label>
            <div className="tag-input-row">
              <input
                id="item-tag-input"
                type="text"
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddTag();
                  }
                }}
                placeholder="e.g., pockets, handloom, soft-collar"
              />
              <button type="button" className="btn btn-secondary" onClick={handleAddTag}>
                Add tag
              </button>
            </div>
            {form.tags.length > 0 && (
              <ul className="tag-list" aria-label="Manual item tags">
                {form.tags.map((tag, index) => (
                  <li key={`${tag}-${index}`} className="tag-chip">
                    {editingTagIndex === index ? (
                      <input
                        type="text"
                        className="tag-edit-input"
                        value={editingTagValue}
                        aria-label={`Edit tag ${tag}`}
                        autoFocus
                        onChange={(e) => setEditingTagValue(e.target.value)}
                        onBlur={() => commitEditTag(index)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            commitEditTag(index);
                          } else if (e.key === 'Escape') {
                            e.stopPropagation();
                            setEditingTagIndex(null);
                          }
                        }}
                      />
                    ) : (
                      <button
                        type="button"
                        className="tag-edit-btn"
                        onClick={() => startEditTag(index)}
                        title="Click to edit tag"
                      >
                        #{tag}
                      </button>
                    )}
                    <button
                      type="button"
                      className="tag-remove-btn"
                      onClick={() => handleRemoveTag(index)}
                      aria-label={`Remove tag ${tag}`}
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="modal-actions">
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={isReadingPhoto}>
              {initialItem ? 'Save changes' : 'Add to closet'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
