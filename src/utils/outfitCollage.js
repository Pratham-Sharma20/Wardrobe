/**
 * Client-side Styled Outfit Collage / Flat-Lay generator.
 * Composites 2 or more garment photos into a clean downloadable PNG card.
 */

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load garment photo for collage.'));
    img.src = src;
  });
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * Generates a styled flat-lay collage PNG data URL from 2+ outfit items.
 * Returns null if fewer than 2 items have photos or if canvas is unavailable.
 */
export async function createOutfitCollage(items, title = 'Outfit Look') {
  const withPhotos = (items || []).filter((item) => Boolean(item?.photoDataUrl));
  if (withPhotos.length < 2 || typeof document === 'undefined') {
    return null;
  }

  const count = Math.min(withPhotos.length, 6);
  const selected = withPhotos.slice(0, count);
  const cols = count === 2 ? 2 : count <= 4 ? 2 : 3;
  const rows = Math.ceil(count / cols);

  const padding = 28;
  const headerHeight = 56;
  const gap = 18;
  const tileW = 240;
  const tileH = 260;

  const width = padding * 2 + cols * tileW + (cols - 1) * gap;
  const height = padding * 2 + headerHeight + rows * tileH + (rows - 1) * gap;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Warm editorial background
  ctx.fillStyle = '#181411';
  ctx.fillRect(0, 0, width, height);

  // Header title
  ctx.fillStyle = '#f5efe6';
  ctx.font = '600 20px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.fillText(title.slice(0, 48), padding, padding + 24);

  ctx.fillStyle = '#c89b6e';
  ctx.font = '500 12px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.fillText(`${selected.length} PIECES · AI WARDROBE`, padding, padding + 44);

  const loaded = await Promise.all(
    selected.map(async (item) => {
      try {
        const img = await loadImage(item.photoDataUrl);
        return { item, img };
      } catch {
        return { item, img: null };
      }
    })
  );

  loaded.forEach(({ item, img }, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = padding + col * (tileW + gap);
    const y = padding + headerHeight + row * (tileH + gap);

    ctx.save();
    drawRoundedRect(ctx, x, y, tileW, tileH, 14);
    ctx.fillStyle = '#241f1b';
    ctx.fill();
    ctx.strokeStyle = '#3d332c';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.clip();

    const imgAreaH = tileH - 44;
    if (img) {
      const scale = Math.min((tileW - 16) / img.width, (imgAreaH - 12) / img.height);
      const drawW = img.width * scale;
      const drawH = img.height * scale;
      const drawX = x + (tileW - drawW) / 2;
      const drawY = y + (imgAreaH - drawH) / 2 + 4;
      ctx.drawImage(img, drawX, drawY, drawW, drawH);
    }

    // Label bar at bottom of tile
    ctx.fillStyle = 'rgba(20, 16, 13, 0.9)';
    ctx.fillRect(x, y + imgAreaH, tileW, 44);

    ctx.fillStyle = '#f5efe6';
    ctx.font = '600 13px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.fillText((item.name || 'Garment').slice(0, 26), x + 12, y + imgAreaH + 19);

    ctx.fillStyle = '#b8aa9c';
    ctx.font = '400 11px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.fillText(`${item.category || ''} · ${item.color || ''}`.slice(0, 30), x + 12, y + imgAreaH + 35);

    ctx.restore();
  });

  return canvas.toDataURL('image/png');
}
