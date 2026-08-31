export interface MediaUploadLimits {
  maxUploadBytes: number;
  maxImagePixels: number;
  processingTimeoutSeconds: number;
}

const defaults: MediaUploadLimits = {
  maxUploadBytes: 10 * 1024 * 1024,
  maxImagePixels: 40_000_000,
  processingTimeoutSeconds: 15,
};

export function getMediaUploadLimits(
  env: Record<string, string | undefined> = process.env,
): MediaUploadLimits {
  return {
    maxUploadBytes: positiveInteger(env.CORVINE_MAX_UPLOAD_BYTES, defaults.maxUploadBytes),
    maxImagePixels: positiveInteger(env.CORVINE_MAX_IMAGE_PIXELS, defaults.maxImagePixels),
    processingTimeoutSeconds: positiveInteger(
      env.CORVINE_IMAGE_PROCESSING_TIMEOUT_SECONDS,
      defaults.processingTimeoutSeconds,
    ),
  };
}

export function validateUploadByteSize(
  byteSize: number,
  limits: MediaUploadLimits,
): 'upload_too_large' | undefined {
  return byteSize > limits.maxUploadBytes ? 'upload_too_large' : undefined;
}

export function validateImagePixelCount(
  width: number | undefined,
  height: number | undefined,
  limits: MediaUploadLimits,
): 'image_too_large' | undefined {
  if (!width || !height) {
    return undefined;
  }

  return width * height > limits.maxImagePixels ? 'image_too_large' : undefined;
}

function positiveInteger(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}
