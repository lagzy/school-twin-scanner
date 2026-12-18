import { strToU8, zipSync, type Zippable } from 'fflate';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  addCorrection,
  addMeasurement,
  addPhoto,
  getArea,
  getAreaProgress,
  getCorrection,
  getModel,
  getPhotoBlob,
  getRecommendations,
  listAreas,
  listMeasurements,
  listModelInfo,
  listPhotos,
  startSession,
  updateArea,
} from '../src/lib/db';
import { importArchive } from '../src/lib/importZip';
import { importProgressPack } from '../src/lib/progressPack';
import { ArchiveError } from '../src/lib/validation';
import { bytesOf, DEVICE_SAMPLE, randomBytes, resetDb } from './helpers';

const GLB_1 = randomBytes(3000, 11);
const GLB_2 = randomBytes(4000, 12);
const PNG = randomBytes(900, 13);

function progressJson(correctionId: string, overrides: Record<string, unknown> = {}): Uint8Array {
  return strToU8(
    JSON.stringify({
      format: 'school-twin-progress',
      formatVersion: '1.0.0',
      generatedAt: '2026-12-18T09:00:00.000Z',
      areas: [
        {
          id: 'arena-school',
          name: 'Schulhaus Arena',
          domain: 'exterior',
          kind: 'building',
          parentId: 'exterior',
          status: 'stage1_draft_ready',
          photoCount: 48,
          stage1: { model: 'models/arena-school.stage1.glb', updatedAt: '2026-12-18T08:00:00.000Z' },
          stage2: { model: null, preview: null, updatedAt: null },
          notes: 'Roof photos missing.',
        },
        {
          id: 'gym-hall',
          name: 'Gym Hall',
          domain: 'interior',
          kind: 'room',
          parentId: 'interior',
          status: 'stage2_complete',
          photoCount: 120,
          stage1: { model: null, updatedAt: null },
          stage2: {
            model: 'models/gym-hall.stage2.glb',
            preview: 'previews/gym-hall.png',
            updatedAt: '2026-12-18T08:30:00.000Z',
          },
          notes: '',
        },
      ],
      corrections: [
        { id: correctionId, status: 'completed', resolution: 'Door set to 1.98 m.', updatedAt: '2026-12-18T08:45:00.000Z' },
        { id: 'c-unknown', status: 'processing', resolution: '', updatedAt: null },
      ],
      nextRecommended: [{ areaId: 'roof', reason: 'No photos yet.' }],
      ...overrides,
    }),
  );
}

function packBlob(files: Zippable): Blob {
  return new Blob([zipSync(files) as BlobPart]);
}

async function seedDevice() {
  const session = await startSession();
  const bytes = randomBytes(8000, 21);
  const photo = await addPhoto({
    sessionId: session.id,
    areaId: 'arena-school',
    bytes,
    declaredMime: 'image/jpeg',
    mode: 'live',
    sample: DEVICE_SAMPLE,
    capturedAt: '2026-12-17T13:00:00.000Z',
  });
  await updateArea('arena-school', { notes: 'my own note' });
  const measurement = await addMeasurement({
    sessionId: session.id,
    areaId: 'arena-school',
    objectLabel: 'door',
    quantity: 'height',
    value: 198,
    unit: 'cm',
    notes: '',
    photoId: photo.id,
  });
  const correction = await addCorrection({
    areaId: 'arena-school',
    objectLabel: 'door',
    text: 'The door is too tall.',
    measurementIds: [measurement.id],
  });
  return { photo, bytes, measurement, correction };
}

describe('progress pack import', () => {
  beforeEach(resetDb);

  it('updates statuses, models and corrections without touching photos, measurements or user notes', async () => {
    const { photo, bytes, correction } = await seedDevice();
    const photosBefore = await listPhotos();
    const measurementsBefore = await listMeasurements();
    expect((await getArea('arena-school'))!.status).toBe('scanning');

    const result = await importArchive(
      packBlob({
        'progress.json': progressJson(correction.id),
        'models/arena-school.stage1.glb': GLB_1,
        'models/gym-hall.stage2.glb': GLB_2,
        'previews/gym-hall.png': PNG,
      }),
    );
    expect(result).toMatchObject({
      kind: 'progress',
      areasUpdated: 1,
      areasCreated: 1,
      correctionsUpdated: 1,
      correctionsUnknown: 1,
      modelsStored: 2,
      previewsStored: 1,
      missingFiles: [],
      recommendations: 1,
    });

    // Pipeline status arrives; the user's note on the area is still the user's.
    const main = (await getArea('arena-school'))!;
    expect(main.status).toBe('stage1_draft_ready');
    expect(main.notes).toBe('my own note');
    expect((await getAreaProgress('arena-school'))!.pipelineNotes).toBe('Roof photos missing.');
    expect((await getAreaProgress('arena-school'))!.photoCount).toBe(48);

    // An area the app did not know is created from the pack as a user-removable area.
    expect(await getArea('gym-hall')).toEqual({
      id: 'gym-hall',
      name: 'Gym Hall',
      domain: 'interior',
      kind: 'room',
      parentId: 'interior',
      status: 'stage2_complete',
      custom: true,
      notes: '',
      map: null,
    });

    const updated = (await getCorrection(correction.id))!;
    expect(updated.status).toBe('completed');
    expect(updated.resolution).toBe('Door set to 1.98 m.');
    expect(updated.updatedAt).toBe('2026-12-18T08:45:00.000Z');
    expect(updated.text).toBe('The door is too tall.');

    expect(Buffer.from(await bytesOf((await getModel('arena-school', 'stage1'))!.blob)).equals(Buffer.from(GLB_1))).toBe(true);
    expect(Buffer.from(await bytesOf((await getModel('gym-hall', 'stage2'))!.blob)).equals(Buffer.from(GLB_2))).toBe(true);
    expect(Buffer.from(await bytesOf((await getModel('gym-hall', 'preview'))!.blob)).equals(Buffer.from(PNG))).toBe(true);
    expect(await getRecommendations()).toEqual({
      generatedAt: '2026-12-18T09:00:00.000Z',
      items: [{ areaId: 'roof', reason: 'No photos yet.' }],
    });

    expect(await listPhotos()).toEqual(photosBefore);
    expect(await listMeasurements()).toEqual(measurementsBefore);
    expect(Buffer.from(await bytesOf((await getPhotoBlob(photo.id))!)).equals(Buffer.from(bytes))).toBe(true);
  });

  it('keeps a stored model when a later pack arrives without model files', async () => {
    const { correction } = await seedDevice();
    await importProgressPack(
      packBlob({ 'progress.json': progressJson(correction.id), 'models/arena-school.stage1.glb': GLB_1 }),
    );
    expect(await listModelInfo()).toHaveLength(1);

    const slim = JSON.parse(new TextDecoder().decode(progressJson(correction.id)));
    slim.generatedAt = '2026-12-19T09:00:00.000Z';
    slim.areas = [{ ...slim.areas[0], status: 'stage2_in_progress', stage1: { model: null, updatedAt: null } }];
    const result = await importProgressPack(packBlob({ 'progress.json': strToU8(JSON.stringify(slim)) }));
    expect(result.modelsStored).toBe(0);
    expect((await getArea('arena-school'))!.status).toBe('stage2_in_progress');
    expect(Buffer.from(await bytesOf((await getModel('arena-school', 'stage1'))!.blob)).equals(Buffer.from(GLB_1))).toBe(true);
  });

  it('skips area status and models from a pack older than the stored progress', async () => {
    const { correction } = await seedDevice();
    const newer = JSON.parse(new TextDecoder().decode(progressJson(correction.id)));
    newer.generatedAt = '2026-12-19T09:00:00.000Z';
    newer.areas = [{ ...newer.areas[0], status: 'stage2_in_progress' }];
    await importProgressPack(
      packBlob({
        'progress.json': strToU8(JSON.stringify(newer)),
        'models/arena-school.stage1.glb': GLB_2,
      }),
    );
    const older = await importProgressPack(
      packBlob({
        'progress.json': progressJson(correction.id),
        'models/arena-school.stage1.glb': GLB_1,
      }),
    );
    expect(older.areasUpdated).toBe(0);
    expect(older.modelsStored).toBe(0);
    expect((await getArea('arena-school'))!.status).toBe('stage2_in_progress');
    expect((await getAreaProgress('arena-school'))!.generatedAt).toBe('2026-12-19T09:00:00.000Z');
    expect(Buffer.from(await bytesOf((await getModel('arena-school', 'stage1'))!.blob)).equals(Buffer.from(GLB_2))).toBe(true);
  });

  it('reports model files the pack names but does not carry', async () => {
    const { correction } = await seedDevice();
    const result = await importProgressPack(packBlob({ 'progress.json': progressJson(correction.id) }));
    expect(result.missingFiles).toEqual([
      'models/arena-school.stage1.glb',
      'models/gym-hall.stage2.glb',
      'previews/gym-hall.png',
    ]);
    expect(await listModelInfo()).toHaveLength(0);
    expect((await getArea('gym-hall'))!.status).toBe('stage2_complete');
  });

  it('refuses a pack of another format or major version and changes nothing', async () => {
    await seedDevice();
    const areasBefore = await listAreas();
    const wrongFormat = packBlob({ 'progress.json': strToU8(JSON.stringify({ format: 'something-else' })) });
    await expect(importArchive(wrongFormat)).rejects.toMatchObject({ code: 'not_progress_pack' });
    const wrongVersion = packBlob({ 'progress.json': progressJson('c-x', { formatVersion: '2.1.0' }) });
    await expect(importArchive(wrongVersion)).rejects.toBeInstanceOf(ArchiveError);
    await expect(importArchive(wrongVersion)).rejects.toMatchObject({ code: 'unsupported_version' });
    const badStatus = packBlob({
      'progress.json': progressJson('c-x', {
        areas: [{ id: 'roof', name: 'Roof', domain: 'exterior', kind: 'roof', parentId: 'exterior', status: 'done' }],
      }),
    });
    await expect(importArchive(badStatus)).rejects.toMatchObject({ code: 'invalid_record' });
    expect(await listAreas()).toEqual(areasBefore);
  });
});
