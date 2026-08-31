import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getMediaUploadLimits,
  validateImagePixelCount,
  validateUploadByteSize,
} from './upload-limits.ts';

test('media upload limits use safe defaults and valid overrides', () => {
  assert.deepEqual(getMediaUploadLimits({}), {
    maxUploadBytes: 10 * 1024 * 1024,
    maxImagePixels: 40_000_000,
    processingTimeoutSeconds: 15,
  });
  assert.deepEqual(getMediaUploadLimits({
    CORVINE_MAX_UPLOAD_BYTES: '1234',
    CORVINE_MAX_IMAGE_PIXELS: '5678',
    CORVINE_IMAGE_PROCESSING_TIMEOUT_SECONDS: '9',
  }), {
    maxUploadBytes: 1234,
    maxImagePixels: 5678,
    processingTimeoutSeconds: 9,
  });
});

test('media upload validation rejects oversized bytes and pixels', () => {
  const limits = getMediaUploadLimits({
    CORVINE_MAX_UPLOAD_BYTES: '100',
    CORVINE_MAX_IMAGE_PIXELS: '1000',
  });

  assert.equal(validateUploadByteSize(100, limits), undefined);
  assert.equal(validateUploadByteSize(101, limits), 'upload_too_large');
  assert.equal(validateImagePixelCount(10, 100, limits), undefined);
  assert.equal(validateImagePixelCount(11, 100, limits), 'image_too_large');
});
