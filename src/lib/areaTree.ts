import { seedAreas } from './seed';
import type { Area } from './types';

export interface AreaRow {
  area: Area;
  depth: number;
}

const SEED_ORDER = new Map(seedAreas().map((a, i) => [a.id, i]));

/** Seeded areas keep their given order, areas added later follow by name. */
function compare(a: Area, b: Area): number {
  const ai = SEED_ORDER.get(a.id);
  const bi = SEED_ORDER.get(b.id);
  if (ai !== undefined && bi !== undefined) return ai - bi;
  if (ai !== undefined) return -1;
  if (bi !== undefined) return 1;
  return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
}

/**
 * Depth-first rows of the area tree. An area whose parent is unknown (possible after a
 * progress pack) is listed at the top level rather than dropped.
 */
export function areaRows(areas: readonly Area[]): AreaRow[] {
  const ids = new Set(areas.map((a) => a.id));
  const children = new Map<string | null, Area[]>();
  for (const a of areas) {
    const parent = a.parentId !== null && ids.has(a.parentId) ? a.parentId : null;
    const list = children.get(parent) ?? [];
    list.push(a);
    children.set(parent, list);
  }
  const rows: AreaRow[] = [];
  const seen = new Set<string>();
  const walk = (parent: string | null, depth: number): void => {
    for (const area of (children.get(parent) ?? []).sort(compare)) {
      if (seen.has(area.id)) continue;
      seen.add(area.id);
      rows.push({ area, depth });
      walk(area.id, depth + 1);
    }
  };
  walk(null, 0);
  // Areas caught in a parent cycle never hang off the top level; list them anyway.
  for (const area of areas) {
    if (!seen.has(area.id)) rows.push({ area, depth: 0 });
  }
  return rows;
}
