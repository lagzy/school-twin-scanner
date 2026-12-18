/**
 * Validation of everything that crosses the app boundary: names typed by the user and
 * JSON read from an archive. Parsers return a clean record containing only contract fields.
 */
import {
  AREA_DOMAINS,
  AREA_KINDS,
  AREA_STATUSES,
  CAPTURE_MODES,
  CORRECTION_STATUSES,
  FORMAT_MAJOR,
  HEADING_AXES,
  HEADING_REFERENCES,
  MEASUREMENT_ORIGINS,
  PROGRESS_FORMAT,
  QUANTITIES,
  SCAN_FORMAT,
  SENSOR_STATUSES,
  SENSOR_TIMINGS,
  UNITS,
  type Area,
  type Correction,
  type Gps,
  type Heading,
  type Manifest,
  type MapRect,
  type Measurement,
  type PhotoIndexEntry,
  type PhotoMeta,
  type ProgressArea,
  type ProgressPack,
  type Session,
  type Tilt,
  type ValueSource,
} from './types';

export const SESSION_NAME_RE = /^[A-Za-z0-9_-]{1,80}$/;
export const AREA_ID_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const RECORD_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const SHA256_RE = /^[0-9a-f]{64}$/;

export type ArchiveErrorCode =
  | 'not_zip'
  | 'unsupported_zip'
  | 'unsafe_path'
  | 'root_folder'
  | 'not_scan_archive'
  | 'not_progress_pack'
  | 'unsupported_version'
  | 'missing_file'
  | 'invalid_json'
  | 'invalid_record'
  | 'count_mismatch'
  | 'photo_missing'
  | 'size_mismatch'
  | 'hash_mismatch'
  | 'unknown_area'
  | 'session_conflict';

/** Error with a stable code, so the UI can translate it and tests can assert on it. */
export class ArchiveError extends Error {
  readonly code: ArchiveErrorCode;
  readonly detail: string;
  constructor(code: ArchiveErrorCode, message: string, detail = '') {
    super(message);
    this.name = 'ArchiveError';
    this.code = code;
    this.detail = detail;
  }
}

export function isValidSessionName(name: string): boolean {
  return SESSION_NAME_RE.test(name);
}

export function isValidAreaId(id: string): boolean {
  return AREA_ID_RE.test(id);
}

/** Ids of areas, photos, measurements, corrections, sessions and correction photos. */
export function isValidRecordId(id: string): boolean {
  return RECORD_ID_RE.test(id);
}

/** Contract §2: `/` separators, relative, no `..`, no drive letter, no leading `/`. */
export function isSafeEntryPath(path: string): boolean {
  if (path.length === 0 || path.includes('\\') || path.includes('\0')) return false;
  if (path.startsWith('/') || /^[A-Za-z]:/.test(path)) return false;
  const segments = path.split('/');
  // A trailing slash marks a directory entry and yields one empty last segment.
  if (segments[segments.length - 1] === '') segments.pop();
  return segments.length > 0 && segments.every((s) => s !== '' && s !== '..' && s !== '.');
}

export function majorOf(version: unknown): number | null {
  if (typeof version !== 'string') return null;
  const m = /^(\d+)\.\d+\.\d+/.exec(version);
  return m ? Number(m[1]) : null;
}

/* ---------- small typed readers ---------- */

type Rec = Record<string, unknown>;

function fail(where: string, what: string): never {
  throw new ArchiveError('invalid_record', `Invalid record in ${where}: ${what}`, where);
}

function asRec(v: unknown, where: string): Rec {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) fail(where, 'expected an object');
  return v as Rec;
}

function str(o: Rec, key: string, where: string): string {
  const v = o[key];
  if (typeof v !== 'string') fail(where, `"${key}" must be a string`);
  return v;
}

function strOr(o: Rec, key: string, fallback: string): string {
  const v = o[key];
  return typeof v === 'string' ? v : fallback;
}

function strOrNull(o: Rec, key: string, where: string): string | null {
  const v = o[key];
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string') fail(where, `"${key}" must be a string or null`);
  return v;
}

function num(o: Rec, key: string, where: string): number {
  const v = o[key];
  if (typeof v !== 'number' || !Number.isFinite(v)) fail(where, `"${key}" must be a number`);
  return v;
}

function numOrNull(o: Rec, key: string, where: string): number | null {
  const v = o[key];
  if (v === null || v === undefined) return null;
  if (typeof v !== 'number' || !Number.isFinite(v)) fail(where, `"${key}" must be a number or null`);
  return v;
}

function oneOf<T extends string>(o: Rec, key: string, allowed: readonly T[], where: string): T {
  const v = o[key];
  if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) {
    fail(where, `"${key}" must be one of ${allowed.join(', ')}`);
  }
  return v as T;
}

function strArray(o: Rec, key: string, where: string): string[] {
  const v = o[key];
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) {
    fail(where, `"${key}" must be an array of strings`);
  }
  return v as string[];
}

function arr(v: unknown, where: string): unknown[] {
  if (!Array.isArray(v)) fail(where, 'expected an array');
  return v;
}

const SOURCES: readonly ValueSource[] = ['device', 'manual'];

function parseMapRect(v: unknown, where: string): MapRect | null {
  if (v === null || v === undefined) return null;
  const o = asRec(v, where);
  const rect: MapRect = {
    layer: str(o, 'layer', where),
    x: num(o, 'x', where),
    y: num(o, 'y', where),
    w: num(o, 'w', where),
    h: num(o, 'h', where),
  };
  if (o.rot !== undefined && o.rot !== null) rect.rot = num(o, 'rot', where);
  if (o.labelAt !== undefined && o.labelAt !== null) {
    if (!Array.isArray(o.labelAt) || o.labelAt.length !== 2 || !o.labelAt.every((n) => typeof n === 'number' && Number.isFinite(n))) {
      fail(where, 'map.labelAt must be [x, y]');
    }
    rect.labelAt = [o.labelAt[0] as number, o.labelAt[1] as number];
  }
  if (o.points !== undefined && o.points !== null) {
    if (!Array.isArray(o.points) || o.points.length === 0) fail(where, 'map.points must be a non-empty list of rings');
    rect.points = o.points.map((ring, i) => {
      const at = `${where} map.points[${i}]`;
      if (!Array.isArray(ring) || ring.length < 3) fail(at, 'a ring needs at least 3 points');
      return ring.map((p, j) => {
        if (!Array.isArray(p) || p.length !== 2 || !p.every((n) => typeof n === 'number' && Number.isFinite(n))) {
          fail(at, `point ${j} must be [x, y]`);
        }
        return [p[0] as number, p[1] as number] as [number, number];
      });
    });
  }
  return rect;
}

export function parseArea(v: unknown, where = 'areas.json'): Area {
  const o = asRec(v, where);
  const id = str(o, 'id', where);
  if (!isValidAreaId(id) || !isValidRecordId(id)) fail(where, `area id "${id}" is not a valid id`);
  return {
    id,
    name: str(o, 'name', where),
    domain: oneOf(o, 'domain', AREA_DOMAINS, where),
    kind: oneOf(o, 'kind', AREA_KINDS, where),
    parentId: strOrNull(o, 'parentId', where),
    status: oneOf(o, 'status', AREA_STATUSES, where),
    custom: o.custom === true,
    notes: strOr(o, 'notes', ''),
    map: parseMapRect(o.map, where),
  };
}

function parseGps(v: unknown, where: string): Gps | null {
  if (v === null || v === undefined) return null;
  const o = asRec(v, where);
  return {
    lat: num(o, 'lat', where),
    lon: num(o, 'lon', where),
    altitudeM: numOrNull(o, 'altitudeM', where),
    accuracyM: numOrNull(o, 'accuracyM', where),
    altitudeAccuracyM: numOrNull(o, 'altitudeAccuracyM', where),
    source: oneOf(o, 'source', SOURCES, where),
  };
}

function parseHeading(v: unknown, where: string): Heading | null {
  if (v === null || v === undefined) return null;
  const o = asRec(v, where);
  const heading: Heading = {
    degrees: num(o, 'degrees', where),
    accuracyDeg: numOrNull(o, 'accuracyDeg', where),
    reference: oneOf(o, 'reference', HEADING_REFERENCES, where),
    source: oneOf(o, 'source', SOURCES, where),
  };
  if (o.axis !== undefined) heading.axis = oneOf(o, 'axis', HEADING_AXES, where);
  return heading;
}

function parseTilt(v: unknown, where: string): Tilt | null {
  if (v === null || v === undefined) return null;
  const o = asRec(v, where);
  const tilt: Tilt = {
    alpha: numOrNull(o, 'alpha', where),
    beta: numOrNull(o, 'beta', where),
    gamma: numOrNull(o, 'gamma', where),
    source: oneOf(o, 'source', SOURCES, where),
  };
  if (o.screenAngle !== undefined) tilt.screenAngle = numOrNull(o, 'screenAngle', where);
  return tilt;
}

export function parsePhoto(v: unknown, where = 'photos.json'): PhotoMeta {
  const o = asRec(v, where);
  const capture = asRec(o.capture, where);
  const status = asRec(o.sensorStatus, where);
  const path = str(o, 'path', where);
  if (!isSafeEntryPath(path)) fail(where, `unsafe photo path "${path}"`);
  const sha256 = str(o, 'sha256', where);
  if (!SHA256_RE.test(sha256)) fail(where, '"sha256" must be 64 lower-case hex digits');
  const id = str(o, 'id', where);
  if (!isValidRecordId(id)) fail(where, `photo id "${id}" is not a valid id`);
  const sessionId = str(o, 'sessionId', where);
  if (!isValidRecordId(sessionId)) fail(where, `session id "${sessionId}" is not a valid id`);
  return {
    id,
    sessionId,
    areaId: str(o, 'areaId', where),
    path,
    mime: str(o, 'mime', where),
    bytes: num(o, 'bytes', where),
    sha256,
    width: numOrNull(o, 'width', where),
    height: numOrNull(o, 'height', where),
    capturedAt: str(o, 'capturedAt', where),
    capture: {
      mode: oneOf(capture, 'mode', CAPTURE_MODES, where),
      sensorTiming: oneOf(capture, 'sensorTiming', SENSOR_TIMINGS, where),
    },
    gps: parseGps(o.gps, where),
    heading: parseHeading(o.heading, where),
    tilt: parseTilt(o.tilt, where),
    sensorStatus: {
      gps: oneOf(status, 'gps', SENSOR_STATUSES, where),
      orientation: oneOf(status, 'orientation', SENSOR_STATUSES, where),
    },
    notes: strOr(o, 'notes', ''),
    tags: o.tags === undefined ? [] : strArray(o, 'tags', where),
  };
}

export function parseMeasurement(v: unknown, where = 'measurements.json'): Measurement {
  const o = asRec(v, where);
  const id = str(o, 'id', where);
  if (!isValidRecordId(id)) fail(where, `measurement id "${id}" is not a valid id`);
  return {
    id,
    sessionId: strOrNull(o, 'sessionId', where),
    areaId: str(o, 'areaId', where),
    objectLabel: strOr(o, 'objectLabel', ''),
    quantity: oneOf(o, 'quantity', QUANTITIES, where),
    value: num(o, 'value', where),
    unit: oneOf(o, 'unit', UNITS, where),
    notes: strOr(o, 'notes', ''),
    photoId: strOrNull(o, 'photoId', where),
    createdAt: str(o, 'createdAt', where),
    origin: oneOf(o, 'origin', MEASUREMENT_ORIGINS, where),
  };
}

export function parseCorrection(v: unknown, where = 'corrections.json'): Correction {
  const o = asRec(v, where);
  const photoPaths = o.photoPaths === undefined ? [] : strArray(o, 'photoPaths', where);
  for (const p of photoPaths) {
    if (!isSafeEntryPath(p)) fail(where, `unsafe correction photo path "${p}"`);
  }
  const id = str(o, 'id', where);
  if (!isValidRecordId(id)) fail(where, `correction id "${id}" is not a valid id`);
  return {
    id,
    areaId: str(o, 'areaId', where),
    objectLabel: strOr(o, 'objectLabel', ''),
    text: str(o, 'text', where),
    status: oneOf(o, 'status', CORRECTION_STATUSES, where),
    measurementIds: o.measurementIds === undefined ? [] : strArray(o, 'measurementIds', where),
    photoPaths,
    createdAt: str(o, 'createdAt', where),
    updatedAt: str(o, 'updatedAt', where),
    resolution: strOr(o, 'resolution', ''),
  };
}

function parseSession(v: unknown, where: string): Session {
  const o = asRec(v, where);
  const name = str(o, 'name', where);
  if (!isValidSessionName(name)) fail(where, `session name "${name}" is not allowed`);
  const id = str(o, 'id', where);
  if (!isValidRecordId(id)) fail(where, `session id "${id}" is not a valid id`);
  const device = asRec(o.device ?? {}, where);
  return {
    id,
    name,
    dayNumber: num(o, 'dayNumber', where),
    startedAt: str(o, 'startedAt', where),
    endedAt: strOrNull(o, 'endedAt', where),
    notes: strOr(o, 'notes', ''),
    device: { userAgent: strOr(device, 'userAgent', ''), platform: strOr(device, 'platform', '') },
  };
}

function parsePhotoIndexEntry(v: unknown, where: string): PhotoIndexEntry {
  const o = asRec(v, where);
  const path = str(o, 'path', where);
  if (!isSafeEntryPath(path)) fail(where, `unsafe path "${path}" in photoIndex`);
  const sha256 = str(o, 'sha256', where);
  if (!SHA256_RE.test(sha256)) fail(where, 'photoIndex "sha256" must be 64 lower-case hex digits');
  const part = num(o, 'part', where);
  if (!Number.isInteger(part) || part < 1) fail(where, 'photoIndex "part" must be a positive integer');
  const id = str(o, 'id', where);
  if (!isValidRecordId(id)) fail(where, `photoIndex id "${id}" is not a valid id`);
  return { id, path, bytes: num(o, 'bytes', where), sha256, part };
}

/**
 * Contract §2.5 rule 2. A JSON document that is not a scan manifest raises
 * `not_scan_archive`, so a foreign ZIP is reported as such and never half-read.
 */
export function parseManifest(v: unknown): Manifest {
  const where = 'manifest.json';
  if (typeof v !== 'object' || v === null || (v as Rec).format !== SCAN_FORMAT) {
    throw new ArchiveError(
      'not_scan_archive',
      `Not a scan archive: manifest.json does not carry "format": "${SCAN_FORMAT}".`,
    );
  }
  const o = v as Rec;
  const formatVersion = str(o, 'formatVersion', where);
  if (majorOf(formatVersion) !== FORMAT_MAJOR) {
    throw new ArchiveError(
      'unsupported_version',
      `Unsupported scan format version ${formatVersion}; this app reads major version ${FORMAT_MAJOR}.`,
      formatVersion,
    );
  }
  const app = asRec(o.app ?? {}, where);
  const part = asRec(o.part, where);
  const imageExport = asRec(o.imageExport, where);
  const counts = asRec(o.counts, where);
  const files = asRec(o.files, where);
  const index = num(part, 'index', where);
  const total = num(part, 'total', where);
  if (!Number.isInteger(index) || !Number.isInteger(total) || index < 1 || index > total) {
    fail(where, `part ${index} of ${total} is not a valid part number`);
  }
  const fileNames = {
    areas: str(files, 'areas', where),
    photos: str(files, 'photos', where),
    measurements: str(files, 'measurements', where),
    corrections: str(files, 'corrections', where),
  };
  for (const f of Object.values(fileNames)) {
    if (!isSafeEntryPath(f)) fail(where, `unsafe path "${f}" in files`);
  }
  return {
    format: SCAN_FORMAT,
    formatVersion,
    app: { name: strOr(app, 'name', ''), version: strOr(app, 'version', '') },
    exportedAt: str(o, 'exportedAt', where),
    session: parseSession(o.session, where),
    part: { index, total },
    imageExport: {
      mode: oneOf(imageExport, 'mode', ['original', 'resized'] as const, where),
      maxLongEdgePx: numOrNull(imageExport, 'maxLongEdgePx', where),
      jpegQuality: numOrNull(imageExport, 'jpegQuality', where),
    },
    counts: {
      areas: num(counts, 'areas', where),
      photos: num(counts, 'photos', where),
      measurements: num(counts, 'measurements', where),
      corrections: num(counts, 'corrections', where),
    },
    files: fileNames,
    photoIndex: arr(o.photoIndex, where).map((e) => parsePhotoIndexEntry(e, where)),
  };
}

export function parseAreas(v: unknown, where: string): Area[] {
  return arr(v, where).map((a) => parseArea(a, where));
}
export function parsePhotos(v: unknown, where: string): PhotoMeta[] {
  return arr(v, where).map((p) => parsePhoto(p, where));
}
export function parseMeasurements(v: unknown, where: string): Measurement[] {
  return arr(v, where).map((m) => parseMeasurement(m, where));
}
export function parseCorrections(v: unknown, where: string): Correction[] {
  return arr(v, where).map((c) => parseCorrection(c, where));
}

function parseProgressArea(v: unknown): ProgressArea {
  const where = 'progress.json';
  const o = asRec(v, where);
  const id = str(o, 'id', where);
  if (!isValidAreaId(id)) fail(where, `area id "${id}" is not a valid slug`);
  const stage1 = asRec(o.stage1 ?? {}, where);
  const stage2 = asRec(o.stage2 ?? {}, where);
  const modelPath = (s: Rec, key: string): string | null => {
    const p = strOrNull(s, key, where);
    if (p !== null && !isSafeEntryPath(p)) fail(where, `unsafe path "${p}"`);
    return p;
  };
  return {
    id,
    name: str(o, 'name', where),
    domain: oneOf(o, 'domain', AREA_DOMAINS, where),
    kind: oneOf(o, 'kind', AREA_KINDS, where),
    parentId: strOrNull(o, 'parentId', where),
    status: oneOf(o, 'status', AREA_STATUSES, where),
    photoCount: numOrNull(o, 'photoCount', where),
    stage1: { model: modelPath(stage1, 'model'), updatedAt: strOrNull(stage1, 'updatedAt', where) },
    stage2: {
      model: modelPath(stage2, 'model'),
      preview: modelPath(stage2, 'preview'),
      updatedAt: strOrNull(stage2, 'updatedAt', where),
    },
    notes: strOr(o, 'notes', ''),
  };
}

export function parseProgressPack(v: unknown): ProgressPack {
  const where = 'progress.json';
  if (typeof v !== 'object' || v === null || (v as Rec).format !== PROGRESS_FORMAT) {
    throw new ArchiveError(
      'not_progress_pack',
      `Not a progress pack: progress.json does not carry "format": "${PROGRESS_FORMAT}".`,
    );
  }
  const o = v as Rec;
  const formatVersion = str(o, 'formatVersion', where);
  if (majorOf(formatVersion) !== FORMAT_MAJOR) {
    throw new ArchiveError(
      'unsupported_version',
      `Unsupported progress pack version ${formatVersion}; this app reads major version ${FORMAT_MAJOR}.`,
      formatVersion,
    );
  }
  return {
    format: PROGRESS_FORMAT,
    formatVersion,
    generatedAt: str(o, 'generatedAt', where),
    areas: arr(o.areas ?? [], where).map(parseProgressArea),
    corrections: arr(o.corrections ?? [], where).map((c) => {
      const r = asRec(c, where);
      return {
        id: str(r, 'id', where),
        status: oneOf(r, 'status', CORRECTION_STATUSES, where),
        resolution: strOr(r, 'resolution', ''),
        updatedAt: strOrNull(r, 'updatedAt', where),
      };
    }),
    nextRecommended: arr(o.nextRecommended ?? [], where).map((n) => {
      const r = asRec(n, where);
      return { areaId: str(r, 'areaId', where), reason: strOr(r, 'reason', '') };
    }),
  };
}
