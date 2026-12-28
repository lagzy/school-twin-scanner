import type { Area, AreaDomain, AreaKind, MapLayer, MapRect } from './types';

/**
 * Map grid (units, not metres). Landscape with the aspect of an aerial photo of the site
 * (about 910 x 622), so an aerial image picked as layer background fits without distortion
 * and the seeded rectangles sit on the real buildings.
 */
export const MAP_GRID = { width: 20, height: 22 } as const;

/**
 * Bundled aerial photos per layer: the swisstopo SWISSIMAGE tile of the school grounds
 * (1000x1100 px, 0.203 m/px, open government data, attribution required). The seeded shapes
 * below were placed on this photo. A custom background chosen by the user replaces it.
 */
export const BUILTIN_BACKGROUNDS: Record<string, { url: string; attribution: string }> = {
  site: { url: 'map/site-aerial.jpg', attribution: 'Luftbild © swisstopo (SWISSIMAGE)' },
};

/**
 * Short names for the map where the full area name does not fit a small shape. Only the
 * drawing uses them; the area keeps its full name everywhere else.
 */
export const MAP_SHORT_LABELS: Record<string, string> = {
  'arena-school': 'Schule Arena',
  'widmermatte-school': 'Widmermatte',
  'arena-hall': 'Saal Arena',
};

function area(
  id: string,
  name: string,
  domain: AreaDomain,
  kind: AreaKind,
  parentId: string | null,
  map: MapRect | null = null,
  notes = '',
): Area {
  return { id, name, domain, kind, parentId, status: 'not_started', custom: false, notes, map };
}

/** Bounding boxes of the outlines seeded by database versions 1 and 2. */
const OLD_SHAPES: Record<string, readonly (readonly number[])[]> = {
  turnhalle: [[8.26, 5.01, 5.26, 4.52]],
  'arena-school': [[8.05, 12.84, 4.0, 4.63], [7.65, 12.52, 4.2, 4.86]],
  'widmermatte-school': [[9.19, 9.61, 4.82, 5.99]],
  'arena-hall': [[5.62, 11.84, 2.94, 2.75]],
  playground: [[4.2, 7.71, 7.75, 7.08], [4.2, 7.08, 7.12, 7.62]],
};

/** The current outline for an area that still has an earlier seeded one, else null (moved by hand). */
export function renewedShape(area: Area): MapRect | null {
  const m = area.map;
  if (!m || m.rot || !OLD_SHAPES[area.id]?.some((box) => box.join() === [m.x, m.y, m.w, m.h].join())) return null;
  return seedAreas().find((a) => a.id === area.id)?.map ?? null;
}
/** Seeded tree: School > Exterior > {…} and School > Interior > {…}. */
export function seedAreas(): Area[] {
  return [
    area('school', 'School', 'exterior', 'site', null),
    area('exterior', 'Exterior', 'exterior', 'site', 'school'),
    // Outlines are the building edges of the bundled swisstopo aerial photo (surveyed roof
    // corners of swissBUILDINGS3D) in grid units (50 px per unit, north up). The Pausenplatz
    // is the open paved area between them. Shapes share edges
    // but do not overlap; x/y/w/h is the bounding box of each outline.
    area(
      'turnhalle',
      'Turnhalle',
      'exterior',
      'building',
      'exterior',
      // The gym hall only (VECTOR25 15211927). The separate "Unterstand" shelter next
      // to the parking (VECTOR25 15211846, GWR Schulstrasse 18.2, 2018) is not part of
      // the Turnhalle and is not mapped (Vlad does not scan it).
      {
        layer: 'site',
        x: 8.24,
        y: 4.55,
        w: 5.5,
        h: 4.57,
        labelAt: [11.0, 6.6],
        points: [
          [
            [10.28, 4.55],
            [11.96, 5.91],
            [13.12, 6.8],
            [13.3, 6.58],
            [13.74, 6.94],
            [12.09, 9.12],
            [11.25, 8.44],
            [10.69, 8.05],
            [10.25, 7.3],
            [9.79, 7.87],
            [9.97, 8.48],
            [8.24, 7.08],
          ],
        ],
      },
      'Nur aussen scannen (innen wird saniert).',
    ),
    area('arena-school', 'Schulhaus Arena', 'exterior', 'building', 'exterior', {
      layer: 'site',
      x: 7.61,
      y: 12.52,
      w: 4.24,
      h: 4.86,
      labelAt: [10.1, 15.7],
      points: [
        [
          [9.28, 12.66],
          [9.69, 12.99],
          [10.07, 12.52],
          [10.96, 13.24],
          [10.58, 13.71],
          [10.46, 13.91],
          [11.13, 14.45],
          [10.66, 15.2],
          [10.67, 15.46],
          [11.85, 16.43],
          [11.09, 17.38],
          [9.04, 15.75],
          [8.53, 15.45],
          [7.65, 14.7],
          [8.47, 13.68],
          [8.38, 13.61],
          [7.61, 12.99],
          [7.88, 12.65],
          [8.75, 13.33],
        ],
      ],
    }),
    area('widmermatte-school', 'Schulhaus Widmermatte', 'exterior', 'building', 'exterior', {
      layer: 'site',
      x: 8.98,
      y: 9.51,
      w: 4.68,
      h: 4.79,
      labelAt: [12.0, 11.1],
      points: [
        [
          [11.32, 9.51],
          [12.04, 10.08],
          [11.65, 10.58],
          [12.51, 11.27],
          [12.9, 10.78],
          [13.66, 11.38],
          [11.32, 14.3],
          [10.58, 13.71],
          [10.96, 13.24],
          [10.07, 12.52],
          [9.69, 12.99],
          [9.28, 12.66],
          [8.98, 12.42],
        ],
      ],
    }),
    area('arena-hall', 'Gemeindesaal Arena', 'exterior', 'building', 'exterior', {
      layer: 'site',
      x: 5.91,
      y: 12.31,
      w: 2.47,
      h: 2.24,
      points: [
        [
          [6.76, 12.31],
          [7.61, 12.99],
          [8.38, 13.61],
          [7.49, 14.55],
          [5.91, 13.36],
        ],
      ],
    }),
    // Open yard between the buildings, including the inner courtyard between the
    // Turnhalle and Widmermatte (shared edges with their footprints).
    area('playground', 'Pausenplatz', 'exterior', 'outdoor', 'exterior', {
      layer: 'site',
      x: 4.2,
      y: 7.08,
      w: 7.12,
      h: 6.48,
      labelAt: [6.5, 10.4],
      points: [
        [
          [4.41, 13.56],
          [4.2, 12.37],
          [4.68, 10.96],
          [5.96, 9.25],
          [7.45, 7.78],
          [8.24, 7.08],
          [9.97, 8.48],
          [11.32, 9.51],
          [8.98, 12.42],
          [9.28, 12.66],
          [8.75, 13.33],
          [7.88, 12.65],
          [7.61, 12.99],
          [6.76, 12.31],
          [5.91, 13.36],
        ],
      ],
    }),
    area('interior', 'Interior', 'interior', 'site', 'school'),
    area('ground-floor', 'Ground Floor', 'interior', 'floor', 'interior', {
      layer: 'ground-floor', x: 1, y: 1, w: 18, h: 20,
    }),
    area('first-floor', 'First Floor', 'interior', 'floor', 'interior', {
      layer: 'first-floor', x: 1, y: 1, w: 18, h: 20,
    }),
    area('second-floor', 'Second Floor', 'interior', 'floor', 'interior', {
      layer: 'second-floor', x: 1, y: 1, w: 18, h: 20,
    }),
    area('classrooms', 'Classrooms', 'interior', 'room', 'interior'),
    area('hallways', 'Hallways', 'interior', 'hallway', 'interior'),
    area('staircases', 'Staircases', 'interior', 'staircase', 'interior'),
  ];
}

export function seedLayers(): MapLayer[] {
  return [
    { id: 'site', name: 'Site', order: 0, custom: false, background: null },
    { id: 'ground-floor', name: 'Ground Floor', order: 1, custom: false, background: null },
    { id: 'first-floor', name: 'First Floor', order: 2, custom: false, background: null },
    { id: 'second-floor', name: 'Second Floor', order: 3, custom: false, background: null },
  ];
}
