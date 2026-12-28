import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { displaySeededName, resolveLang, translate, type MessageKey } from '../src/i18n';
import { de } from '../src/i18n/de';
import { en } from '../src/i18n/en';
import { areaRows } from '../src/lib/areaTree';
import {
  addArea,
  addMeasurement,
  addPhoto,
  closeDb,
  DataError,
  deleteAllData,
  deleteArea,
  deletePhoto,
  deleteSession,
  endSession,
  getActiveAreaId,
  getActiveSession,
  getArea,
  getDb,
  listAreas,
  listLayers,
  listMeasurements,
  listPhotos,
  nextSessionDefaults,
  photoCountsByArea,
  setActiveAreaId,
  startSession,
  updateArea,
  updateSession,
} from '../src/lib/db';
import { slugify, uniqueSlug } from '../src/lib/ids';
import { extForMime, readImageSize, sniffMime } from '../src/lib/image';
import { overallProgress, recommendNext, statusCounts } from '../src/lib/recommend';
import { BUILTIN_BACKGROUNDS, MAP_GRID, renewedShape, seedAreas, seedLayers } from '../src/lib/seed';
import { pointInShape, rectCenter, shapeRings, shapesOverlap } from '../src/lib/coverage';
import { APP_VERSION, AREA_STATUSES, type Area } from '../src/lib/types';
import { AREA_ID_RE, isSafeEntryPath, isValidSessionName } from '../src/lib/validation';
import { DEVICE_SAMPLE, fakeJpeg, fakePng, randomBytes, resetDb } from './helpers';

describe('database', () => {
  beforeEach(resetDb);

  it('does not cache a failed database open', async () => {
    const factory = globalThis.indexedDB;
    const originalOpen = factory.open.bind(factory);
    let calls = 0;
    let failNext = true;
    factory.open = ((...args: Parameters<IDBFactory['open']>) => {
      calls++;
      if (failNext) {
        failNext = false;
        throw new Error('simulated open failure');
      }
      return originalOpen(...args);
    }) as IDBFactory['open'];
    try {
      await expect(getDb()).rejects.toThrow();
      await getDb();
      expect(calls).toBe(2);
    } finally {
      factory.open = originalOpen;
      await closeDb();
    }
  });
});

describe('names and paths', () => {
  it('accepts only session names the archive file name allows', () => {
    expect(isValidSessionName('School_Scan_Day_001')).toBe(true);
    expect(isValidSessionName('day-2')).toBe(true);
    expect(isValidSessionName('')).toBe(false);
    expect(isValidSessionName('Day 1')).toBe(false);
    expect(isValidSessionName('a/b')).toBe(false);
    expect(isValidSessionName('x'.repeat(81))).toBe(false);
  });

  it('refuses entry paths that could leave the archive root', () => {
    for (const ok of ['a/b.jpg', 'School_Scan_Day_001/manifest.json', 'dir/']) {
      expect(isSafeEntryPath(ok), ok).toBe(true);
    }
    for (const bad of ['', '/abs', '../x', 'a/../b', 'C:/x', 'c:\\x', 'a\\b', 'a//b', './a']) {
      expect(isSafeEntryPath(bad), bad).toBe(false);
    }
  });

  it('builds area ids that match the contract pattern', () => {
    expect(slugify('Room 204')).toBe('room-204');
    expect(slugify('  Turnhalle (Süd) ')).toBe('turnhalle-sued');
    expect(slugify('Große Aula')).toBe('grosse-aula');
    expect(slugify('***')).toBe('area');
    expect(uniqueSlug('Roof', new Set(['roof', 'roof-2']))).toBe('roof-3');
    for (const name of ['Room 204', 'Ünïcode — test', 'a'.repeat(200), '9']) {
      expect(slugify(name)).toMatch(AREA_ID_RE);
    }
  });
});

describe('image headers', () => {
  it('reads stored pixel dimensions from JPEG and PNG headers', () => {
    expect(readImageSize(fakeJpeg(4032, 3024, 100, 1))).toEqual({ width: 4032, height: 3024 });
    expect(readImageSize(fakePng(800, 600))).toEqual({ width: 800, height: 600 });
  });

  it('returns null instead of guessing for unknown data', () => {
    expect(readImageSize(randomBytes(500, 4))).toBeNull();
    expect(readImageSize(new Uint8Array([0xff, 0xd8, 0xff]))).toBeNull();
  });

  it('prefers magic bytes over the declared type', () => {
    expect(sniffMime(fakePng(1, 1), 'image/jpeg')).toBe('image/png');
    expect(sniffMime(fakeJpeg(1, 1, 0, 1), '')).toBe('image/jpeg');
    expect(sniffMime(randomBytes(20, 1), 'image/heic')).toBe('image/heic');
    expect(sniffMime(randomBytes(20, 1), '')).toBe('application/octet-stream');
    expect(extForMime('image/jpeg')).toBe('jpg');
    expect(extForMime('image/heic')).toBe('heic');
  });
});

describe('areas', () => {
  beforeEach(resetDb);

  it('seeds the contract tree', async () => {
    const areas = await listAreas();
    const names = (parent: string) => areaRows(areas).filter((r) => r.area.parentId === parent).map((r) => r.area.name);
    expect(names('school')).toEqual(['Exterior', 'Interior']);
    expect(names('exterior')).toEqual([
      'Turnhalle',
      'Schulhaus Arena',
      'Schulhaus Widmermatte',
      'Gemeindesaal Arena',
      'Pausenplatz',
    ]);
    expect(names('interior')).toEqual([
      'Ground Floor',
      'First Floor',
      'Second Floor',
      'Classrooms',
      'Hallways',
      'Staircases',
    ]);
    for (const a of areas) {
      expect(a.id).toMatch(AREA_ID_RE);
      expect(a.status).toBe('not_started');
      expect(a.custom).toBe(false);
    }
    expect((await getArea('turnhalle'))!.notes).toBe('Nur aussen scannen (innen wird saniert).');
    expect((await getArea('arena-school'))!.domain).toBe('exterior');
    expect((await getArea('arena-school'))!.name).toBe('Schulhaus Arena');
    expect((await getArea('widmermatte-school'))!.name).toBe('Schulhaus Widmermatte');
    expect((await getArea('arena-hall'))!.name).toBe('Gemeindesaal Arena');
    expect((await getArea('classrooms'))!.domain).toBe('interior');
    expect((await listLayers()).map((l) => l.id)).toEqual(['site', 'ground-floor', 'first-floor', 'second-floor']);
  });

  it('bundles the swisstopo aerial photo of the site with attribution', () => {
    const bg = BUILTIN_BACKGROUNDS.site!;
    expect(bg.url).toBe('map/site-aerial.jpg');
    expect(bg.attribution).toContain('swisstopo');
    const bytes = readFileSync(`public/${bg.url}`);
    expect(bytes.length).toBeGreaterThan(100_000);
    // JPEG SOF marker carries the pixel size: the image must have the 32:22 aspect of the grid.
    let width = 0;
    let height = 0;
    for (let i = 2; i < bytes.length - 9; i++) {
      if (bytes[i] === 0xff && (bytes[i + 1] === 0xc0 || bytes[i + 1] === 0xc2)) {
        height = bytes.readUInt16BE(i + 5);
        width = bytes.readUInt16BE(i + 7);
        break;
      }
    }
    expect([width, height]).toEqual([1000, 1100]);
  });

  it('seeds the five site areas as exact outlines inside the grid, touching but not overlapping', async () => {
    expect(MAP_GRID).toEqual({ width: 20, height: 22 });
    const areas = await listAreas();
    const ids = areas.map((a) => a.id);
    for (const gone of ['parking', 'outdoor-areas', 'roof']) expect(ids, `${gone} is no longer seeded`).not.toContain(gone);
    const shapes = areas.filter((a) => a.map?.layer === 'site').map((a) => ({ id: a.id, ...a.map! }));
    expect(shapes.map((s) => s.id).sort()).toEqual(['arena-hall', 'arena-school', 'playground', 'turnhalle', 'widmermatte-school']);
    for (const s of shapes) {
      expect(s.points, `${s.id} has a polygon outline`).toBeDefined();
      expect(s.points!.length, `${s.id} rings`).toBeGreaterThanOrEqual(1);
      const pts = shapeRings(s).flat();
      for (const ring of shapeRings(s)) expect(ring.length, `${s.id} ring points`).toBeGreaterThanOrEqual(3);
      for (const p of pts) {
        expect(p.x, `${s.id} x`).toBeGreaterThanOrEqual(0);
        expect(p.x, `${s.id} x`).toBeLessThanOrEqual(MAP_GRID.width);
        expect(p.y, `${s.id} y`).toBeGreaterThanOrEqual(0);
        expect(p.y, `${s.id} y`).toBeLessThanOrEqual(MAP_GRID.height);
      }
      // x/y/w/h is the bounding box of the outline.
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      expect(Math.abs(s.x - Math.min(...xs)), `${s.id} bbox x`).toBeLessThan(0.15);
      expect(Math.abs(s.y - Math.min(...ys)), `${s.id} bbox y`).toBeLessThan(0.15);
      expect(Math.abs(s.x + s.w - Math.max(...xs)), `${s.id} bbox right`).toBeLessThan(0.15);
      expect(Math.abs(s.y + s.h - Math.max(...ys)), `${s.id} bbox bottom`).toBeLessThan(0.15);
    }
    // Shapes may share edges (the buildings and the Pausenplatz touch), but their interiors
    // never overlap and no shape's centre lies inside another one.
    for (let i = 0; i < shapes.length; i++) {
      for (let j = i + 1; j < shapes.length; j++) {
        const a = shapes[i]!;
        const b = shapes[j]!;
        expect(shapesOverlap(a, b), `${a.id} overlaps ${b.id}`).toBe(false);
      }
    }
    for (const s of shapes) {
      const c = rectCenter(s);
      for (const other of shapes) {
        if (other.id !== s.id) expect(pointInShape(other, c), `${s.id} centre inside ${other.id}`).toBe(false);
      }
    }
    // The Turnhalle outline is the gym hall only; the shelter next to the parking is not mapped.
    expect(shapes.find((s) => s.id === 'turnhalle')!.points).toHaveLength(1);
    // The inner courtyard between Turnhalle and Widmermatte belongs to the Pausenplatz.
    const playground = shapes.find((s) => s.id === 'playground')!;
    expect(pointInShape(playground, { x: 10.54, y: 9.75 }), 'courtyard inside Pausenplatz').toBe(true);
    expect(pointInShape(playground, { x: 11.8, y: 3.77 }), 'shelter spot not inside Pausenplatz').toBe(false);
    // Every label anchor of the seeded outlines lies inside its own shape.
    for (const s of shapes) {
      const at = s.labelAt ? { x: s.labelAt[0], y: s.labelAt[1] } : rectCenter(s);
      expect(pointInShape(s, at), `${s.id} label inside its shape`).toBe(true);
    }
  });

  it('replaces the first outlines on devices that already have them, but no shape moved by hand', () => {
    const hall = seedAreas().find((a) => a.id === 'arena-hall')!;
    const old = { ...hall, map: { layer: 'site', x: 5.62, y: 11.84, w: 2.94, h: 2.75 } };
    expect(renewedShape(old)).toEqual(hall.map);
    expect(renewedShape({ ...old, map: { ...old.map, x: 6 } })).toBeNull();
    expect(renewedShape(hall)).toBeNull();
    // the outline of version 0.7.1, without the link to the hall
    const arena = seedAreas().find((a) => a.id === 'arena-school')!;
    expect(renewedShape({ ...arena, map: { layer: 'site', x: 7.65, y: 12.52, w: 4.2, h: 4.86 } })).toEqual(arena.map);
  });

  it('adds custom areas below a parent with a unique id and the parent domain', async () => {
    const a = await addArea({ name: 'Room 204', parentId: 'second-floor', kind: 'room' });
    const b = await addArea({ name: 'Room 204', parentId: 'first-floor', kind: 'room' });
    expect(a).toMatchObject({ id: 'room-204', domain: 'interior', custom: true, parentId: 'second-floor' });
    expect(b.id).toBe('room-204-2');
    const rows = areaRows(await listAreas());
    expect(rows.find((r) => r.area.id === 'room-204')!.depth).toBe(3);
  });

  it('deletes only unused custom areas', async () => {
    const session = await startSession();
    const room = await addArea({ name: 'Lab', parentId: 'interior', kind: 'room' });
    const photo = await addPhoto({
      sessionId: session.id,
      areaId: room.id,
      bytes: randomBytes(50, 1),
      declaredMime: 'image/jpeg',
      mode: 'live',
      sample: DEVICE_SAMPLE,
      capturedAt: '2026-12-17T13:00:00.000Z',
    });
    await expect(deleteArea('playground')).rejects.toMatchObject({ code: 'area_protected' });
    await expect(deleteArea(room.id)).rejects.toMatchObject({ code: 'area_in_use' });
    await deletePhoto(photo.id);
    await deleteArea(room.id);
    expect(await getArea(room.id)).toBeUndefined();
  });

  it('moves an area to scanning with its first photo but leaves pipeline states alone', async () => {
    const session = await startSession();
    await updateArea('playground', { status: 'stage1_draft_ready' });
    const base = { sessionId: session.id, declaredMime: 'image/jpeg', mode: 'live' as const, sample: DEVICE_SAMPLE };
    await addPhoto({ ...base, areaId: 'turnhalle', bytes: randomBytes(50, 1), capturedAt: '2026-12-17T13:00:00.000Z' });
    await addPhoto({ ...base, areaId: 'playground', bytes: randomBytes(50, 2), capturedAt: '2026-12-17T13:01:00.000Z' });
    expect((await getArea('turnhalle'))!.status).toBe('scanning');
    expect((await getArea('playground'))!.status).toBe('stage1_draft_ready');
    expect(await photoCountsByArea()).toEqual({ turnhalle: 1, playground: 1 });
  });
});

describe('sessions', () => {
  beforeEach(resetDb);

  it('numbers sessions and allows one running session at a time', async () => {
    expect(await nextSessionDefaults()).toEqual({ dayNumber: 1, name: 'School_Scan_Day_001' });
    const first = await startSession();
    expect(first.name).toBe('School_Scan_Day_001');
    expect(first.endedAt).toBeNull();
    await expect(startSession()).rejects.toMatchObject({ code: 'session_active' });
    await endSession(first.id);
    expect(await getActiveSession()).toBeNull();
    const second = await startSession();
    expect(second).toMatchObject({ name: 'School_Scan_Day_002', dayNumber: 2 });
  });

  it('forgets the chosen area when a session ends', async () => {
    const session = await startSession();
    await setActiveAreaId('turnhalle');
    expect(await getActiveAreaId()).toBe('turnhalle');
    await endSession(session.id);
    expect(await getActiveAreaId()).toBeNull();
  });

  it('validates edited names', async () => {
    const s = await startSession();
    await expect(updateSession(s.id, { name: 'has space' })).rejects.toBeInstanceOf(DataError);
    await endSession(s.id);
    const other = await startSession('Roof_only');
    await expect(updateSession(other.id, { name: s.name })).rejects.toMatchObject({ code: 'name_taken' });
    expect((await updateSession(other.id, { name: 'Roof-only_2' })).name).toBe('Roof-only_2');
  });

  it('deleting a session removes its photos and detaches measurements', async () => {
    const s = await startSession();
    const photo = await addPhoto({
      sessionId: s.id,
      areaId: 'turnhalle',
      bytes: randomBytes(50, 1),
      declaredMime: 'image/jpeg',
      mode: 'live',
      sample: DEVICE_SAMPLE,
      capturedAt: '2026-12-17T13:00:00.000Z',
    });
    await addMeasurement({
      sessionId: s.id,
      areaId: 'turnhalle',
      objectLabel: 'chimney',
      quantity: 'height',
      value: 1.2,
      unit: 'm',
      notes: '',
      photoId: photo.id,
    });
    await deleteSession(s.id);
    expect(await listPhotos()).toHaveLength(0);
    expect(await listMeasurements()).toMatchObject([{ sessionId: null, photoId: null, value: 1.2 }]);
  });

  it('delete all leaves a freshly seeded database', async () => {
    const s = await startSession();
    await addArea({ name: 'Lab', parentId: 'interior', kind: 'room' });
    await endSession(s.id);
    await deleteAllData();
    expect(await listAreas()).toHaveLength(14);
    expect(await getActiveSession()).toBeNull();
    expect(await nextSessionDefaults()).toEqual({ dayNumber: 1, name: 'School_Scan_Day_001' });
  });
});

describe('what to photograph next', () => {
  const area = (id: string, status: Area['status'], parentId = 'exterior'): Area => ({
    id,
    name: id,
    domain: 'exterior',
    kind: 'custom',
    parentId,
    status,
    custom: true,
    notes: '',
    map: null,
  });

  it('orders by urgency, then started areas before untouched ones, and skips what the pipeline owns', () => {
    const areas = [
      area('school', 'not_started', ''),
      area('exterior', 'not_started', 'school'),
      area('a-done', 'complete'),
      area('b-draft', 'stage1_draft_ready'),
      area('c-scanning-many', 'scanning'),
      area('d-scanning-few', 'scanning'),
      area('e-empty', 'not_started'),
      area('f-flagged', 'needs_scanning'),
      area('g-fix', 'needs_corrections'),
    ];
    const next = recommendNext(areas, { 'c-scanning-many': 40, 'd-scanning-few': 3, 'f-flagged': 12 });
    expect(next).toEqual([
      { areaId: 'f-flagged', reason: 'needs_scanning', photoCount: 12 },
      { areaId: 'g-fix', reason: 'needs_corrections', photoCount: 0 },
      { areaId: 'd-scanning-few', reason: 'few_photos', photoCount: 3 },
      { areaId: 'e-empty', reason: 'no_photos', photoCount: 0 },
    ]);
    expect(recommendNext(areas, {}, 1)).toHaveLength(1);
  });

  it('summarises statuses without the structural nodes', () => {
    const areas = [area('school', 'not_started', ''), area('x', 'complete'), area('y', 'not_started')];
    const counts = statusCounts(areas);
    expect(Object.keys(counts)).toEqual([...AREA_STATUSES]);
    expect(counts.complete).toBe(1);
    expect(counts.not_started).toBe(1);
    expect(overallProgress(areas)).toBeCloseTo(0.5, 6);
    expect(overallProgress([])).toBe(0);
  });
});

describe('versions', () => {
  it('reports the package version in archives', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
    expect(APP_VERSION).toBe(pkg.version);
  });
});

describe('texts', () => {
  it('names every built-in area and layer in English exactly as seeded, so they can be translated', () => {
    for (const area of seedAreas()) {
      expect(en[`area.${area.id}` as MessageKey], area.id).toBe(area.name);
      expect(displaySeededName('de', 'area', area)).toBe(de[`area.${area.id}` as MessageKey]);
    }
    for (const layer of seedLayers()) {
      expect(en[`layer.${layer.id}` as MessageKey], layer.id).toBe(layer.name);
    }
    expect(displaySeededName('de', 'area', { id: 'turnhalle', name: 'Turnhalle', custom: false })).toBe('Turnhalle');
    // A renamed built-in area and a user-created one are shown as typed.
    expect(displaySeededName('de', 'area', { id: 'turnhalle', name: 'Flat roof', custom: false })).toBe('Flat roof');
    expect(displaySeededName('de', 'area', { id: 'turnhalle', name: 'Turnhalle', custom: true })).toBe('Turnhalle');
  });

  it('uses the same placeholders in German as in English', () => {
    const placeholders = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();
    for (const key of Object.keys(en) as MessageKey[]) {
      expect(placeholders(de[key]), key).toEqual(placeholders(en[key]));
    }
  });

  it('fills in parameters and falls back to English for other languages', () => {
    expect(translate('en', 'common.photoCount', { n: 3 })).toBe('3 photos');
    expect(translate('de', 'common.photoCount', { n: 3 })).toBe('3 Fotos');
    expect(resolveLang('auto', 'de-CH')).toBe('de');
    expect(resolveLang('auto', 'fr-CH')).toBe('en');
    expect(resolveLang('en', 'de-CH')).toBe('en');
  });
});
