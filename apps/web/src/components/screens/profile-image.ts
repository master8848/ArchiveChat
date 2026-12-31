export const AVATAR_MAX_DIMENSION = 160;
export const AVATAR_MAX_DATA_URL_LENGTH = 300_000;
export const AVATAR_ALLOWED_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
] as const;
export const AVATAR_ACCEPT_ATTR = AVATAR_ALLOWED_TYPES.join(',');
export const AVATAR_DATA_URL_RE =
  /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;

export type AvatarValidationResult =
  | { ok: true }
  | { ok: false; error: string };

export function isAllowedAvatarType(type: string): boolean {
  return (AVATAR_ALLOWED_TYPES as readonly string[]).includes(type);
}

export function validateAvatarDataUrl(
  value: string | null | undefined,
  maxLength = AVATAR_MAX_DATA_URL_LENGTH,
): AvatarValidationResult {
  if (!value) return { ok: false, error: 'No image data provided.' };
  if (!AVATAR_DATA_URL_RE.test(value)) {
    return {
      ok: false,
      error: 'Avatar must be a PNG, JPEG, WebP, or GIF data URL.',
    };
  }
  if (value.length > maxLength) {
    return {
      ok: false,
      error: `Avatar image is too large (${Math.round(value.length / 1024)} KB). Use an image under ${Math.round(maxLength / 1024)} KB.`,
    };
  }
  return { ok: true };
}

export function validateAvatarFile(file: { type: string; size: number }): string | null {
  if (!isAllowedAvatarType(file.type)) {
    return 'Unsupported image type. Use PNG, JPEG, WebP, or GIF.';
  }
  if (file.size > 10 * 1024 * 1024) {
    return 'Image file is too large (max 10 MB).';
  }
  return null;
}

export function fitDimensions(
  width: number,
  height: number,
  maxDimension = AVATAR_MAX_DIMENSION,
): { width: number; height: number } {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { width: 1, height: 1 };
  }
  const roundedWidth = Math.max(1, Math.round(width));
  const roundedHeight = Math.max(1, Math.round(height));
  const longest = Math.max(roundedWidth, roundedHeight);
  if (longest <= maxDimension) {
    return { width: roundedWidth, height: roundedHeight };
  }
  const scale = maxDimension / longest;
  return {
    width: Math.max(1, Math.round(roundedWidth * scale)),
    height: Math.max(1, Math.round(roundedHeight * scale)),
  };
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Could not read image file.'));
    };
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.readAsDataURL(file);
  });
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not decode image.'));
    image.src = dataUrl;
  });
}

export async function resizeImageDataUrl(
  dataUrl: string,
  options: { maxDimension?: number; mimeType?: string } = {},
): Promise<string> {
  const maxDimension = options.maxDimension ?? AVATAR_MAX_DIMENSION;
  const image = await loadImage(dataUrl);
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  const size = fitDimensions(width, height, maxDimension);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas is not available for image resizing.');
  context.drawImage(image, 0, 0, size.width, size.height);
  const mimeType = options.mimeType ?? 'image/png';
  const output =
    mimeType === 'image/png'
      ? canvas.toDataURL('image/png')
      : canvas.toDataURL(mimeType, 0.9);
  if (!output || !output.startsWith('data:image/')) {
    throw new Error('Could not export resized image.');
  }
  return output;
}

export async function avatarFileToDataUrl(
  file: File,
  options: { maxDimension?: number; maxDataUrlLength?: number } = {},
): Promise<string> {
  const fileError = validateAvatarFile(file);
  if (fileError) throw new Error(fileError);
  const original = await readFileAsDataUrl(file);
  let output = original;
  if (file.type !== 'image/gif') {
    const mimeType = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
    try {
      output = await resizeImageDataUrl(original, {
        maxDimension: options.maxDimension ?? AVATAR_MAX_DIMENSION,
        mimeType,
      });
    } catch {
      // Fall back to the original data URL when canvas resizing is unavailable.
      output = original;
    }
  }
  const validation = validateAvatarDataUrl(
    output,
    options.maxDataUrlLength ?? AVATAR_MAX_DATA_URL_LENGTH,
  );
  if (!validation.ok) throw new Error(validation.error);
  return output;
}
