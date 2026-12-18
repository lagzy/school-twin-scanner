import { createHash } from 'node:crypto';
import { unzipSync } from 'fflate';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  addArea,
  addCorrection,
  addCorrectionPhoto,
  addMeasurement,
  addPhoto,
  deleteCorrectionPhoto,
  endSession,
  getCorrection,
  getPhotoBlob,
  getSession,
  listAreas,
  listCorrectionPhotos,
  listCorrections,
  listLayers,
  listMeasurements,
  listPhotos,
  listSessions,
  startSession,
  updateArea,
  updatePhoto,
  updateSession,
} from '../src/lib/db';
import { buildPart, estimateExport, planExport } from '../src/lib/exportZip';
import { importScanArchive, validateScanArchive } from '../src/lib/importZip';
import type { Manifest, PhotoMeta } from '../src/lib/types';
import { openZip } from '../src/lib/zipReader';
import { bytesOf, DENIED_SAMPLE, DEVICE_SAMPLE, fakeJpeg, fakePng, randomBytes, resetDb } from './helpers';

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

interface Fixture {
  sessionId: string;
  photoBytes: Map<string, Uint8Array>;
  correctionPhotoBytes: Uint8Array;
  correctionId: string;
}

/** A session with photos from all three capture modes, a measurement and a correction. */
async function buildSession(): Promise<Fixture> {
  const session = await startSession(undefined, new Date('2026-12-17T13:00:00.000Z'));
  await updateSession(session.id, { notes: 'north side first' });
  const room = await addArea({ name: 'Room 204', parentId: 'interior', kind: 'room' });
  await updateArea(room.id, { notes: 'door sticks', map: { layer: 'annex', x: 2, y: 3, w: 4, h: 5 } });

  const photoBytes = new Map<string, Uint8Array>();
  const live = fakeJpeg(4032, 3024, 60_000, 1);
  const native = fakeJpeg(3024, 4032, 45_000, 2);
  const library = fakePng(800, 600);
  const p1 = await addPhoto({
    sessionId: session.id,
    areaId: 'arena-school',
    bytes: live,
    declaredMime: 'image/jpeg',
    mode: 'live',
    sample: DEVICE_SAMPLE,
    capturedAt: '2026-12-17T13:05:11.300Z',
  });
  const p2 = await addPhoto({
    sessionId: session.id,
    areaId: room.id,
    bytes: native,
    declaredMime: 'image/jpeg',
    mode: 'native',
    sample: DENIED_SAMPLE,
    capturedAt: '2026-12-17T13:06:00.000Z',
  });
  const p3 = await addPhoto({
    sessionId: session.id,
    areaId: room.id,
    bytes: library,
    declaredMime: 'image/png',
    mode: 'library',
    sample: DEVICE_SAMPLE,
    capturedAt: '2026-12-17T13:07:00.000Z',
  });
  await updatePhoto(p1.id, { notes: 'entrance', tags: ['door', 'north'] });
  photoBytes.set(p1.id, live);
  photoBytes.set(p2.id, native);
  photoBytes.set(p3.id, library);

  const m = await addMeasurement({
    sessionId: session.id,
    areaId: room.id,
    objectLabel: 'door',
    quantity: 'height',
    value: 198,
    unit: 'cm',
    notes: 'inner frame',
    photoId: p2.id,
  });
  await addMeasurement({
    sessionId: null,
    areaId: 'playground',
    objectLabel: 'fence',
    quantity: 'length',
    value: 12.5,
    unit: 'm',
    notes: '',
    photoId: null,
  });
  const c = await addCorrection({
    areaId: room.id,
    objectLabel: 'door',
    text: 'The door is too tall. Actual height is 198 cm.',
    measurementIds: [m.id],
  });
  const correctionPhotoBytes = fakeJpeg(640, 480, 9_000, 3);
  await addCorrectionPhoto(c.id, correctionPhotoBytes, 'image/jpeg');
  await endSession(session.id, new Date('2026-12-17T14:45:00.000Z'));
  return { sessionId: session.id, photoBytes, correctionPhotoBytes, correctionId: c.id };
}

async function exportSingle(sessionId: string): Promise<Blob> {
  const plan = await planExport({
    sessionId,
    mode: 'original',
    maxPartBytes: 0,
    now: new Date('2026-12-17T15:00:00.000Z'),
  });
  expect(plan.parts).toHaveLength(1);
  const part = await buildPart(plan, 1);
  expect(part.fileName).toBe('School_Scan_Day_001.zip');
  return part.blob;
}

describe('scan archive export', () => {
  beforeEach(resetDb);

  it('writes the contract structure with correct counts and checksums', async () => {
    const fx = await buildSession();
    const zipBlob = await exportSingle(fx.sessionId);
    const files = unzipSync(await bytesOf(zipBlob));
    const names = Object.keys(files);
    const root = 'School_Scan_Day_001/';
    expect(names.every((n) => n.startsWith(root))).toBe(true);
    for (const required of [
      'manifest.json',
      'README.md',
      'metadata/areas.json',
      'metadata/photos.json',
      'metadata/measurements.json',
      'corrections/corrections.json',
    ]) {
      expect(names).toContain(root + required);
    }

    const text = (name: string) => new TextDecoder().decode(files[root + name]);
    const manifest = JSON.parse(text('manifest.json')) as Manifest;
    const photos = JSON.parse(text('metadata/photos.json')) as PhotoMeta[];
    expect(manifest.format).toBe('school-twin-scan');
    expect(manifest.formatVersion).toBe('1.1.0');
    expect(manifest.part).toEqual({ index: 1, total: 1 });
    expect(manifest.imageExport).toEqual({ mode: 'original', maxLongEdgePx: null, jpegQuality: null });
    expect(manifest.exportedAt).toBe('2026-12-17T15:00:00.000Z');
    expect(manifest.session.name).toBe('School_Scan_Day_001');
    expect(manifest.session.dayNumber).toBe(1);
    expect(manifest.session.endedAt).toBe('2026-12-17T14:45:00.000Z');
    expect(manifest.counts).toEqual({
      areas: JSON.parse(text('metadata/areas.json')).length,
      photos: 3,
      measurements: 2,
      corrections: 1,
    });
    // 17 seeded areas plus the room added by the user.
    expect(manifest.counts.areas).toBe(18);

    // Three photos and one correction photo are indexed, each with the right size and hash.
    expect(manifest.photoIndex).toHaveLength(4);
    for (const entry of manifest.photoIndex) {
      const data = files[root + entry.path];
      expect(data, entry.path).toBeDefined();
      expect(data!.length).toBe(entry.bytes);
      expect(sha256(data!)).toBe(entry.sha256);
      expect(entry.part).toBe(1);
    }
    for (const p of photos) {
      const original = fx.photoBytes.get(p.id)!;
      expect(Buffer.from(files[root + p.path]!).equals(Buffer.from(original))).toBe(true);
      expect(p.sha256).toBe(sha256(original));
      expect(p.bytes).toBe(original.length);
    }
    const pathOf = (mode: string) => photos.find((p) => p.capture.mode === mode)!.path;
    expect(pathOf('live')).toMatch(/^exterior\/arena-school\/p-[0-9a-f]+\.jpg$/);
    expect(pathOf('native')).toMatch(/^interior\/room-204\/p-[0-9a-f]+\.jpg$/);
    expect(pathOf('library')).toMatch(/^interior\/room-204\/p-[0-9a-f]+\.png$/);
    expect(manifest.photoIndex.some((e) => e.path === `corrections/photos/${fx.correctionId}_1.jpg`)).toBe(true);
  });

  it('stores photos uncompressed and deflates the text files', async () => {
    const fx = await buildSession();
    const zip = await openZip(await exportSingle(fx.sessionId));
    for (const entry of zip.entries) {
      const isText = entry.name.endsWith('.json') || entry.name.endsWith('.md');
      expect(entry.method, entry.name).toBe(isText ? 8 : 0);
      if (!isText) expect(entry.compressedSize).toBe(entry.size);
    }
  });

  it('records capture mode, sensor timing and missing sensors exactly', async () => {
    const fx = await buildSession();
    const archive = await validateScanArchive(await exportSingle(fx.sessionId));
    const byMode = new Map(archive.photos.map((p) => [p.capture.mode, p]));

    const live = byMode.get('live')!;
    expect(live.capture.sensorTiming).toBe('at_shutter');
    expect(live.gps).toEqual(DEVICE_SAMPLE.gps);
    expect(live.heading).toEqual(DEVICE_SAMPLE.heading);
    expect(live.tilt).toEqual(DEVICE_SAMPLE.tilt);
    expect(live.width).toBe(4032);
    expect(live.height).toBe(3024);
    expect(live.tags).toEqual(['door', 'north']);

    const native = byMode.get('native')!;
    expect(native.capture.sensorTiming).toBe('before_capture');
    expect(native.gps).toBeNull();
    expect(native.heading).toBeNull();
    expect(native.tilt).toBeNull();
    expect(native.sensorStatus).toEqual({ gps: 'denied', orientation: 'unavailable' });

    // A library photo never carries the sensor values of the moment it was picked.
    const library = byMode.get('library')!;
    expect(library.capture.sensorTiming).toBe('none');
    expect(library.gps).toBeNull();
    expect(library.heading).toBeNull();
    expect(library.tilt).toBeNull();
    expect(library.sensorStatus).toEqual({ gps: 'not_requested', orientation: 'not_requested' });
    expect(library.mime).toBe('image/png');
  });

  it('estimates the export from stored sizes', async () => {
    const fx = await buildSession();
    const estimate = await estimateExport(fx.sessionId);
    const total = [...fx.photoBytes.values()].reduce((sum, b) => sum + b.length, 0);
    expect(estimate).toEqual({
      photos: 3,
      photoBytes: total,
      correctionPhotos: 1,
      correctionPhotoBytes: fx.correctionPhotoBytes.length,
      measurements: 2,
      corrections: 1,
    });
  });
});

describe('export then import', () => {
  beforeEach(resetDb);

  it('restores every photo byte for byte and all metadata on an empty device', async () => {
    const fx = await buildSession();
    const before = {
      session: await getSession(fx.sessionId),
      photos: await listPhotos(),
      measurements: await listMeasurements(),
      corrections: await listCorrections(),
      areas: await listAreas(),
    };
    const zipBlob = await exportSingle(fx.sessionId);

    await resetDb();
    expect(await listPhotos()).toHaveLength(0);
    const result = await importScanArchive(zipBlob);
    expect(result.sessionAdded).toBe(true);
    expect(result.added).toEqual({ areas: 1, photos: 3, measurements: 2, corrections: 1, correctionPhotos: 1 });
    expect(result.photosInOtherParts).toBe(0);

    expect(await getSession(fx.sessionId)).toEqual(before.session);
    expect(await listPhotos()).toEqual(before.photos);
    expect(await listMeasurements()).toEqual(before.measurements);
    expect(await listCorrections()).toEqual(before.corrections);
    expect(await listAreas()).toEqual(before.areas);

    for (const [id, original] of fx.photoBytes) {
      const blob = await getPhotoBlob(id);
      expect(blob, id).toBeDefined();
      expect(Buffer.from(await bytesOf(blob!)).equals(Buffer.from(original))).toBe(true);
    }
    const [cPhoto] = await listCorrectionPhotos(fx.correctionId);
    expect(cPhoto!.key).toBe(`${fx.correctionId}_1`);
    expect(Buffer.from(await bytesOf(cPhoto!.blob)).equals(Buffer.from(fx.correctionPhotoBytes))).toBe(true);

    // The map layer the custom area sat on comes back so the rectangle stays visible.
    expect((await listLayers()).map((l) => l.id)).toContain('annex');
  });

  it('never reuses the key of a deleted correction photo', async () => {
    const session = await startSession();
    const c = await addCorrection({
      areaId: 'arena-school',
      objectLabel: 'door',
      text: 'Shift the door.',
      measurementIds: [],
    });
    const first = await addCorrectionPhoto(c.id, fakeJpeg(64, 64, 10, 1), 'image/jpeg');
    await deleteCorrectionPhoto(first.key);
    const second = await addCorrectionPhoto(c.id, fakeJpeg(64, 64, 10, 2), 'image/jpeg');
    expect(second.key).not.toBe(first.key);
    expect(second.n).toBe(2);
    expect(second.key).toBe(`${c.id}_2`);
    await endSession(session.id);
  });

  it('preserves heading axis and tilt screenAngle through export and import', async () => {
    const fx = await buildSession();
    const photo = (await listPhotos())[0]!;
    await updatePhoto(photo.id, {
      heading: {
        degrees: 90,
        accuracyDeg: null,
        reference: 'magnetic',
        source: 'device',
        axis: 'device_top',
      },
      tilt: { alpha: 1, beta: 2, gamma: 3, source: 'device', screenAngle: 90 },
    });
    const archive = await validateScanArchive(await exportSingle(fx.sessionId));
    const exported = archive.photos.find((p) => p.id === photo.id)!;
    expect(exported.heading?.axis).toBe('device_top');
    expect(exported.tilt?.screenAngle).toBe(90);
  });

  it('merges by id: a second import adds nothing', async () => {
    const fx = await buildSession();
    const zipBlob = await exportSingle(fx.sessionId);
    await resetDb();
    await importScanArchive(zipBlob);
    const again = await importScanArchive(zipBlob);
    expect(again.sessionAdded).toBe(false);
    expect(again.added).toEqual({ areas: 0, photos: 0, measurements: 0, corrections: 0, correctionPhotos: 0 });
    expect(again.duplicates).toEqual({ photos: 3, measurements: 2, corrections: 1, correctionPhotos: 1 });
    expect(await listPhotos()).toHaveLength(3);
    expect(await listSessions()).toHaveLength(1);
    expect(await listMeasurements()).toHaveLength(2);
    expect(await listCorrections()).toHaveLength(1);
  });

  it('keeps local edits when the same records are imported again', async () => {
    const fx = await buildSession();
    const zipBlob = await exportSingle(fx.sessionId);
    const [first] = await listPhotos();
    await updatePhoto(first!.id, { notes: 'edited after export' });
    await updateArea('arena-school', { status: 'ready_for_reconstruction' });
    await importScanArchive(zipBlob);
    expect((await listPhotos())[0]!.notes).toBe('edited after export');
    expect((await listAreas()).find((a) => a.id === 'arena-school')!.status).toBe('ready_for_reconstruction');
  });

  it('exports resized images with their own size and checksum while originals stay', async () => {
    const fx = await buildSession();
    // Stand-in for the canvas resizer: any deterministic re-encoding will do.
    const resize = async (blob: Blob) => ({
      blob: new Blob([randomBytes(1234, blob.size) as BlobPart], { type: 'image/jpeg' }),
      width: 2560,
      height: 1920,
    });
    const plan = await planExport({ sessionId: fx.sessionId, mode: 'resized', maxPartBytes: 0, resize });
    const archive = await validateScanArchive((await buildPart(plan, 1)).blob);
    expect(archive.manifest.imageExport).toEqual({ mode: 'resized', maxLongEdgePx: 2560, jpegQuality: 0.85 });
    for (const p of archive.photos) {
      expect(p.mime).toBe('image/jpeg');
      expect(p.path.endsWith('.jpg')).toBe(true);
      expect(p.bytes).toBe(1234);
      expect(p.width).toBe(2560);
      expect(p.height).toBe(1920);
      expect(p.sha256).not.toBe(sha256(fx.photoBytes.get(p.id)!));
    }
    expect((await getCorrection(fx.correctionId))!.photoPaths).toEqual([`corrections/photos/${fx.correctionId}_1.jpg`]);
    for (const [id, original] of fx.photoBytes) {
      expect(Buffer.from(await bytesOf((await getPhotoBlob(id))!)).equals(Buffer.from(original))).toBe(true);
    }
  });

  it('does not declare imported resized images as original on a later export', async () => {
    const fx = await buildSession();
    const resize = async (blob: Blob) => ({
      blob: new Blob([randomBytes(1234, blob.size) as BlobPart], { type: 'image/jpeg' }),
      width: 2560,
      height: 1920,
    });
    const resizedPlan = await planExport({ sessionId: fx.sessionId, mode: 'resized', maxPartBytes: 0, resize });
    const resizedBlob = (await buildPart(resizedPlan, 1)).blob;
    await resetDb();
    await importScanArchive(resizedBlob);

    const plan = await planExport({ sessionId: fx.sessionId, mode: 'original', maxPartBytes: 0 });
    const archive = await validateScanArchive((await buildPart(plan, 1)).blob);
    expect(archive.manifest.imageExport.mode).toBe('resized');
  });
});
