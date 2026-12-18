import type { AreaKind, MapRect } from './types';

/**
 * Photos that count as "enough" for an area of this kind. Same numbers as the pipeline's
 * status thresholds (pipeline/config.json, status.min_photos), so the heat map in the app
 * and the pipeline agree on when an area is ready.
 */
export const PHOTO_TARGETS: Record<AreaKind, number> = {
  site: 30,
  building: 40,
  outdoor: 30,
  roof: 15,
  floor: 40,
  room: 20,
  hallway: 15,
  staircase: 15,
  custom: 20,
};

export function photoTarget(kind: AreaKind): number {
  return PHOTO_TARGETS[kind] ?? PHOTO_TARGETS.custom;
}

/** 0..1: usable photos against the target of this kind of area. */
export function coverageFraction(count: number, kind: AreaKind): number {
  const target = photoTarget(kind);
  if (!Number.isFinite(count) || count <= 0) return 0;
  return Math.min(1, count / target);
}

/**
 * Heat-map fill colour for a coverage fraction 0..1: grey (no photos) -> red-orange (few) ->
 * yellow (about half) -> green (enough). Lightness stays high enough for the dark labels.
 */
export function heatColor(fraction: number): string {
  const f = Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0;
  if (f <= 0) return 'hsl(210 8% 55%)';
  const hue = Math.round(12 + 108 * f);
  const light = Math.round(62 - 6 * f);
  return `hsl(${hue} 82% ${light}%)`;
}

export interface Point {
  x: number;
  y: number;
}

export function rectCenter(r: { x: number; y: number; w: number; h: number }): Point {
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

/** The four corners of a (possibly rotated) rectangle in map units, clockwise from top-left. */
export function rectCorners(r: MapRect): Point[] {
  const { x: cx, y: cy } = rectCenter(r);
  const a = ((r.rot ?? 0) * Math.PI) / 180;
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  const hw = r.w / 2;
  const hh = r.h / 2;
  const local: Array<[number, number]> = [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ];
  return local.map(([u, v]) => ({ x: cx + u * ca - v * sa, y: cy + u * sa + v * ca }));
}

/** True when point p lies inside the (possibly rotated) rectangle r. */
export function pointInRect(r: MapRect, p: Point): boolean {
  const { x: cx, y: cy } = rectCenter(r);
  const a = (-(r.rot ?? 0) * Math.PI) / 180;
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  const u = (p.x - cx) * ca - (p.y - cy) * sa;
  const v = (p.x - cx) * sa + (p.y - cy) * ca;
  return Math.abs(u) <= r.w / 2 && Math.abs(v) <= r.h / 2;
}

/** Separating-axis test for two (possibly rotated) rectangles: true when they overlap in area. */
export function rectsOverlap(a: MapRect, b: MapRect): boolean {
  const pa = rectCorners(a);
  const pb = rectCorners(b);
  for (const poly of [pa, pb]) {
    for (let i = 0; i < 4; i++) {
      const p1 = poly[i]!;
      const p2 = poly[(i + 1) % 4]!;
      const nx = -(p2.y - p1.y);
      const ny = p2.x - p1.x;
      const aa = pa.map((p) => p.x * nx + p.y * ny);
      const bb = pb.map((p) => p.x * nx + p.y * ny);
      if (Math.max(...aa) <= Math.min(...bb) || Math.max(...bb) <= Math.min(...aa)) return false;
    }
  }
  return true;
}

/** Normalises an angle in degrees to (-180, 180]. */
export function normalizeDegrees(deg: number): number {
  let d = deg % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return Math.round(d * 10) / 10;
}
