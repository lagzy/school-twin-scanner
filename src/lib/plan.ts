/**
 * The interior plan (docs/SCAN_FORMAT.md §5): rooms, doors and notes per building and floor, drawn in the
 * separate plan drawing page and loaded as a file. It lives only on the device and in scan archives; this
 * repository never contains one.
 */
import { emitChange, getDb, kvGet } from './db';
import { fromUtf8, blobBytes } from './hash';
import { AREA_KINDS, type Area, type AreaKind } from './types';
import { ArchiveError, isValidAreaId } from './validation';

export const PLAN_FORMAT = 'school-twin-plan';
export const PLAN_PATH = 'metadata/plan.json';
const PLAN_KEY = 'interiorPlan';

export type Point = [number, number];

export interface PlanBuilding {
  id: string;
  name: string;
  footprint: Point[];
  /** Inner courtyards. */
  holes?: Point[][];
  storeyHeightM: number;
  entranceSteps: number;
}
export interface PlanRoom {
  areaId: string;
  buildingId: string;
  level: number;
  kind: AreaKind;
  name: string;
  outline: Point[];
  measured: boolean;
  /** Floor above (or below) the floor of its storey, in steps. */
  stepsUp?: number;
  tags: string[];
  notes: string;
}
export interface PlanDoor {
  id: string;
  buildingId: string;
  level: number;
  kind: 'door' | 'entrance' | 'passage';
  at: Point;
  direction: Point;
  widthM: number;
}
export interface PlanStairs {
  id: string;
  buildingId: string;
  level: number;
  /** Middle of the lowest step. */
  at: Point;
  /** Unit vector, the way up. */
  direction: Point;
  widthM: number;
  lengthM: number;
  form: 'straight' | 'return';
  turn: 'left' | 'right';
  rise: 'storey' | 'steps';
  steps: number | null;
}
export interface PlanLabel {
  id: string;
  buildingId: string;
  level: number;
  at: Point;
  text: string;
}
export interface SchoolPlan {
  format: typeof PLAN_FORMAT;
  version: 1;
  updatedAt: string;
  buildings: PlanBuilding[];
  rooms: PlanRoom[];
  doors: PlanDoor[];
  /** Missing in plans drawn before stairs existed. */
  stairs?: PlanStairs[];
  labels: PlanLabel[];
}

export interface PlanImportResult {
  kind: 'plan';
  rooms: number;
  doors: number;
  areasAdded: number;
  areasUpdated: number;
  /** Areas of an earlier plan that this one no longer shows. They stay, with their photos. */
  noLongerDrawn: string[];
}

const bad = (what: string): never => {
  throw new ArchiveError('invalid_record', `Invalid plan: ${what}.`, 'plan');
};
const isPoint = (v: unknown): v is Point =>
  Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === 'number' && Number.isFinite(n));
const isRing = (v: unknown): v is Point[] => Array.isArray(v) && v.length >= 3 && v.every(isPoint);
const isText = (v: unknown): v is string => typeof v === 'string';
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function parsePlan(value: unknown): SchoolPlan {
  const plan = value as SchoolPlan | null;
  if (typeof plan !== 'object' || plan === null || plan.format !== PLAN_FORMAT) {
    throw new ArchiveError('not_scan_archive', 'This file is not an interior plan.');
  }
  if (plan.version !== 1) {
    throw new ArchiveError('unsupported_version', `Unsupported plan version ${String(plan.version)}.`, String(plan.version));
  }
  if (!isText(plan.updatedAt)) bad('updatedAt is missing');
  for (const key of ['buildings', 'rooms', 'doors', 'labels'] as const) {
    if (!Array.isArray(plan[key]) || plan[key].some((o) => typeof o !== 'object' || o === null)) bad(`${key} must be a list`);
  }
  const buildings = new Set<string>();
  for (const b of plan.buildings) {
    if (!isText(b.id) || !isValidAreaId(b.id) || !isText(b.name) || !isRing(b.footprint) || !(b.holes ?? []).every(isRing)) bad(`building "${String(b.id)}"`);
    buildings.add(b.id);
  }
  const rooms = new Set<string>();
  for (const r of plan.rooms) {
    const ok =
      isText(r.areaId) && isValidAreaId(r.areaId) && !rooms.has(r.areaId) && buildings.has(r.buildingId) &&
      Number.isInteger(r.level) && AREA_KINDS.includes(r.kind) && isText(r.name) && isRing(r.outline) &&
      Array.isArray(r.tags) && r.tags.every(isText) && isText(r.notes);
    if (!ok) bad(`room "${String(r.areaId)}"`);
    rooms.add(r.areaId);
  }
  for (const d of plan.doors) {
    if (!buildings.has(d.buildingId) || !Number.isInteger(d.level) || !isPoint(d.at) || !isPoint(d.direction) || !isNumber(d.widthM)) {
      bad(`door "${String(d.id)}"`);
    }
  }
  for (const s of plan.stairs ?? []) {
    if (!buildings.has(s.buildingId) || !Number.isInteger(s.level) || !isPoint(s.at) || !isPoint(s.direction) || !isNumber(s.widthM) || !isNumber(s.lengthM)) {
      bad(`stairs "${String(s.id)}"`);
    }
  }
  for (const l of plan.labels) {
    if (!buildings.has(l.buildingId) || !Number.isInteger(l.level) || !isPoint(l.at) || !isText(l.text)) bad(`label "${String(l.id)}"`);
  }
  return plan;
}

export async function getPlan(): Promise<SchoolPlan | null> {
  return (await kvGet<SchoolPlan>(PLAN_KEY)) ?? null;
}

/** Floor names as people say them here: 2. OG, 1. OG, EG, UG, 2. UG. */
export function floorName(level: number): string {
  if (level === 0) return 'EG';
  if (level > 0) return `${level}. OG`;
  return level === -1 ? 'UG' : `${-level}. UG`;
}

export const buildingNodeId = (buildingId: string): string => `${buildingId}-innen`;

/** Built-in interior areas that rooms of a plan replace. */
export const GENERIC_INTERIOR_IDS: readonly string[] = [
  'ground-floor', 'first-floor', 'second-floor', 'classrooms', 'hallways', 'staircases',
];

/** Stores the plan and turns its rooms into areas. Photos, status and own notes of an area stay. */
export async function importPlan(plan: SchoolPlan): Promise<PlanImportResult> {
  const db = await getDb();
  const tx = db.transaction(['areas', 'photos', 'measurements', 'corrections', 'kv'], 'readwrite');
  const areas = tx.objectStore('areas');
  const kv = tx.objectStore('kv');
  const before = (await kv.get(PLAN_KEY)) as SchoolPlan | undefined;
  const result: PlanImportResult = {
    kind: 'plan', rooms: plan.rooms.length, doors: plan.doors.length, areasAdded: 0, areasUpdated: 0, noLongerDrawn: [],
  };

  const put = async (area: Pick<Area, 'id' | 'name' | 'kind' | 'parentId'>, notes: string, count: boolean): Promise<void> => {
    const local = await areas.get(area.id);
    if (local) {
      const next: Area = { ...local, ...area, notes: local.notes || notes };
      if (count && JSON.stringify(next) !== JSON.stringify(local)) result.areasUpdated++;
      await areas.put(next);
    } else {
      await areas.add({ ...area, domain: 'interior', status: 'not_started', custom: true, notes, map: null });
      if (count) result.areasAdded++;
    }
  };
  for (const b of plan.buildings) {
    if (plan.rooms.some((r) => r.buildingId === b.id)) {
      await put({ id: buildingNodeId(b.id), name: `${b.name} innen`, kind: 'building', parentId: 'interior' }, '', false);
    }
  }
  for (const r of plan.rooms) {
    const notes = [r.tags.join(', '), r.notes].filter(Boolean).join('. ');
    await put({ id: r.areaId, name: `${r.name}, ${floorName(r.level)}`, kind: r.kind, parentId: buildingNodeId(r.buildingId) }, notes, true);
  }
  const drawn = new Set(plan.rooms.map((r) => r.areaId));
  for (const old of before?.rooms ?? []) {
    if (!drawn.has(old.areaId) && (await areas.get(old.areaId))) result.noLongerDrawn.push(old.name);
  }

  // The generic interior areas would only be a second, wrong place for the same photos.
  const all = await areas.getAll();
  const corrections = await tx.objectStore('corrections').getAll();
  for (const id of GENERIC_INTERIOR_IDS) {
    const area = all.find((a) => a.id === id);
    if (!area || area.status !== 'not_started' || area.notes || all.some((a) => a.parentId === id)) continue;
    const used =
      (await tx.objectStore('photos').index('areaId').count(id)) +
      (await tx.objectStore('measurements').index('areaId').count(id)) +
      corrections.filter((c) => c.areaId === id).length;
    if (used === 0) await areas.delete(id);
  }
  await kv.put(plan, PLAN_KEY);
  await tx.done;
  emitChange();
  return result;
}

export async function importPlanFile(file: Blob): Promise<PlanImportResult> {
  let value: unknown;
  try {
    value = JSON.parse(fromUtf8(await blobBytes(file)));
  } catch {
    throw new ArchiveError('invalid_json', 'The file is not valid JSON.', 'plan');
  }
  return importPlan(parsePlan(value));
}

/* ---------- drawing ---------- */

/** Corners of a flight: lowest step left and right, far end right and left; then the arrow that points up. */
export function stairLines(s: PlanStairs): { corners: Point[]; arrow: Point[] } {
  const [dx, dy] = s.direction;
  const at = (up: number, right: number): Point => [s.at[0] + dx * up + dy * right, s.at[1] + dy * up - dx * right];
  const half = s.widthM / 2;
  const side = (s.turn === 'left' ? half : -half) / 2;
  const top = s.lengthM - half / 2;
  return {
    corners: [at(0, -half), at(0, half), at(s.lengthM, half), at(s.lengthM, -half)],
    arrow: s.form === 'return' ? [at(0.1, side), at(top, side), at(top, -side), at(0.3, -side)] : [at(0.1, 0), at(s.lengthM - 0.1, 0)],
  };
}

/** Maps site metres (x east, y north) to a drawing (y down) in which the longest wall lies level. */
export function planView(footprint: readonly Point[]): (p: Point) => Point {
  let longest = 0;
  let angle = 0;
  footprint.forEach((p, i) => {
    const q = footprint[(i + 1) % footprint.length]!;
    const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (length > longest) {
      longest = length;
      angle = Math.atan((q[1] - p[1]) / (q[0] - p[0] || 1e-9));
    }
  });
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return ([x, y]) => [x * c + y * s, x * s - y * c];
}

export function boundsOf(points: readonly Point[]): { x: number; y: number; w: number; h: number } {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
