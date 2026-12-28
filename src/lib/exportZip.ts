/**
 * Scan archive export (docs/SCAN_FORMAT.md §2).
 *
 * Two steps so the UI can show sizes before anything is built:
 *   planExport()  decides what goes where (and resizes images into a disk-backed cache),
 *   buildPart()   streams one part through fflate's `Zip` into a Blob.
 * Photos are read one at a time and handed to the browser as Blob pieces right away,
 * so JavaScript never holds more than one photo.
 */
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import { buildArchiveReadme } from './archiveReadme';
import { getPlan, PLAN_PATH, type SchoolPlan } from './plan';
import {
  clearExportCache,
  correctionPhotoPath,
  DataError,
  getDb,
  getExportCache,
  getPhotoBlob,
  getSession,
  listAreas,
  listAllCorrectionPhotos,
  listCorrections,
  listMeasurements,
  listPhotos,
  putExportCache,
} from './db';
import { blobBytes, bytesToBlob, sha256Hex, utf8 } from './hash';
import { extForMime, type ResizedImage } from './image';
import {
  APP_NAME,
  APP_VERSION,
  FORMAT_VERSION,
  MANIFEST_FILES,
  RESIZE_JPEG_QUALITY,
  RESIZE_LONG_EDGE_PX,
  SCAN_FORMAT,
  type Area,
  type Correction,
  type CorrectionPhoto,
  type ImageExportMode,
  type Manifest,
  type Measurement,
  type PhotoMeta,
  type Session,
  type StoredPhoto,
} from './types';

export type CorrectionScope = 'open' | 'all' | 'none';
export type ResizeFn = (blob: Blob) => Promise<ResizedImage | null>;

export interface ExportOptions {
  sessionId: string;
  mode: ImageExportMode;
  /** Upper size of one part in bytes; 0 writes a single archive. */
  maxPartBytes: number;
  /** Which corrections travel with the session. Default: those not completed yet. */
  corrections?: CorrectionScope;
  /** Needed for mode `resized`. */
  resize?: ResizeFn;
  now?: Date;
  onProgress?: (done: number, total: number) => void;
}

export interface ExportItem {
  /** Photo id, or `<correctionId>_<n>` for a correction photo. */
  id: string;
  kind: 'photo' | 'correction';
  path: string;
  bytes: number;
  sha256: string;
  part: number;
  /** True when the exported bytes are a resized copy held in the export cache. */
  cached: boolean;
}

export interface ExportPartInfo {
  index: number;
  total: number;
  fileName: string;
  /** Upper bound; metadata is counted uncompressed. */
  estimatedBytes: number;
  imageCount: number;
}

export interface ExportWarning {
  code: 'resize_failed' | 'part_exceeds_limit';
  subject: string;
}

export interface ExportPlan {
  session: Session;
  exportedAt: string;
  mode: ImageExportMode;
  /** Manifest imageExport to declare when stored resized bytes must not be called original. */
  declaredImageExport?: Manifest['imageExport'];
  areas: Area[];
  photos: PhotoMeta[];
  measurements: Measurement[];
  corrections: Correction[];
  /** Interior plan, when one is loaded: tells the pipeline where each room stands. */
  interiorPlan: SchoolPlan | null;
  items: ExportItem[];
  parts: ExportPartInfo[];
  estimatedBytes: number;
  warnings: ExportWarning[];
}

export interface ExportEstimate {
  photos: number;
  photoBytes: number;
  correctionPhotos: number;
  correctionPhotoBytes: number;
  measurements: number;
  corrections: number;
}

/** A part with more image data than this may exhaust memory on a phone. */
export const LARGE_PART_IMAGE_BYTES = 200 * 1024 * 1024;

/** True when one part could carry more than the safe image data (0 = one part without split). */
export function partImageDataExceeds(
  totalImageBytes: number,
  maxPartBytes: number,
  threshold = LARGE_PART_IMAGE_BYTES,
): boolean {
  if (totalImageBytes <= threshold) return false;
  return maxPartBytes === 0 || maxPartBytes > threshold;
}

export function partFileName(sessionName: string, index: number, total: number): string {
  if (total <= 1) return `${sessionName}.zip`;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${sessionName}_part${pad(index)}of${pad(total)}.zip`;
}

export function photoArchivePath(area: Pick<Area, 'id' | 'domain'>, photoId: string, mime: string): string {
  return `${area.domain}/${area.id}/${photoId}.${extForMime(mime)}`;
}

/** Builds the record in the field order of the contract. */
function toPhotoMeta(p: StoredPhoto, path: string): PhotoMeta {
  return {
    id: p.id,
    sessionId: p.sessionId,
    areaId: p.areaId,
    path,
    mime: p.mime,
    bytes: p.bytes,
    sha256: p.sha256,
    width: p.width,
    height: p.height,
    capturedAt: p.capturedAt,
    capture: { mode: p.capture.mode, sensorTiming: p.capture.sensorTiming },
    gps: p.gps,
    heading: p.heading,
    tilt: p.tilt,
    sensorStatus: { gps: p.sensorStatus.gps, orientation: p.sensorStatus.orientation },
    notes: p.notes,
    tags: p.tags,
  };
}

interface SessionData {
  session: Session;
  areas: Area[];
  photos: StoredPhoto[];
  measurements: Measurement[];
  corrections: Correction[];
  correctionPhotos: CorrectionPhoto[];
}

async function collect(sessionId: string, scope: CorrectionScope): Promise<SessionData> {
  const session = await getSession(sessionId);
  if (!session) throw new DataError('not_found', 'Session does not exist.');
  const [areas, photos, allMeasurements, allCorrections, allCorrectionPhotos] = await Promise.all([
    listAreas(),
    listPhotos({ sessionId }),
    listMeasurements(),
    listCorrections(),
    listAllCorrectionPhotos(),
  ]);
  const corrections = allCorrections
    .filter((c) => scope === 'all' || (scope === 'open' && c.status !== 'completed'))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  const correctionIds = new Set(corrections.map((c) => c.id));
  const linked = new Set(corrections.flatMap((c) => c.measurementIds));
  // Measurements of this session, those taken outside any session, and those a correction cites.
  const measurements = allMeasurements
    .filter((m) => m.sessionId === sessionId || m.sessionId === null || linked.has(m.id))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  const correctionPhotos = allCorrectionPhotos
    .filter((p) => correctionIds.has(p.correctionId))
    .sort((a, b) => a.correctionId.localeCompare(b.correctionId) || a.n - b.n);
  areas.sort((a, b) => a.id.localeCompare(b.id));
  return { session, areas, photos, measurements, corrections, correctionPhotos };
}

/** What an export of this session would contain, from stored sizes only (no image is read). */
export async function estimateExport(sessionId: string, scope: CorrectionScope = 'open'): Promise<ExportEstimate> {
  const d = await collect(sessionId, scope);
  return {
    photos: d.photos.length,
    photoBytes: d.photos.reduce((sum, p) => sum + p.bytes, 0),
    correctionPhotos: d.correctionPhotos.length,
    correctionPhotoBytes: d.correctionPhotos.reduce((sum, p) => sum + p.bytes, 0),
    measurements: d.measurements.length,
    corrections: d.corrections.length,
  };
}

const json = (value: unknown): Uint8Array => utf8(`${JSON.stringify(value, null, 2)}\n`);

function buildManifest(plan: ExportPlan, partIndex: number, total: number): Manifest {
  return {
    format: SCAN_FORMAT,
    formatVersion: FORMAT_VERSION,
    app: { name: APP_NAME, version: APP_VERSION },
    exportedAt: plan.exportedAt,
    session: {
      id: plan.session.id,
      name: plan.session.name,
      dayNumber: plan.session.dayNumber,
      startedAt: plan.session.startedAt,
      endedAt: plan.session.endedAt,
      notes: plan.session.notes,
      device: { userAgent: plan.session.device.userAgent, platform: plan.session.device.platform },
    },
    part: { index: partIndex, total },
    imageExport:
      plan.declaredImageExport ??
      (plan.mode === 'resized'
        ? { mode: 'resized', maxLongEdgePx: RESIZE_LONG_EDGE_PX, jpegQuality: RESIZE_JPEG_QUALITY }
        : { mode: 'original', maxLongEdgePx: null, jpegQuality: null }),
    counts: {
      areas: plan.areas.length,
      photos: plan.photos.length,
      measurements: plan.measurements.length,
      corrections: plan.corrections.length,
    },
    files: { ...MANIFEST_FILES },
    photoIndex: plan.items.map((i) => ({
      id: i.id,
      path: i.path,
      bytes: i.bytes,
      sha256: i.sha256,
      part: i.part,
    })),
  };
}

/** Bytes a ZIP entry adds besides its data: local header, data descriptor, central record. */
function entryOverhead(root: string, path: string): number {
  const nameLength = root.length + 1 + path.length;
  return 30 + nameLength + 16 + 46 + nameLength;
}

const EOCD_BYTES = 22;
/** fflate writes no ZIP64, so one part has to stay below 4 GiB and 65535 entries. */
const MAX_ZIP_BYTES = 0xffff_ffff - 1024;
const MAX_ZIP_ENTRIES = 65_000;

function metadataEntries(plan: ExportPlan, partIndex: number, total: number): Array<[string, Uint8Array]> {
  const manifest = buildManifest(plan, partIndex, total);
  const fileName = partFileName(plan.session.name, partIndex, total);
  return [
    ['manifest.json', json(manifest)],
    ['README.md', utf8(buildArchiveReadme(manifest, fileName))],
    [MANIFEST_FILES.areas, json(plan.areas)],
    [MANIFEST_FILES.photos, json(plan.photos)],
    [MANIFEST_FILES.measurements, json(plan.measurements)],
    [MANIFEST_FILES.corrections, json(plan.corrections)],
    ...(plan.interiorPlan ? [[PLAN_PATH, json(plan.interiorPlan)] as [string, Uint8Array]] : []),
  ];
}

function assignParts(plan: ExportPlan, maxPartBytes: number): void {
  const root = plan.session.name;
  // Worst-case metadata size: every part number written with four digits.
  for (const item of plan.items) item.part = 9999;
  const fixed =
    metadataEntries(plan, 9999, 9999).reduce(
      (sum, [name, bytes]) => sum + bytes.length + entryOverhead(root, name),
      0,
    ) + EOCD_BYTES;

  const sizes: number[] = [];
  const counts: number[] = [];
  let part = 1;
  let used = fixed;
  let inPart = 0;
  for (const item of plan.items) {
    const need = item.bytes + entryOverhead(root, item.path);
    if (maxPartBytes > 0 && inPart > 0 && used + need > maxPartBytes) {
      sizes.push(used);
      counts.push(inPart);
      part++;
      used = fixed;
      inPart = 0;
    }
    item.part = part;
    used += need;
    inPart++;
  }
  sizes.push(used);
  counts.push(inPart);

  const total = sizes.length;
  plan.parts = sizes.map((estimatedBytes, i) => ({
    index: i + 1,
    total,
    fileName: partFileName(root, i + 1, total),
    estimatedBytes,
    imageCount: counts[i]!,
  }));
  plan.estimatedBytes = sizes.reduce((a, b) => a + b, 0);
  for (const p of plan.parts) {
    if (p.estimatedBytes > MAX_ZIP_BYTES || p.imageCount > MAX_ZIP_ENTRIES) {
      throw new DataError(
        'too_large',
        `Part ${p.index} would exceed what a ZIP file can hold. Choose a part size in the export settings.`,
      );
    }
    if (maxPartBytes > 0 && p.estimatedBytes > maxPartBytes) {
      plan.warnings.push({ code: 'part_exceeds_limit', subject: p.fileName });
    }
  }
}

export async function planExport(opts: ExportOptions): Promise<ExportPlan> {
  const scope = opts.corrections ?? 'open';
  const data = await collect(opts.sessionId, scope);
  const areaById = new Map(data.areas.map((a) => [a.id, a]));
  const plan: ExportPlan = {
    session: data.session,
    exportedAt: (opts.now ?? new Date()).toISOString(),
    mode: opts.mode,
    areas: data.areas,
    photos: [],
    measurements: data.measurements,
    corrections: [],
    interiorPlan: await getPlan(),
    items: [],
    parts: [],
    estimatedBytes: 0,
    warnings: [],
  };

  const resize = opts.mode === 'resized' ? opts.resize : undefined;
  if (opts.mode === 'resized' && !resize) {
    throw new DataError('invalid_state', 'Resized export needs an image resizer.');
  }
  await clearExportCache();
  const totalImages = data.photos.length + data.correctionPhotos.length;
  let done = 0;

  /** Resizes into the cache; returns `null` when the image cannot be decoded. */
  const resizeToCache = async (
    key: string,
    source: Blob,
  ): Promise<{ bytes: number; sha256: string; width: number; height: number } | null> => {
    if (!resize) return null;
    const resized = await resize(source);
    if (!resized) {
      plan.warnings.push({ code: 'resize_failed', subject: key });
      return null;
    }
    const bytes = await blobBytes(resized.blob);
    await putExportCache(key, bytesToBlob(bytes, 'image/jpeg'));
    return { bytes: bytes.byteLength, sha256: await sha256Hex(bytes), width: resized.width, height: resized.height };
  };

  for (const p of data.photos) {
    const area = areaById.get(p.areaId);
    if (!area) throw new DataError('not_found', `Photo ${p.id} refers to the missing area "${p.areaId}".`);
    let exported: StoredPhoto = p;
    let cached = false;
    if (resize) {
      const blob = await getPhotoBlob(p.id);
      if (!blob) throw new DataError('not_found', `The image data of photo ${p.id} is missing.`);
      const r = await resizeToCache(p.id, blob);
      if (r) {
        exported = { ...p, mime: 'image/jpeg', ...r };
        cached = true;
      }
    }
    const path = photoArchivePath(area, p.id, exported.mime);
    plan.photos.push(toPhotoMeta(exported, path));
    plan.items.push({ id: p.id, kind: 'photo', path, bytes: exported.bytes, sha256: exported.sha256, part: 1, cached });
    opts.onProgress?.(++done, totalImages);
  }

  const pathsByCorrection = new Map<string, string[]>();
  for (const cp of data.correctionPhotos) {
    let entry = { mime: cp.mime, bytes: cp.bytes, sha256: cp.sha256 };
    let cached = false;
    if (resize) {
      const r = await resizeToCache(cp.key, cp.blob);
      if (r) {
        entry = { mime: 'image/jpeg', bytes: r.bytes, sha256: r.sha256 };
        cached = true;
      }
    }
    const path = correctionPhotoPath({ key: cp.key, mime: entry.mime });
    plan.items.push({ id: cp.key, kind: 'correction', path, bytes: entry.bytes, sha256: entry.sha256, part: 1, cached });
    const list = pathsByCorrection.get(cp.correctionId) ?? [];
    list.push(path);
    pathsByCorrection.set(cp.correctionId, list);
    opts.onProgress?.(++done, totalImages);
  }
  plan.corrections = data.corrections.map((c) => ({
    id: c.id,
    areaId: c.areaId,
    objectLabel: c.objectLabel,
    text: c.text,
    status: c.status,
    measurementIds: c.measurementIds,
    photoPaths: pathsByCorrection.get(c.id) ?? [],
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
    resolution: c.resolution,
  }));

  const importedResized =
    data.photos.some((p) => p.sourceImageExport === 'resized') ||
    data.correctionPhotos.some((p) => p.sourceImageExport === 'resized');
  if (opts.mode === 'original' && importedResized) {
    // These bytes were already re-encoded by an earlier resized archive; never call them original.
    plan.declaredImageExport = {
      mode: 'resized',
      maxLongEdgePx: RESIZE_LONG_EDGE_PX,
      jpegQuality: RESIZE_JPEG_QUALITY,
    };
  }

  assignParts(plan, Math.max(0, opts.maxPartBytes));
  return plan;
}

export interface BuiltPart {
  fileName: string;
  blob: Blob;
}

async function itemBytes(item: ExportItem): Promise<Uint8Array> {
  let blob: Blob | undefined;
  if (item.cached) blob = await getExportCache(item.id);
  else if (item.kind === 'photo') blob = await getPhotoBlob(item.id);
  else blob = (await (await getDb()).get('correctionPhotos', item.id))?.blob;
  if (!blob) throw new DataError('not_found', `The image data of ${item.id} is missing.`);
  const bytes = await blobBytes(blob);
  // The manifest promises these bytes; refuse to write anything else.
  if (bytes.byteLength !== item.bytes || (await sha256Hex(bytes)) !== item.sha256) {
    throw new DataError('corrupt', `The stored image ${item.id} does not match its recorded checksum.`);
  }
  return bytes;
}

/** Streams one part into a Blob. Image entries are stored (method 0), text is deflated. */
export async function buildPart(
  plan: ExportPlan,
  partIndex: number,
  onProgress?: (done: number, total: number) => void,
): Promise<BuiltPart> {
  const info = plan.parts[partIndex - 1];
  if (!info) throw new DataError('not_found', `Part ${partIndex} is not in the export plan.`);
  const root = plan.session.name;

  const finished: Blob[] = [];
  let pending: Uint8Array[] = [];
  const zipState: { failure: Error | null } = { failure: null };
  const zip = new Zip((err, chunk) => {
    if (err) zipState.failure = err;
    else pending.push(chunk);
  });
  /** Hands collected chunks to the browser so their buffers can be released. */
  const flush = (): void => {
    if (pending.length === 0) return;
    finished.push(new Blob(pending as BlobPart[]));
    pending = [];
  };

  for (const [name, bytes] of metadataEntries(plan, info.index, info.total)) {
    const entry = new ZipDeflate(`${root}/${name}`, { level: 6 });
    zip.add(entry);
    entry.push(bytes, true);
  }
  flush();

  const items = plan.items.filter((i) => i.part === info.index);
  let done = 0;
  for (const item of items) {
    const bytes = await itemBytes(item);
    const entry = new ZipPassThrough(`${root}/${item.path}`);
    zip.add(entry);
    entry.push(bytes, true);
    flush();
    onProgress?.(++done, items.length);
    if (zipState.failure) break;
  }
  zip.end();
  flush();
  if (zipState.failure) throw zipState.failure;
  return { fileName: info.fileName, blob: new Blob(finished, { type: 'application/zip' }) };
}
