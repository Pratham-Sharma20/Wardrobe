import assert from 'node:assert/strict';
import { test } from 'vitest';
import { MAX_PHOTO_BYTES, processPhotoFile } from '../src/utils/photo.js';

test('processPhotoFile rejects missing, HEIC, unsupported, and oversized files cleanly', async () => {
  const missing = await processPhotoFile(null);
  assert.equal(missing.dataUrl, null);
  assert.match(missing.error, /No file selected/);

  const heicMime = await processPhotoFile({ type: 'image/heic', size: 1024, name: 'photo.heic' });
  assert.equal(heicMime.dataUrl, null);
  assert.match(heicMime.error, /HEIC/);

  const heicExt = await processPhotoFile({ type: '', size: 1024, name: 'IMG_001.HEIC' });
  assert.equal(heicExt.dataUrl, null);
  assert.match(heicExt.error, /HEIC/);

  const badMime = await processPhotoFile({ type: 'application/pdf', size: 1024 });
  assert.equal(badMime.dataUrl, null);
  assert.match(badMime.error, /Unsupported image format/);

  const tooBig = await processPhotoFile({
    type: 'image/png',
    size: MAX_PHOTO_BYTES + 100,
  });
  assert.equal(tooBig.dataUrl, null);
  assert.match(tooBig.error, /Image is too large/);
});
