/**
 * Re-import of a scan archive (docs/SCAN_FORMAT.md §2.5). The archive is validated in
 * full before a single record is written; records then merge by id, existing ones win.
 */
import {
  emitChange,
  getDb,
  insertImportedCorrectionPhoto,
  insertImportedPhoto,
} from './db';
import { bytesToBlob, fromUtf8, sha256Hex } from './hash';
import { mimeForPath } from './image';
import { getPlan, importPlan, importPlanFile, parsePlan, PLAN_PATH, type PlanImportResult, type SchoolPlan } from './plan';
import { importProgressZip, type ProgressImportResult } from './progressPack';
import { seedAreas } from './seed';
import type {
  Area,
  Correction,
  Manifest,
  MapRect,
  Measurement,
  PhotoIndexEntry,
  PhotoMeta,
  StoredPhoto,
} from './types';
import {
  ArchiveError,
  parseAreas,
  parseCorrections,
  parseManifest,
  parseMeasurements,
  parsePhotos,
} from './validation';
import { openZip, readEntry, singleRootFolder, type ZipEntry, type ZipFile } from './zipReader';

export interface ValidatedScanArchive {
  zip: ZipFile;
  root: string;
  manifest: Manifest;
  areas: Area[];
  photos: PhotoMeta[];
  measurements: Measurement[];
  corrections: Correction[];
  /** Interior plan carried since format 1.3.0. */
  plan: SchoolPlan | null;
  /** Image entries this part carries, already checked for size and SHA-256. */
  carried: Array<{ index: PhotoIndexEntry; entry: ZipEntry }>;
}

const CORRECTION_PHOTO_DIR = 'corrections/photos/';

async function readJson(zip: ZipFile, root: string, path: string): Promise<unknown> {
  const entry = zip.byName.get(`${root}/${path}`);
  if (!entry) {
    throw new ArchiveError('missing_file', `The archive is missing "${path}".`, path);
  }
  try {
    return JSON.parse(fromUtf8(await readEntry(zip, entry)));
  } catch (e) {
    if (e instanceof ArchiveError) throw e;
    throw new ArchiveError('invalid_json', `"${path}" is not valid JSON.`, path);
  }
}

function notScanArchive(reason: string): ArchiveError {
  return new ArchiveError(
    'not_scan_archive',
    `This ZIP is not a School Twin scan archive: ${reason}. Nothing was imported.`,
    reason,
  );
}

export async function validateScanZip(zip: ZipFile): Promise<ValidatedScanArchive> {
  // Rule 1: one root folder (unsafe paths were already refused while reading the directory).
  const root = singleRootFolder(zip);
  if (root === null) throw notScanArchive('it has no single root folder');
  if (!zip.byName.has(`${root}/manifest.json`)) throw notScanArchive('it has no manifest.json');

  // Rule 2: manifest with the right format and major version.
  const manifest = parseManifest(await readJson(zip, root, 'manifest.json'));
  if (manifest.session.name !== root) {
    throw new ArchiveError(
      'root_folder',
      `The root folder "${root}" does not match the session name "${manifest.session.name}".`,
      root,
    );
  }

  // Rule 3: every metadata file exists, parses, and has as many records as `counts` says.
  const areas = parseAreas(await readJson(zip, root, manifest.files.areas), manifest.files.areas);
  const photos = parsePhotos(await readJson(zip, root, manifest.files.photos), manifest.files.photos);
  const measurements = parseMeasurements(
    await readJson(zip, root, manifest.files.measurements),
    manifest.files.measurements,
  );
  const corrections = parseCorrections(
    await readJson(zip, root, manifest.files.corrections),
    manifest.files.corrections,
  );
  const counted: Array<[keyof Manifest['counts'], number]> = [
    ['areas', areas.length],
    ['photos', photos.length],
    ['measurements', measurements.length],
    ['corrections', corrections.length],
  ];
  for (const [name, actual] of counted) {
    if (manifest.counts[name] !== actual) {
      throw new ArchiveError(
        'count_mismatch',
        `The manifest announces ${manifest.counts[name]} ${name}, the archive holds ${actual}.`,
        name,
      );
    }
  }

  // Rule 5: photos and measurements only refer to areas of this archive.
  const areaIds = new Set(areas.map((a) => a.id));
  for (const p of photos) {
    if (!areaIds.has(p.areaId)) {
      throw new ArchiveError('unknown_area', `Photo ${p.id} refers to the unknown area "${p.areaId}".`, p.areaId);
    }
  }
  for (const m of measurements) {
    if (!areaIds.has(m.areaId)) {
      throw new ArchiveError('unknown_area', `Measurement ${m.id} refers to the unknown area "${m.areaId}".`, m.areaId);
    }
  }
  const indexById = new Map(manifest.photoIndex.map((e) => [e.id, e]));
  for (const p of photos) {
    const entry = indexById.get(p.id);
    if (!entry) {
      throw new ArchiveError('invalid_record', `Photo ${p.id} is missing from the manifest photoIndex.`, p.id);
    }
    if (p.sessionId !== manifest.session.id) {
      throw new ArchiveError(
        'invalid_record',
        `Photo ${p.id} belongs to session "${p.sessionId}", not to this archive's session "${manifest.session.id}".`,
        p.id,
      );
    }
    if (p.bytes !== entry.bytes || p.sha256 !== entry.sha256) {
      throw new ArchiveError(
        'invalid_record',
        `Photo ${p.id} in ${manifest.files.photos} does not match its photoIndex entry (bytes or sha256).`,
        p.id,
      );
    }
  }

  // Rule 4: every image of this part is present with the announced size and SHA-256.
  const carried: ValidatedScanArchive['carried'] = [];
  for (const index of manifest.photoIndex) {
    if (index.part !== manifest.part.index) continue;
    const entry = zip.byName.get(`${root}/${index.path}`);
    if (!entry) {
      throw new ArchiveError('photo_missing', `The archive is missing the image "${index.path}".`, index.path);
    }
    if (entry.size !== index.bytes) {
      throw new ArchiveError(
        'size_mismatch',
        `"${index.path}" has ${entry.size} bytes, the manifest announces ${index.bytes}.`,
        index.path,
      );
    }
    const digest = await sha256Hex(await readEntry(zip, entry));
    if (digest !== index.sha256) {
      throw new ArchiveError('hash_mismatch', `The SHA-256 of "${index.path}" does not match the manifest.`, index.path);
    }
    carried.push({ index, entry });
  }

  const plan = zip.byName.has(`${root}/${PLAN_PATH}`) ? parsePlan(await readJson(zip, root, PLAN_PATH)) : null;
  return { zip, root, manifest, areas, photos, measurements, corrections, plan, carried };
}

export async function validateScanArchive(file: Blob): Promise<ValidatedScanArchive> {
  return validateScanZip(await openZip(file));
}

export interface ImportOptions {
  /** Browser-side thumbnail maker; omitted in tests. */
  makeThumb?: (blob: Blob) => Promise<Blob | null>;
  onProgress?: (done: number, total: number) => void;
}

export interface ScanImportResult {
  kind: 'scan';
  sessionName: string;
  part: { index: number; total: number };
  sessionAdded: boolean;
  added: { areas: number; photos: number; measurements: number; corrections: number; correctionPhotos: number };
  duplicates: { photos: number; measurements: number; corrections: number; correctionPhotos: number };
  /** Built-in areas still untouched on this device that took the archive's state. */
  areasAdopted: number;
  /** Photos of the session that are neither in this part nor stored yet. */
  photosInOtherParts: number;
}

function humanize(id: string): string {
  return id
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

const SEEDED = new Map(seedAreas().map((a) => [a.id, a]));

function sameMapRect(a: MapRect | null, b: MapRect | null): boolean {
  if (a === null || b === null) return a === b;
  return a.layer === b.layer && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
}

function sameArea(a: Area, b: Area): boolean {
  return (
    a.name === b.name &&
    a.domain === b.domain &&
    a.kind === b.kind &&
    a.parentId === b.parentId &&
    a.status === b.status &&
    a.custom === b.custom &&
    a.notes === b.notes &&
    sameMapRect(a.map, b.map)
  );
}

export async function importScanZip(zip: ZipFile, opts: ImportOptions = {}): Promise<ScanImportResult> {
  const archive = await validateScanZip(zip);
  const { manifest } = archive;
  const db = await getDb();
  const result: ScanImportResult = {
    kind: 'scan',
    sessionName: manifest.session.name,
    part: { ...manifest.part },
    sessionAdded: false,
    added: { areas: 0, photos: 0, measurements: 0, corrections: 0, correctionPhotos: 0 },
    duplicates: { photos: 0, measurements: 0, corrections: 0, correctionPhotos: 0 },
    areasAdopted: 0,
    photosInOtherParts: 0,
  };

  {
    const tx = db.transaction(['sessions', 'areas', 'mapLayers', 'measurements', 'corrections'], 'readwrite');
    const sessions = tx.objectStore('sessions');
    const existing = await sessions.get(manifest.session.id);
    if (!existing) {
      const clash = (await sessions.getAll()).some((s) => s.name === manifest.session.name);
      if (clash) {
        tx.abort();
        await tx.done.catch(() => undefined);
        throw new ArchiveError(
          'session_conflict',
          `A different session named "${manifest.session.name}" already exists on this device. Rename it, then import again.`,
          manifest.session.name,
        );
      }
      await sessions.add(manifest.session);
      result.sessionAdded = true;
    }

    const areaStore = tx.objectStore('areas');
    const layerStore = tx.objectStore('mapLayers');
    const layers = await layerStore.getAll();
    const layerIds = new Set(layers.map((l) => l.id));
    let nextOrder = layers.reduce((max, l) => Math.max(max, l.order), -1) + 1;
    for (const area of archive.areas) {
      const local = await areaStore.get(area.id);
      if (local) {
        // Local changes win; a built-in area never touched here takes over what the archive knows.
        const seed = SEEDED.get(area.id);
        if (!seed || !sameArea(local, seed) || sameArea(local, area)) continue;
        await areaStore.put(area);
        result.areasAdopted++;
      } else {
        await areaStore.add(area);
        result.added.areas++;
      }
      if (area.map && !layerIds.has(area.map.layer)) {
        layerIds.add(area.map.layer);
        await layerStore.add({
          id: area.map.layer,
          name: humanize(area.map.layer),
          order: nextOrder++,
          custom: true,
          background: null,
        });
      }
    }

    const measurementStore = tx.objectStore('measurements');
    for (const m of archive.measurements) {
      if (await measurementStore.getKey(m.id)) result.duplicates.measurements++;
      else {
        await measurementStore.add(m);
        result.added.measurements++;
      }
    }

    const correctionStore = tx.objectStore('corrections');
    for (const c of archive.corrections) {
      if (await correctionStore.getKey(c.id)) result.duplicates.corrections++;
      else {
        await correctionStore.add(c);
        result.added.corrections++;
      }
    }
    await tx.done;
  }

  const metaById = new Map(archive.photos.map((p) => [p.id, p]));
  let done = 0;
  for (const { index, entry } of archive.carried) {
    const bytes = await readEntry(zip, entry);
    const meta = metaById.get(index.id);
    if (meta) {
      const { path: _path, ...stored } = meta;
      const blob = bytesToBlob(bytes, meta.mime);
      const exists = (await db.getKey('photos', meta.id)) !== undefined;
      const thumb = !exists && opts.makeThumb ? await opts.makeThumb(blob) : null;
      const record: StoredPhoto = {
        ...stored,
        ...(manifest.imageExport.mode === 'resized' ? { sourceImageExport: 'resized' as const } : {}),
      };
      const inserted = !exists && (await insertImportedPhoto(record, blob, thumb));
      if (inserted) result.added.photos++;
      else result.duplicates.photos++;
    } else if (index.path.startsWith(CORRECTION_PHOTO_DIR)) {
      const split = index.id.lastIndexOf('_');
      const n = Number(index.id.slice(split + 1));
      if (split <= 0 || !Number.isInteger(n) || n < 1) {
        throw new ArchiveError('invalid_record', `Correction photo id "${index.id}" is malformed.`, index.id);
      }
      const mime = mimeForPath(index.path);
      const inserted = await insertImportedCorrectionPhoto({
        key: index.id,
        correctionId: index.id.slice(0, split),
        n,
        mime,
        bytes: index.bytes,
        sha256: index.sha256,
        blob: bytesToBlob(bytes, mime),
        ...(manifest.imageExport.mode === 'resized' ? { sourceImageExport: 'resized' as const } : {}),
      });
      if (inserted) result.added.correctionPhotos++;
      else result.duplicates.correctionPhotos++;
    }
    opts.onProgress?.(++done, archive.carried.length);
  }

  for (const p of archive.photos) {
    if ((await db.getKey('photos', p.id)) === undefined) result.photosInOtherParts++;
  }
  if (archive.plan) {
    const local = await getPlan();
    if (!local || local.updatedAt < archive.plan.updatedAt) await importPlan(archive.plan);
  }
  emitChange();
  return result;
}

export async function importScanArchive(file: Blob, opts: ImportOptions = {}): Promise<ScanImportResult> {
  return importScanZip(await openZip(file), opts);
}

export type ImportResult = ScanImportResult | ProgressImportResult | PlanImportResult;

/** Imports either kind of archive or an interior plan (JSON); anything else is refused with a clear error. */
export async function importArchive(file: Blob, opts: ImportOptions = {}): Promise<ImportResult> {
  if (fromUtf8(new Uint8Array(await file.slice(0, 64).arrayBuffer())).trimStart().startsWith('{')) return importPlanFile(file);
  const zip = await openZip(file);
  if (zip.byName.has('progress.json')) return importProgressZip(zip);
  return importScanZip(zip, opts);
}
