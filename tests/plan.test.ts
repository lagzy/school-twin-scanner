import { beforeEach, describe, expect, it } from 'vitest';
import { unzipSync } from 'fflate';
import { addPhoto, getArea, listAreas, listPhotos, startSession, updateArea } from '../src/lib/db';
import { buildPart, planExport } from '../src/lib/exportZip';
import { importArchive } from '../src/lib/importZip';
import { getPlan, importPlan, parsePlan, planView, stairLines, type SchoolPlan } from '../src/lib/plan';
import { bytesOf, DEVICE_SAMPLE, fakeJpeg, resetDb } from './helpers';

/** An invented house; real plans never come into this repository. */
function plan(): SchoolPlan {
  const room = { buildingId: 'house', measured: false, tags: [], notes: '' };
  return {
    format: 'school-twin-plan',
    version: 1,
    updatedAt: '2026-01-02T10:00:00.000Z',
    buildings: [{ id: 'house', name: 'House', footprint: [[0, 0], [10, 10], [5, 15], [-5, 5]], storeyHeightM: 3.2, entranceSteps: 0 }],
    rooms: [
      { ...room, areaId: 'house-eg-hall', level: 0, kind: 'hallway', name: 'Hall', outline: [[0, 0], [10, 10], [9, 11], [-1, 1]] },
      { ...room, areaId: 'house-1og-room-7', level: 1, kind: 'room', name: 'Room 7', outline: [[0, 0], [4, 4], [2, 6], [-2, 2]], tags: ['Piano'] },
    ],
    doors: [{ id: 'd1', buildingId: 'house', level: 0, kind: 'entrance', at: [5, 5], direction: [0.7071, 0.7071], widthM: 1.8 }],
    stairs: [{ id: 's1', buildingId: 'house', level: 0, at: [2, 3], direction: [0.7071, 0.7071], widthM: 2, lengthM: 4, form: 'return', turn: 'left', rise: 'storey', steps: null }],
    labels: [],
  };
}
const asFile = (value: unknown): Blob => new Blob([JSON.stringify(value)], { type: 'application/json' });

beforeEach(resetDb);

describe('interior plan', () => {
  it('reads plans without stairs and refuses broken ones', () => {
    const { stairs, ...before } = plan();
    expect(parsePlan(before).stairs).toBeUndefined();
    expect(() => parsePlan({ ...before, stairs: [{ ...stairs![0], direction: null }] })).toThrow(/s1/);
  });

  it('turns the arrow of a half-turn flight to the side it is drawn for', () => {
    const up = { ...plan().stairs![0]!, at: [0, 0] as [number, number], direction: [0, 1] as [number, number] };
    const end = (turn: 'left' | 'right'): number => stairLines({ ...up, turn }).arrow.at(-1)![0];
    expect(end('left')).toBeLessThan(0);      // walking north, left is west
    expect(end('right')).toBeGreaterThan(0);
  });

  it('turns rooms into areas and replaces the generic interior areas', async () => {
    const result = await importArchive(asFile(plan()));
    expect(result).toMatchObject({ kind: 'plan', rooms: 2, doors: 1, areasAdded: 2, noLongerDrawn: [] });
    expect(await getArea('house-1og-room-7')).toMatchObject({
      name: 'Room 7, 1. OG', domain: 'interior', kind: 'room', parentId: 'house-innen', notes: 'Piano', status: 'not_started',
    });
    expect(await getArea('house-innen')).toMatchObject({ parentId: 'interior', kind: 'building' });
    expect(await getArea('classrooms')).toBeUndefined();
    expect((await listAreas()).filter((a) => a.domain === 'exterior').length).toBeGreaterThan(5);
  });

  it('keeps status, notes and used areas when a new plan comes', async () => {
    await updateArea('hallways', { notes: 'mine' });
    await importPlan(plan());
    await updateArea('house-1og-room-7', { status: 'scanning', notes: 'my note' });
    const next = plan();
    next.rooms[1]!.name = 'Room 8';
    next.rooms.shift();
    const result = await importPlan(next);
    expect(result).toMatchObject({ areasAdded: 0, areasUpdated: 1, noLongerDrawn: ['Hall'] });
    expect(await getArea('house-1og-room-7')).toMatchObject({ name: 'Room 8, 1. OG', status: 'scanning', notes: 'my note' });
    expect(await getArea('house-eg-hall')).toBeDefined();
    expect(await getArea('hallways')).toBeDefined();
  });

  it('travels with every export and comes back on another device', async () => {
    await importPlan(plan());
    const session = await startSession();
    await addPhoto({
      sessionId: session.id, areaId: 'house-1og-room-7', bytes: fakeJpeg(640, 480, 5_000, 1), declaredMime: 'image/jpeg',
      mode: 'library', sample: DEVICE_SAMPLE, capturedAt: '2026-01-02T11:00:00.000Z',
    });
    const { blob } = await buildPart(await planExport({ sessionId: session.id, mode: 'original', maxPartBytes: 0 }), 1);
    const files = unzipSync(await bytesOf(blob));
    expect(JSON.parse(new TextDecoder().decode(files[`${session.name}/metadata/plan.json`]))).toEqual(plan());
    await resetDb();
    await importArchive(blob);
    expect(await getPlan()).toEqual(plan());
    expect(await listPhotos({ areaId: 'house-1og-room-7' })).toHaveLength(1);
  });

  it('refuses foreign and broken files without storing anything', async () => {
    await expect(importArchive(asFile({ format: 'other' }))).rejects.toMatchObject({ code: 'not_scan_archive' });
    const broken = plan();
    broken.rooms[0]!.outline = [[0, 0]];
    await expect(importArchive(asFile(broken))).rejects.toMatchObject({ code: 'invalid_record' });
    expect(() => parsePlan({ ...plan(), rooms: [plan().rooms[0], plan().rooms[0]] })).toThrow();
    expect(await getPlan()).toBeNull();
  });

  it('draws the longest wall level and does not mirror the house', () => {
    const view = planView(plan().buildings[0]!.footprint);
    const [a, b, c] = [view([0, 0]), view([10, 10]), view([5, 15])];
    expect(a[1]).toBeCloseTo(b[1], 6);
    expect(b[0]).toBeGreaterThan(a[0]);
    expect(c[1]).toBeLessThan(b[1]);
  });
});
