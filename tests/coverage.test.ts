import { describe, expect, it } from 'vitest';
import {
  coverageFraction,
  heatColor,
  normalizeDegrees,
  photoTarget,
  pointInRect,
  rectCenter,
  rectCorners,
  rectsOverlap,
} from '../src/lib/coverage';
import type { MapRect } from '../src/lib/types';
import { parseArea } from '../src/lib/validation';

describe('coverage heat map', () => {
  it('uses the pipeline photo targets per kind of area', () => {
    expect(photoTarget('building')).toBe(40);
    expect(photoTarget('outdoor')).toBe(30);
    expect(photoTarget('roof')).toBe(15);
    expect(photoTarget('custom')).toBe(20);
  });

  it('computes the coverage fraction clamped to 0..1', () => {
    expect(coverageFraction(0, 'building')).toBe(0);
    expect(coverageFraction(-3, 'building')).toBe(0);
    expect(coverageFraction(20, 'building')).toBe(0.5);
    expect(coverageFraction(40, 'building')).toBe(1);
    expect(coverageFraction(500, 'building')).toBe(1);
    expect(coverageFraction(15, 'roof')).toBe(1);
  });

  it('maps no photos to grey, few to red-orange, half to yellow and enough to green', () => {
    const hue = (css: string): number => Number(/hsl\((\d+)/.exec(css)![1]);
    expect(heatColor(0)).toContain('hsl(210');
    expect(hue(heatColor(0.1))).toBeLessThan(40);
    const half = hue(heatColor(0.5));
    expect(half).toBeGreaterThan(50);
    expect(half).toBeLessThan(90);
    expect(hue(heatColor(1))).toBe(120);
  });
});

describe('rotated map rectangles', () => {
  const plain: MapRect = { layer: 'site', x: 2, y: 3, w: 4, h: 2 };
  const diamond: MapRect = { layer: 'site', x: 3, y: 2, w: 2, h: 2, rot: 45 };

  it('computes centre and corners of a rotated rectangle', () => {
    expect(rectCenter(plain)).toEqual({ x: 4, y: 4 });
    const corners = rectCorners(diamond);
    expect(corners).toHaveLength(4);
    // A 45° rotated square has its corners on the axes through its centre (4, 3).
    const xs = corners.map((c) => c.x).sort((a, b) => a - b);
    expect(xs[0]).toBeCloseTo(4 - Math.SQRT2, 6);
    expect(xs[3]).toBeCloseTo(4 + Math.SQRT2, 6);
  });

  it('tests point-in-rectangle with rotation', () => {
    expect(pointInRect(diamond, { x: 4, y: 3 })).toBe(true);
    expect(pointInRect(diamond, { x: 3.05, y: 2.05 })).toBe(false); // corner of the axis-aligned box, outside the diamond
    expect(pointInRect(plain, { x: 3, y: 4 })).toBe(true);
    expect(pointInRect(plain, { x: 7, y: 4 })).toBe(false);
  });

  it('detects overlap of rotated rectangles by separating axes', () => {
    const a: MapRect = { layer: 'site', x: 0, y: 0, w: 4, h: 4 };
    const near: MapRect = { layer: 'site', x: 4, y: 4, w: 2, h: 2, rot: 45 }; // bounding boxes touch, shapes do not
    const over: MapRect = { layer: 'site', x: 3, y: 3, w: 2, h: 2, rot: 45 };
    expect(rectsOverlap(a, near)).toBe(false);
    expect(rectsOverlap(a, over)).toBe(true);
    expect(rectsOverlap(a, { layer: 'site', x: 10, y: 10, w: 2, h: 2 })).toBe(false);
  });

  it('normalises angles to (-180, 180]', () => {
    expect(normalizeDegrees(190)).toBe(-170);
    expect(normalizeDegrees(-180)).toBe(180);
    expect(normalizeDegrees(360)).toBe(0);
    expect(normalizeDegrees(-53)).toBe(-53);
    expect(normalizeDegrees(10.04)).toBe(10);
  });

  it('accepts an optional rotation in area validation and keeps archives without it valid', () => {
    const base = {
      id: 'arena-school',
      name: 'Schulhaus Arena',
      domain: 'exterior',
      kind: 'building',
      parentId: 'exterior',
      status: 'not_started',
      custom: false,
      notes: '',
    };
    expect(parseArea({ ...base, map: { layer: 'site', x: 1, y: 2, w: 3, h: 4 } }).map).toEqual({
      layer: 'site',
      x: 1,
      y: 2,
      w: 3,
      h: 4,
    });
    expect(parseArea({ ...base, map: { layer: 'site', x: 1, y: 2, w: 3, h: 4, rot: -30 } }).map?.rot).toBe(-30);
    expect(() => parseArea({ ...base, map: { layer: 'site', x: 1, y: 2, w: 3, h: 4, rot: 'left' } })).toThrow();
  });
});
