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

/** The outline rings of a shape in grid units: its polygon points, else the rectangle's corners. */
export function shapeRings(r: MapRect): Point[][] {
  if (r.points) return r.points.map((ring) => ring.map(([x, y]) => ({ x, y })));
  return [rectCorners(r)];
}

/** True when point p lies inside the shape (polygon rings, else rectangle). */
export function pointInShape(r: MapRect, p: Point): boolean {
  if (r.points) return r.points.some((ring) => pointInRing(ring.map(([x, y]) => ({ x, y })), p));
  return pointInRect(r, p);
}

/** Even-odd test: true when p lies inside the ring (points on the boundary are unspecified). */
export function pointInRing(ring: Point[], p: Point): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function onSegment(a: Point, b: Point, p: Point): boolean {
  const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  if (Math.abs(cross) > 1e-6) return false;
  return (
    p.x >= Math.min(a.x, b.x) - 1e-6 &&
    p.x <= Math.max(a.x, b.x) + 1e-6 &&
    p.y >= Math.min(a.y, b.y) - 1e-6 &&
    p.y <= Math.max(a.y, b.y) + 1e-6
  );
}

function pointStrictlyInside(ring: Point[], p: Point): boolean {
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    if (onSegment(ring[j]!, ring[i]!, p)) return false;
  }
  return pointInRing(ring, p);
}

function orient(a: Point, b: Point, c: Point): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

/** True when the two segments cross at interior points (touching at ends or collinear does not count). */
function segmentsCrossProperly(a1: Point, a2: Point, b1: Point, b2: Point): boolean {
  const d1 = orient(b1, b2, a1);
  const d2 = orient(b1, b2, a2);
  const d3 = orient(a1, a2, b1);
  const d4 = orient(a1, a2, b2);
  return d1 * d2 < -1e-9 && d3 * d4 < -1e-9;
}

/**
 * True when the interiors of the two shapes overlap. Shapes that only touch along an edge
 * or at a corner (as the seeded building outlines do) are not overlapping.
 */
export function shapesOverlap(a: MapRect, b: MapRect): boolean {
  for (const ra of shapeRings(a)) {
    for (const rb of shapeRings(b)) {
      if (ra.some((p) => pointStrictlyInside(rb, p))) return true;
      if (rb.some((p) => pointStrictlyInside(ra, p))) return true;
      for (let i = 0; i < ra.length; i++) {
        const a1 = ra[i]!;
        const a2 = ra[(i + 1) % ra.length]!;
        for (let j = 0; j < rb.length; j++) {
          if (segmentsCrossProperly(a1, a2, rb[j]!, rb[(j + 1) % rb.length]!)) return true;
        }
      }
    }
  }
  return false;
}

/** Normalises an angle in degrees to (-180, 180]. */
export function normalizeDegrees(deg: number): number {
  let d = deg % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return Math.round(d * 10) / 10;
}
