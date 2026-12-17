/**
 * Image helpers. The header parsers are pure; thumbnail and resize use canvas and
 * return `null` wherever the browser cannot decode the image (or no canvas exists).
 */
import { deferred } from './async';

export interface ImageSize {
  width: number;
  height: number;
}

const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/tiff': 'tif',
  'image/bmp': 'bmp',
};

/** File extension for an archive entry. JPEG gives `jpg` as in the contract. */
export function extForMime(mime: string): string {
  return EXT_BY_MIME[mime.toLowerCase()] ?? 'bin';
}

const MIME_BY_EXT: Record<string, string> = Object.fromEntries(
  Object.entries(EXT_BY_MIME).map(([mime, ext]) => [ext, mime]),
);

export function mimeForPath(path: string): string {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  if (ext === 'jpeg') return 'image/jpeg';
  return MIME_BY_EXT[ext] ?? 'application/octet-stream';
}

/** MIME type from magic bytes, falling back to what the browser declared. */
export function sniffMime(bytes: Uint8Array, declared: string): string {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  return declared && declared.startsWith('image/') ? declared.toLowerCase() : 'application/octet-stream';
}

function jpegSize(b: Uint8Array): ImageSize | null {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    let marker = b[i + 1]!;
    // Fill bytes before a marker are legal.
    while (marker === 0xff && i + 2 < b.length) {
      i++;
      marker = b[i + 1]!;
    }
    i += 2;
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) continue;
    if (marker === 0xd9 || marker === 0xda) return null;
    if (i + 1 >= b.length) return null;
    const len = (b[i]! << 8) | b[i + 1]!;
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      if (i + 6 >= b.length) return null;
      const height = (b[i + 3]! << 8) | b[i + 4]!;
      const width = (b[i + 5]! << 8) | b[i + 6]!;
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (len < 2) return null;
    i += len;
  }
  return null;
}

function pngSize(b: Uint8Array): ImageSize | null {
  if (b.length < 24) return null;
  // IHDR is always the first chunk: 8 signature + 4 length + 4 type, then width/height.
  if (b[12] !== 0x49 || b[13] !== 0x48 || b[14] !== 0x44 || b[15] !== 0x52) return null;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  return width > 0 && height > 0 ? { width, height } : null;
}

/**
 * Stored pixel dimensions read from the file header (JPEG SOF / PNG IHDR), i.e. before
 * any EXIF rotation is applied. `null` for other containers.
 */
export function readImageSize(bytes: Uint8Array): ImageSize | null {
  const mime = sniffMime(bytes, '');
  if (mime === 'image/jpeg') return jpegSize(bytes);
  if (mime === 'image/png') return pngSize(bytes);
  return null;
}

/* ---------- browser-only decoding ---------- */

interface Decoded {
  source: CanvasImageSource;
  width: number;
  height: number;
  release: () => void;
}

async function decode(blob: Blob): Promise<Decoded | null> {
  if (typeof document === 'undefined') return null;
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(blob);
      return { source: bmp, width: bmp.width, height: bmp.height, release: () => bmp.close() };
    } catch {
      // fall through to <img>
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = 'async';
    const loaded = deferred<void>();
    img.onload = () => loaded.resolve();
    img.onerror = () => loaded.reject(new Error('decode failed'));
    img.src = url;
    await loaded.promise;
    return {
      source: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      release: () => URL.revokeObjectURL(url),
    };
  } catch {
    URL.revokeObjectURL(url);
    return null;
  }
}

/** Size as the browser decodes it; used only when the header could not be parsed. */
export async function decodeImageSize(blob: Blob): Promise<ImageSize | null> {
  const d = await decode(blob);
  if (!d) return null;
  const size = { width: d.width, height: d.height };
  d.release();
  return size.width > 0 && size.height > 0 ? size : null;
}

export interface ResizedImage {
  blob: Blob;
  width: number;
  height: number;
}

/**
 * Re-encodes an image as JPEG with its long edge limited to `maxLongEdge` (never upscaled).
 * Returns `null` when the image cannot be decoded.
 */
export async function resizeToJpeg(
  blob: Blob,
  maxLongEdge: number,
  quality: number,
): Promise<ResizedImage | null> {
  const d = await decode(blob);
  if (!d) return null;
  try {
    const longEdge = Math.max(d.width, d.height);
    if (longEdge === 0) return null;
    const scale = Math.min(1, maxLongEdge / longEdge);
    const width = Math.max(1, Math.round(d.width * scale));
    const height = Math.max(1, Math.round(d.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(d.source, 0, 0, width, height);
    const encoded = deferred<Blob | null>();
    canvas.toBlob((b) => encoded.resolve(b), 'image/jpeg', quality);
    const out = await encoded.promise;
    // Releases the backing store early; iOS keeps a small budget for canvas memory.
    canvas.width = 0;
    canvas.height = 0;
    return out ? { blob: out, width, height } : null;
  } finally {
    d.release();
  }
}

export async function makeThumbnail(blob: Blob, maxEdge = 360): Promise<Blob | null> {
  try {
    const r = await resizeToJpeg(blob, maxEdge, 0.7);
    return r ? r.blob : null;
  } catch {
    return null;
  }
}
