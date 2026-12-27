const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
]);

export const MAX_PHOTO_BYTES = 5 * 1024 * 1024; // 5 MB raw upload limit

function isHeicFile(file) {
  const type = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();
  return (
    type === 'image/heic' ||
    type === 'image/heif' ||
    name.endsWith('.heic') ||
    name.endsWith('.heif')
  );
}

/**
 * Validates and converts an uploaded image File into a compact data URL.
 * Returns { dataUrl, error } so callers can surface clear UI errors without throwing.
 */
export async function processPhotoFile(file, options = {}) {
  const maxBytes = options.maxBytes ?? MAX_PHOTO_BYTES;

  if (!file) {
    return { dataUrl: null, error: 'No file selected.' };
  }

  if (isHeicFile(file)) {
    return {
      dataUrl: null,
      error:
        'HEIC/HEIF photos are not supported by most web browsers. Please convert to JPEG, PNG, or WebP first.',
    };
  }

  if (file.type && !ALLOWED_MIME_TYPES.has(file.type)) {
    return {
      dataUrl: null,
      error:
        'Unsupported image format (such as HEIC or PDF). Please choose a JPEG, PNG, WebP, GIF, or AVIF image.',
    };
  }

  if (typeof file.size === 'number' && file.size > maxBytes) {
    const maxMb = (maxBytes / (1024 * 1024)).toFixed(1);
    return {
      dataUrl: null,
      error: `Image is too large (${(file.size / (1024 * 1024)).toFixed(1)} MB). Maximum allowed size is ${maxMb} MB.`,
    };
  }

  try {
    const rawDataUrl = await readFileAsDataUrl(file);
    const resized = await resizeDataUrlIfPossible(rawDataUrl, 720);
    return { dataUrl: resized, error: null };
  } catch (err) {
    return {
      dataUrl: null,
      error: err?.message || 'Could not read the selected image file.',
    };
  }
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    if (typeof FileReader === 'undefined') {
      reject(new Error('FileReader is not available in this browser.'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not decode image data.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

async function resizeDataUrlIfPossible(dataUrl, maxDimension) {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return dataUrl;
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const { width, height } = img;
      if (!width || !height || (width <= maxDimension && height <= maxDimension)) {
        resolve(dataUrl);
        return;
      }

      const scale = Math.min(maxDimension / width, maxDimension / height);
      const targetWidth = Math.max(1, Math.round(width * scale));
      const targetHeight = Math.max(1, Math.round(height * scale));

      try {
        const canvas = document.createElement('canvas');
        canvas.width = targetWidth;
        canvas.height = targetHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
        const compressed = canvas.toDataURL('image/webp', 0.82);
        resolve(compressed.startsWith('data:image/') ? compressed : dataUrl);
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}
