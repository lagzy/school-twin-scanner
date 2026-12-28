/**
 * IndexedDB access. Everything the app knows lives here, on the device.
 * Blobs (photos, thumbnails, models) sit in their own stores so that lists never load them.
 */
import { deleteDB, openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { sha256Hex, bytesToBlob } from './hash';
import { sessionNameForDay, newId, newUuid, uniqueSlug } from './ids';
import { extForMime, readImageSize, sniffMime, type ImageSize } from './image';
import { NOT_REQUESTED_SAMPLE } from './sensors';
import { renewedShape, seedAreas, seedLayers } from './seed';
import {
  DEFAULT_SETTINGS,
  ROOT_AREA_IDS,
  SENSOR_TIMING_BY_MODE,
  type Area,
  type AreaDomain,
  type AreaKind,
  type AreaProgress,
  type CaptureMode,
  type Correction,
  type CorrectionPhoto,
  type MapLayer,
  type Measurement,
  type ModelSlot,
  type SensorSample,
  type Session,
  type SessionDevice,
  type Settings,
  type StoredModel,
  type StoredPhoto,
  type StoredRecommendations,
} from './types';
import { isValidSessionName } from './validation';

const DB_NAME = 'school-twin-scanner';
/** 2 and 3 = corrected building outlines on the site map. */
const DB_VERSION = 3;

interface TwinSchema extends DBSchema {
  areas: { key: string; value: Area };
  sessions: { key: string; value: Session };
  photos: { key: string; value: StoredPhoto; indexes: { sessionId: string; areaId: string } };
  photoBlobs: { key: string; value: Blob };
  thumbs: { key: string; value: Blob };
  measurements: { key: string; value: Measurement; indexes: { areaId: string } };
  corrections: { key: string; value: Correction };
  correctionPhotos: { key: string; value: CorrectionPhoto; indexes: { correctionId: string } };
  models: { key: string; value: StoredModel; indexes: { areaId: string } };
  areaProgress: { key: string; value: AreaProgress };
  mapLayers: { key: string; value: MapLayer };
  exportCache: { key: string; value: Blob };
  kv: { key: string; value: unknown };
}

export type TwinDb = IDBPDatabase<TwinSchema>;

let dbPromise: Promise<TwinDb> | null = null;

export function getDb(): Promise<TwinDb> {
  if (!dbPromise) {
    let opening: Promise<TwinDb>;
    try {
      opening = openDB<TwinSchema>(DB_NAME, DB_VERSION, {
      async upgrade(db, oldVersion, _newVersion, tx) {
        if (oldVersion > 0) {
          const areas = tx.objectStore('areas');
          for (const area of await areas.getAll()) {
            const map = renewedShape(area);
            if (map) await areas.put({ ...area, map });
          }
          return;
        }
        db.createObjectStore('areas', { keyPath: 'id' });
        db.createObjectStore('sessions', { keyPath: 'id' });
        const photos = db.createObjectStore('photos', { keyPath: 'id' });
        photos.createIndex('sessionId', 'sessionId');
        photos.createIndex('areaId', 'areaId');
        db.createObjectStore('photoBlobs');
        db.createObjectStore('thumbs');
        const measurements = db.createObjectStore('measurements', { keyPath: 'id' });
        measurements.createIndex('areaId', 'areaId');
        db.createObjectStore('corrections', { keyPath: 'id' });
        const cPhotos = db.createObjectStore('correctionPhotos', { keyPath: 'key' });
        cPhotos.createIndex('correctionId', 'correctionId');
        const models = db.createObjectStore('models', { keyPath: 'key' });
        models.createIndex('areaId', 'areaId');
        db.createObjectStore('areaProgress', { keyPath: 'areaId' });
        db.createObjectStore('mapLayers', { keyPath: 'id' });
        db.createObjectStore('exportCache');
        db.createObjectStore('kv');
        for (const a of seedAreas()) void tx.objectStore('areas').put(a);
        for (const l of seedLayers()) void tx.objectStore('mapLayers').put(l);
      },
        terminated() {
          // iOS drops IndexedDB connections of backgrounded apps; open a new one on the next call.
          if (dbPromise === opening) dbPromise = null;
        },
      });
    } catch (error) {
      return Promise.reject(error);
    }
    dbPromise = opening;
    opening.catch(() => {
      // A failed open must not be cached forever: the error view offers a reload.
      if (dbPromise === opening) dbPromise = null;
    });
  }
  return dbPromise;
}

export async function closeDb(): Promise<void> {
  if (!dbPromise) return;
  const db = await dbPromise;
  db.close();
  dbPromise = null;
}

/* ---------- change notification ---------- */

const listeners = new Set<() => void>();

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function emitChange(): void {
  for (const l of [...listeners]) l();
}

/** Removes every local record and blob, then leaves a freshly seeded database behind. */
export async function deleteAllData(): Promise<void> {
  await closeDb();
  await deleteDB(DB_NAME);
  await getDb();
  emitChange();
}

export class DataError extends Error {
  readonly code:
    | 'area_in_use'
    | 'area_protected'
    | 'not_found'
    | 'session_active'
    | 'name_invalid'
    | 'name_taken'
    | 'layer_protected'
    | 'too_large'
    | 'invalid_state'
    | 'corrupt';
  constructor(code: DataError['code'], message: string) {
    super(message);
    this.name = 'DataError';
    this.code = code;
  }
}

/* ---------- key/value ---------- */

export async function kvGet<T>(key: string): Promise<T | undefined> {
  return (await (await getDb()).get('kv', key)) as T | undefined;
}

export async function kvSet(key: string, value: unknown): Promise<void> {
  await (await getDb()).put('kv', value, key);
  emitChange();
}

export async function getSettings(): Promise<Settings> {
  return { ...DEFAULT_SETTINGS, ...((await kvGet<Partial<Settings>>('settings')) ?? {}) };
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = { ...(await getSettings()), ...patch };
  await kvSet('settings', next);
  return next;
}

export async function getActiveAreaId(): Promise<string | null> {
  return (await kvGet<string>('activeAreaId')) ?? null;
}

export async function setActiveAreaId(id: string | null): Promise<void> {
  await kvSet('activeAreaId', id);
}

export async function getRecommendations(): Promise<StoredRecommendations | null> {
  return (await kvGet<StoredRecommendations>('nextRecommended')) ?? null;
}

/* ---------- areas ---------- */

export async function listAreas(): Promise<Area[]> {
  return (await getDb()).getAll('areas');
}

export async function getArea(id: string): Promise<Area | undefined> {
  return (await getDb()).get('areas', id);
}

export interface NewAreaInput {
  name: string;
  parentId: string;
  kind: AreaKind;
  domain?: AreaDomain;
}

export async function addArea(input: NewAreaInput): Promise<Area> {
  const db = await getDb();
  const tx = db.transaction('areas', 'readwrite');
  const all = await tx.store.getAll();
  const parent = all.find((a) => a.id === input.parentId);
  if (!parent) throw new DataError('not_found', `Parent area "${input.parentId}" does not exist.`);
  const name = input.name.trim();
  if (!name) throw new DataError('name_invalid', 'An area needs a name.');
  const area: Area = {
    id: uniqueSlug(name, new Set(all.map((a) => a.id))),
    name,
    domain: input.domain ?? parent.domain,
    kind: input.kind,
    parentId: parent.id,
    status: 'not_started',
    custom: true,
    notes: '',
    map: null,
  };
  await tx.store.add(area);
  await tx.done;
  emitChange();
  return area;
}

export type AreaPatch = Partial<Pick<Area, 'name' | 'status' | 'notes' | 'map' | 'kind'>>;

export async function updateArea(id: string, patch: AreaPatch): Promise<Area> {
  const db = await getDb();
  const tx = db.transaction('areas', 'readwrite');
  const current = await tx.store.get(id);
  if (!current) throw new DataError('not_found', `Area "${id}" does not exist.`);
  const next: Area = { ...current, ...patch };
  if (patch.name !== undefined) {
    next.name = patch.name.trim();
    if (!next.name) throw new DataError('name_invalid', 'An area needs a name.');
  }
  await tx.store.put(next);
  await tx.done;
  emitChange();
  return next;
}

/** Deletes a user-created area. Refuses while anything still refers to it. */
export async function deleteArea(id: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(
    ['areas', 'photos', 'measurements', 'corrections', 'areaProgress', 'models'],
    'readwrite',
  );
  const areas = tx.objectStore('areas');
  const area = await areas.get(id);
  if (!area) throw new DataError('not_found', `Area "${id}" does not exist.`);
  if (!area.custom || ROOT_AREA_IDS.includes(id)) {
    throw new DataError('area_protected', 'Built-in areas cannot be deleted.');
  }
  const children = (await areas.getAll()).filter((a) => a.parentId === id).length;
  const photos = await tx.objectStore('photos').index('areaId').count(id);
  const measurements = await tx.objectStore('measurements').index('areaId').count(id);
  const corrections = (await tx.objectStore('corrections').getAll()).filter((c) => c.areaId === id).length;
  if (children + photos + measurements + corrections > 0) {
    throw new DataError(
      'area_in_use',
      `Area is still in use: ${children} sub-areas, ${photos} photos, ${measurements} measurements, ${corrections} corrections.`,
    );
  }
  await areas.delete(id);
  await tx.objectStore('areaProgress').delete(id);
  const modelKeys = await tx.objectStore('models').index('areaId').getAllKeys(id);
  for (const key of modelKeys) await tx.objectStore('models').delete(key);
  await tx.done;
  emitChange();
}

/* ---------- sessions ---------- */

export function currentDevice(): SessionDevice {
  if (typeof navigator === 'undefined') return { userAgent: '', platform: '' };
  return { userAgent: navigator.userAgent ?? '', platform: navigator.platform ?? '' };
}

export async function listSessions(): Promise<Session[]> {
  const all = await (await getDb()).getAll('sessions');
  return all.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

export async function getSession(id: string): Promise<Session | undefined> {
  return (await getDb()).get('sessions', id);
}

export async function getActiveSession(): Promise<Session | null> {
  return (await listSessions()).find((s) => s.endedAt === null) ?? null;
}

export async function nextSessionDefaults(): Promise<{ dayNumber: number; name: string }> {
  const all = await listSessions();
  const names = new Set(all.map((s) => s.name));
  let dayNumber = all.reduce((max, s) => Math.max(max, s.dayNumber), 0) + 1;
  while (names.has(sessionNameForDay(dayNumber))) dayNumber++;
  return { dayNumber, name: sessionNameForDay(dayNumber) };
}

async function assertSessionNameFree(name: string, exceptId: string | null): Promise<void> {
  if (!isValidSessionName(name)) {
    throw new DataError(
      'name_invalid',
      'Session names may use letters, digits, "_" and "-" only (1 to 80 characters).',
    );
  }
  const clash = (await listSessions()).some((s) => s.name === name && s.id !== exceptId);
  if (clash) throw new DataError('name_taken', `A session named "${name}" already exists.`);
}

export async function startSession(name?: string, now: Date = new Date()): Promise<Session> {
  if (await getActiveSession()) {
    throw new DataError('session_active', 'End the running session before starting a new one.');
  }
  const defaults = await nextSessionDefaults();
  const finalName = name?.trim() || defaults.name;
  await assertSessionNameFree(finalName, null);
  const session: Session = {
    id: newUuid(),
    name: finalName,
    dayNumber: defaults.dayNumber,
    startedAt: now.toISOString(),
    endedAt: null,
    notes: '',
    device: currentDevice(),
  };
  await (await getDb()).add('sessions', session);
  emitChange();
  return session;
}

export async function updateSession(
  id: string,
  patch: Partial<Pick<Session, 'name' | 'notes'>>,
): Promise<Session> {
  const current = await getSession(id);
  if (!current) throw new DataError('not_found', 'Session does not exist.');
  if (patch.name !== undefined) await assertSessionNameFree(patch.name, id);
  const next = { ...current, ...patch };
  await (await getDb()).put('sessions', next);
  emitChange();
  return next;
}

export async function endSession(id: string, now: Date = new Date()): Promise<Session> {
  const db = await getDb();
  const tx = db.transaction(['sessions', 'kv'], 'readwrite');
  const current = await tx.objectStore('sessions').get(id);
  if (!current) throw new DataError('not_found', 'Session does not exist.');
  const next = { ...current, endedAt: current.endedAt ?? now.toISOString() };
  await tx.objectStore('sessions').put(next);
  // The next session starts without a preselected area, so no photo is filed under an old one by accident.
  await tx.objectStore('kv').put(null, 'activeAreaId');
  await tx.done;
  emitChange();
  return next;
}

/** Deletes a session together with its photos. Measurements keep existing without a session. */
export async function deleteSession(id: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['sessions', 'photos', 'photoBlobs', 'thumbs', 'measurements'], 'readwrite');
  const photoIds = await tx.objectStore('photos').index('sessionId').getAllKeys(id);
  for (const pid of photoIds) {
    await tx.objectStore('photos').delete(pid);
    await tx.objectStore('photoBlobs').delete(pid);
    await tx.objectStore('thumbs').delete(pid);
  }
  const gone = new Set(photoIds);
  for (const m of await tx.objectStore('measurements').getAll()) {
    const detachSession = m.sessionId === id;
    const detachPhoto = m.photoId !== null && gone.has(m.photoId);
    if (detachSession || detachPhoto) {
      await tx.objectStore('measurements').put({
        ...m,
        sessionId: detachSession ? null : m.sessionId,
        photoId: detachPhoto ? null : m.photoId,
      });
    }
  }
  await tx.objectStore('sessions').delete(id);
  await tx.done;
  emitChange();
}

/* ---------- photos ---------- */

export interface NewPhotoInput {
  sessionId: string;
  areaId: string;
  bytes: Uint8Array;
  declaredMime: string;
  mode: CaptureMode;
  sample: SensorSample;
  capturedAt: string;
  thumb?: Blob | null;
  /** Used only when the file header could not be parsed. */
  decodedSize?: ImageSize | null;
}

/**
 * Stores the bytes exactly as given. Library imports never carry sensor values,
 * whatever the caller passes in.
 */
export async function addPhoto(input: NewPhotoInput): Promise<StoredPhoto> {
  const mime = sniffMime(input.bytes, input.declaredMime);
  const sha256 = await sha256Hex(input.bytes);
  const size = readImageSize(input.bytes) ?? input.decodedSize ?? null;
  const sample = input.mode === 'library' ? NOT_REQUESTED_SAMPLE : input.sample;
  const photo: StoredPhoto = {
    id: newId('p'),
    sessionId: input.sessionId,
    areaId: input.areaId,
    mime,
    bytes: input.bytes.byteLength,
    sha256,
    width: size?.width ?? null,
    height: size?.height ?? null,
    capturedAt: input.capturedAt,
    capture: { mode: input.mode, sensorTiming: SENSOR_TIMING_BY_MODE[input.mode] },
    gps: sample.gps,
    heading: sample.heading,
    tilt: sample.tilt,
    sensorStatus: { ...sample.sensorStatus },
    notes: '',
    tags: [],
  };
  const blob = bytesToBlob(input.bytes, mime);
  const db = await getDb();
  const tx = db.transaction(['photos', 'photoBlobs', 'thumbs', 'areas'], 'readwrite');
  await tx.objectStore('photos').add(photo);
  await tx.objectStore('photoBlobs').put(blob, photo.id);
  if (input.thumb) await tx.objectStore('thumbs').put(input.thumb, photo.id);
  const area = await tx.objectStore('areas').get(photo.areaId);
  if (area && (area.status === 'not_started' || area.status === 'needs_scanning')) {
    await tx.objectStore('areas').put({ ...area, status: 'scanning' });
  }
  await tx.done;
  emitChange();
  return photo;
}

/** Inserts a photo that already has an id (archive import). Returns false when it exists. */
export async function insertImportedPhoto(
  photo: StoredPhoto,
  blob: Blob,
  thumb: Blob | null,
): Promise<boolean> {
  const db = await getDb();
  const tx = db.transaction(['photos', 'photoBlobs', 'thumbs'], 'readwrite');
  if (await tx.objectStore('photos').getKey(photo.id)) {
    await tx.done;
    return false;
  }
  await tx.objectStore('photos').add(photo);
  await tx.objectStore('photoBlobs').put(blob, photo.id);
  if (thumb) await tx.objectStore('thumbs').put(thumb, photo.id);
  await tx.done;
  return true;
}

function byCapturedAt(a: StoredPhoto, b: StoredPhoto): number {
  return a.capturedAt.localeCompare(b.capturedAt) || a.id.localeCompare(b.id);
}

export async function listPhotos(filter: { sessionId?: string; areaId?: string } = {}): Promise<StoredPhoto[]> {
  const db = await getDb();
  let photos: StoredPhoto[];
  if (filter.sessionId !== undefined) {
    photos = await db.getAllFromIndex('photos', 'sessionId', filter.sessionId);
    if (filter.areaId !== undefined) photos = photos.filter((p) => p.areaId === filter.areaId);
  } else if (filter.areaId !== undefined) {
    photos = await db.getAllFromIndex('photos', 'areaId', filter.areaId);
  } else {
    photos = await db.getAll('photos');
  }
  return photos.sort(byCapturedAt);
}

export async function getPhoto(id: string): Promise<StoredPhoto | undefined> {
  return (await getDb()).get('photos', id);
}

export async function getPhotoBlob(id: string): Promise<Blob | undefined> {
  return (await getDb()).get('photoBlobs', id);
}

export async function getThumb(id: string): Promise<Blob | undefined> {
  return (await getDb()).get('thumbs', id);
}

export async function putThumb(id: string, thumb: Blob): Promise<void> {
  await (await getDb()).put('thumbs', thumb, id);
}

export type PhotoPatch = Partial<
  Pick<StoredPhoto, 'areaId' | 'notes' | 'tags' | 'gps' | 'heading' | 'tilt' | 'sensorStatus'>
>;

export async function updatePhoto(id: string, patch: PhotoPatch): Promise<StoredPhoto> {
  const db = await getDb();
  const tx = db.transaction('photos', 'readwrite');
  const current = await tx.store.get(id);
  if (!current) throw new DataError('not_found', 'Photo does not exist.');
  const next = { ...current, ...patch };
  await tx.store.put(next);
  await tx.done;
  emitChange();
  return next;
}

export async function deletePhoto(id: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['photos', 'photoBlobs', 'thumbs', 'measurements'], 'readwrite');
  await tx.objectStore('photos').delete(id);
  await tx.objectStore('photoBlobs').delete(id);
  await tx.objectStore('thumbs').delete(id);
  for (const m of await tx.objectStore('measurements').getAll()) {
    if (m.photoId === id) await tx.objectStore('measurements').put({ ...m, photoId: null });
  }
  await tx.done;
  emitChange();
}

/** Photo count per area id, read from the index keys only. */
export async function photoCountsByArea(): Promise<Record<string, number>> {
  const db = await getDb();
  const counts: Record<string, number> = {};
  let cursor = await db.transaction('photos').store.index('areaId').openKeyCursor();
  while (cursor) {
    counts[cursor.key] = (counts[cursor.key] ?? 0) + 1;
    cursor = await cursor.continue();
  }
  return counts;
}

/* ---------- measurements ---------- */

export async function listMeasurements(): Promise<Measurement[]> {
  const all = await (await getDb()).getAll('measurements');
  return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export type NewMeasurementInput = Omit<Measurement, 'id' | 'createdAt' | 'origin'>;

export async function addMeasurement(input: NewMeasurementInput, now: Date = new Date()): Promise<Measurement> {
  const m: Measurement = {
    ...input,
    id: newId('m'),
    createdAt: now.toISOString(),
    origin: 'user_measured',
  };
  await (await getDb()).add('measurements', m);
  emitChange();
  return m;
}

export async function saveMeasurement(m: Measurement): Promise<void> {
  await (await getDb()).put('measurements', m);
  emitChange();
}

export async function deleteMeasurement(id: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['measurements', 'corrections'], 'readwrite');
  await tx.objectStore('measurements').delete(id);
  for (const c of await tx.objectStore('corrections').getAll()) {
    if (c.measurementIds.includes(id)) {
      await tx.objectStore('corrections').put({
        ...c,
        measurementIds: c.measurementIds.filter((x) => x !== id),
      });
    }
  }
  await tx.done;
  emitChange();
}

/* ---------- corrections ---------- */

export function correctionPhotoPath(photo: Pick<CorrectionPhoto, 'key' | 'mime'>): string {
  return `corrections/photos/${photo.key}.${extForMime(photo.mime)}`;
}

function correctionPhotoSeqKey(correctionId: string): string {
  return `correctionPhotoSeq:${correctionId}`;
}

export async function listCorrections(): Promise<Correction[]> {
  const all = await (await getDb()).getAll('corrections');
  return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getCorrection(id: string): Promise<Correction | undefined> {
  return (await getDb()).get('corrections', id);
}

export type NewCorrectionInput = Pick<Correction, 'areaId' | 'objectLabel' | 'text' | 'measurementIds'>;

export async function addCorrection(input: NewCorrectionInput, now: Date = new Date()): Promise<Correction> {
  const stamp = now.toISOString();
  const c: Correction = {
    ...input,
    id: newId('c'),
    status: 'pending',
    photoPaths: [],
    createdAt: stamp,
    updatedAt: stamp,
    resolution: '',
  };
  await (await getDb()).add('corrections', c);
  emitChange();
  return c;
}

export type CorrectionPatch = Partial<
  Pick<Correction, 'areaId' | 'objectLabel' | 'text' | 'status' | 'measurementIds' | 'resolution'>
>;

export async function updateCorrection(
  id: string,
  patch: CorrectionPatch,
  now: Date = new Date(),
): Promise<Correction> {
  const db = await getDb();
  const tx = db.transaction('corrections', 'readwrite');
  const current = await tx.store.get(id);
  if (!current) throw new DataError('not_found', 'Correction does not exist.');
  const next = { ...current, ...patch, updatedAt: now.toISOString() };
  await tx.store.put(next);
  await tx.done;
  emitChange();
  return next;
}

export async function deleteCorrection(id: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['corrections', 'correctionPhotos', 'kv'], 'readwrite');
  const keys = await tx.objectStore('correctionPhotos').index('correctionId').getAllKeys(id);
  for (const key of keys) await tx.objectStore('correctionPhotos').delete(key);
  await tx.objectStore('corrections').delete(id);
  await tx.objectStore('kv').delete(correctionPhotoSeqKey(id));
  await tx.done;
  emitChange();
}

export async function listCorrectionPhotos(correctionId: string): Promise<CorrectionPhoto[]> {
  const all = await (await getDb()).getAllFromIndex('correctionPhotos', 'correctionId', correctionId);
  return all.sort((a, b) => a.n - b.n);
}

export async function listAllCorrectionPhotos(): Promise<CorrectionPhoto[]> {
  return (await getDb()).getAll('correctionPhotos');
}

/** Rewrites `photoPaths` of a correction from the photos actually stored for it. */
async function syncCorrectionPaths(db: TwinDb, correctionId: string, now: Date): Promise<void> {
  const tx = db.transaction(['corrections', 'correctionPhotos'], 'readwrite');
  const correction = await tx.objectStore('corrections').get(correctionId);
  if (correction) {
    const photos = await tx.objectStore('correctionPhotos').index('correctionId').getAll(correctionId);
    photos.sort((a, b) => a.n - b.n);
    await tx.objectStore('corrections').put({
      ...correction,
      photoPaths: photos.map(correctionPhotoPath),
      updatedAt: now.toISOString(),
    });
  }
  await tx.done;
}

export async function addCorrectionPhoto(
  correctionId: string,
  bytes: Uint8Array,
  declaredMime: string,
  now: Date = new Date(),
): Promise<CorrectionPhoto> {
  const mime = sniffMime(bytes, declaredMime);
  const sha256 = await sha256Hex(bytes);
  const db = await getDb();
  const existing = await listCorrectionPhotos(correctionId);
  const seqKey = correctionPhotoSeqKey(correctionId);
  const storedSeq = await db.get('kv', seqKey);
  const previous = typeof storedSeq === 'number' && Number.isFinite(storedSeq) ? storedSeq : 0;
  const n = Math.max(previous, existing.reduce((max, p) => Math.max(max, p.n), 0)) + 1;
  const photo: CorrectionPhoto = {
    key: `${correctionId}_${n}`,
    correctionId,
    n,
    mime,
    bytes: bytes.byteLength,
    sha256,
    blob: bytesToBlob(bytes, mime),
  };
  await db.add('correctionPhotos', photo);
  await db.put('kv', n, seqKey);
  await syncCorrectionPaths(db, correctionId, now);
  emitChange();
  return photo;
}

/** Inserts a correction photo read from an archive. Returns false when the key exists. */
export async function insertImportedCorrectionPhoto(photo: CorrectionPhoto): Promise<boolean> {
  const db = await getDb();
  const tx = db.transaction(['correctionPhotos', 'kv'], 'readwrite');
  const seqKey = correctionPhotoSeqKey(photo.correctionId);
  const storedSeq = await tx.objectStore('kv').get(seqKey);
  const previous = typeof storedSeq === 'number' && Number.isFinite(storedSeq) ? storedSeq : 0;
  if (photo.n > previous) await tx.objectStore('kv').put(photo.n, seqKey);
  if (await tx.objectStore('correctionPhotos').getKey(photo.key)) {
    await tx.done;
    return false;
  }
  await tx.objectStore('correctionPhotos').add(photo);
  await tx.done;
  return true;
}

export async function deleteCorrectionPhoto(key: string, now: Date = new Date()): Promise<void> {
  const db = await getDb();
  const photo = await db.get('correctionPhotos', key);
  if (!photo) return;
  await db.delete('correctionPhotos', key);
  await syncCorrectionPaths(db, photo.correctionId, now);
  emitChange();
}

/* ---------- models and pipeline progress ---------- */

export function modelKey(areaId: string, slot: ModelSlot): string {
  return `${areaId}:${slot}`;
}

export async function getModel(areaId: string, slot: ModelSlot): Promise<StoredModel | undefined> {
  return (await getDb()).get('models', modelKey(areaId, slot));
}

export interface ModelInfo {
  areaId: string;
  slot: ModelSlot;
  bytes: number;
  updatedAt: string | null;
}

export async function listModelInfo(): Promise<ModelInfo[]> {
  const all = await (await getDb()).getAll('models');
  return all.map(({ areaId, slot, bytes, updatedAt }) => ({ areaId, slot, bytes, updatedAt }));
}

export async function listAreaProgress(): Promise<AreaProgress[]> {
  return (await getDb()).getAll('areaProgress');
}

export async function getAreaProgress(areaId: string): Promise<AreaProgress | undefined> {
  return (await getDb()).get('areaProgress', areaId);
}

/* ---------- map layers ---------- */

export async function listLayers(): Promise<MapLayer[]> {
  const all = await (await getDb()).getAll('mapLayers');
  return all.sort((a, b) => a.order - b.order);
}

export async function addLayer(name: string): Promise<MapLayer> {
  const db = await getDb();
  const tx = db.transaction('mapLayers', 'readwrite');
  const all = await tx.store.getAll();
  const trimmed = name.trim();
  if (!trimmed) throw new DataError('name_invalid', 'A layer needs a name.');
  const layer: MapLayer = {
    id: uniqueSlug(trimmed, new Set(all.map((l) => l.id))),
    name: trimmed,
    order: all.reduce((max, l) => Math.max(max, l.order), -1) + 1,
    custom: true,
    background: null,
  };
  await tx.store.add(layer);
  await tx.done;
  emitChange();
  return layer;
}

export async function updateLayer(
  id: string,
  patch: Partial<Pick<MapLayer, 'name' | 'background'>>,
): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('mapLayers', 'readwrite');
  const current = await tx.store.get(id);
  if (!current) throw new DataError('not_found', 'Layer does not exist.');
  await tx.store.put({ ...current, ...patch });
  await tx.done;
  emitChange();
}

/** Deletes a user-created layer; areas placed on it become unplaced. */
export async function deleteLayer(id: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['mapLayers', 'areas'], 'readwrite');
  const layer = await tx.objectStore('mapLayers').get(id);
  if (!layer) return;
  if (!layer.custom) throw new DataError('layer_protected', 'Built-in layers cannot be deleted.');
  for (const a of await tx.objectStore('areas').getAll()) {
    if (a.map?.layer === id) await tx.objectStore('areas').put({ ...a, map: null });
  }
  await tx.objectStore('mapLayers').delete(id);
  await tx.done;
  emitChange();
}

/* ---------- export cache (resized images waiting to be zipped) ---------- */

export async function putExportCache(key: string, blob: Blob): Promise<void> {
  await (await getDb()).put('exportCache', blob, key);
}

export async function getExportCache(key: string): Promise<Blob | undefined> {
  return (await getDb()).get('exportCache', key);
}

export async function clearExportCache(): Promise<void> {
  await (await getDb()).clear('exportCache');
}

/* ---------- totals ---------- */

export interface Totals {
  areas: number;
  sessions: number;
  photos: number;
  measurements: number;
  corrections: number;
}

export async function getTotals(): Promise<Totals> {
  const db = await getDb();
  const [areas, sessions, photos, measurements, corrections] = await Promise.all([
    db.count('areas'),
    db.count('sessions'),
    db.count('photos'),
    db.count('measurements'),
    db.count('corrections'),
  ]);
  return { areas, sessions, photos, measurements, corrections };
}
