/**
 * Random-access ZIP reader over a Blob. It reads the central directory and then only the
 * byte ranges it is asked for, so a large archive is never loaded into memory as a whole.
 * Supports stored (0) and deflated (8) entries; no ZIP64, no encryption.
 */
import { inflateSync } from 'fflate';
import { blobBytes } from './hash';
import { ArchiveError, isSafeEntryPath } from './validation';

export interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  localHeaderOffset: number;
  isDirectory: boolean;
}

export interface ZipFile {
  blob: Blob;
  entries: ZipEntry[];
  byName: Map<string, ZipEntry>;
}

const EOCD_SIG = 0x06054b50;
const CENTRAL_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;
const EOCD_MIN = 22;
const MAX_COMMENT = 0xffff;

function notZip(detail: string): ArchiveError {
  return new ArchiveError('not_zip', `The file is not a readable ZIP archive (${detail}).`, detail);
}

export async function openZip(blob: Blob): Promise<ZipFile> {
  if (blob.size < EOCD_MIN) throw notZip('too small');
  const tailStart = Math.max(0, blob.size - (EOCD_MIN + MAX_COMMENT));
  const tail = await blobBytes(blob.slice(tailStart));
  const tailView = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  let eocd = -1;
  for (let i = tail.length - EOCD_MIN; i >= 0; i--) {
    if (tailView.getUint32(i, true) === EOCD_SIG) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw notZip('end of central directory not found');

  const count = tailView.getUint16(eocd + 10, true);
  const cdSize = tailView.getUint32(eocd + 12, true);
  const cdOffset = tailView.getUint32(eocd + 16, true);
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new ArchiveError('unsupported_zip', 'ZIP64 archives are not supported.');
  }
  if (cdOffset + cdSize > blob.size) throw notZip('central directory out of range');

  const cd = await blobBytes(blob.slice(cdOffset, cdOffset + cdSize));
  const view = new DataView(cd.buffer, cd.byteOffset, cd.byteLength);
  const decoder = new TextDecoder('utf-8');
  const entries: ZipEntry[] = [];
  const byName = new Map<string, ZipEntry>();
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > cd.length || view.getUint32(p, true) !== CENTRAL_SIG) throw notZip('bad central directory');
    const flags = view.getUint16(p + 8, true);
    if (flags & 1) throw new ArchiveError('unsupported_zip', 'Encrypted ZIP archives are not supported.');
    const method = view.getUint16(p + 10, true);
    const compressedSize = view.getUint32(p + 20, true);
    const size = view.getUint32(p + 24, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const localHeaderOffset = view.getUint32(p + 42, true);
    const name = decoder.decode(cd.subarray(p + 46, p + 46 + nameLen));
    if (!isSafeEntryPath(name)) {
      throw new ArchiveError('unsafe_path', `The archive contains an unsafe entry path: "${name}".`, name);
    }
    const entry: ZipEntry = {
      name,
      method,
      compressedSize,
      size,
      localHeaderOffset,
      isDirectory: name.endsWith('/'),
    };
    entries.push(entry);
    byName.set(name, entry);
    p += 46 + nameLen + extraLen + commentLen;
  }
  return { blob, entries, byName };
}

async function dataRange(zip: ZipFile, entry: ZipEntry): Promise<Blob> {
  const header = await blobBytes(zip.blob.slice(entry.localHeaderOffset, entry.localHeaderOffset + 30));
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  if (header.length < 30 || view.getUint32(0, true) !== LOCAL_SIG) throw notZip(`bad local header for ${entry.name}`);
  const start = entry.localHeaderOffset + 30 + view.getUint16(26, true) + view.getUint16(28, true);
  if (start + entry.compressedSize > zip.blob.size) throw notZip(`entry ${entry.name} out of range`);
  return zip.blob.slice(start, start + entry.compressedSize);
}

/** Uncompressed bytes of one entry. */
export async function readEntry(zip: ZipFile, entry: ZipEntry): Promise<Uint8Array> {
  const raw = await blobBytes(await dataRange(zip, entry));
  if (entry.method === 0) return raw;
  if (entry.method === 8) {
    try {
      return inflateSync(raw, { out: new Uint8Array(entry.size) });
    } catch {
      throw notZip(`entry ${entry.name} cannot be inflated`);
    }
  }
  throw new ArchiveError('unsupported_zip', `Unsupported compression method ${entry.method} for ${entry.name}.`);
}

/** The single top-level folder all entries live under, or `null` when there is none. */
export function singleRootFolder(zip: ZipFile): string | null {
  let root: string | null = null;
  for (const e of zip.entries) {
    const slash = e.name.indexOf('/');
    if (slash < 0) return null;
    const first = e.name.slice(0, slash);
    if (root === null) root = first;
    else if (root !== first) return null;
  }
  return root;
}
