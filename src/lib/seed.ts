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

/** Seeded tree: School > Exterior > {…} and School > Interior > {…}. */
export function seedAreas(): Area[] {
  return [
    area('school', 'School', 'exterior', 'site', null),
    area('exterior', 'Exterior', 'exterior', 'site', 'school'),
    // Outlines are the official building footprints (swisstopo VECTOR25 / AV, fetched
    // 18.12.2026) in grid units of the bundled swisstopo aerial photo (50 px per unit,
    // north up). The Pausenplatz is the open paved area between them. Shapes share edges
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
        x: 8.26,
        y: 5.01,
        w: 5.26,
        h: 4.52,
        labelAt: [10.7, 7.1],
        points: [
          [
            [10.31, 5.01],
            [13.52, 7.46],
            [11.95, 9.53],
            [10.32, 8.29],
            [9.85, 8.91],
            [8.26, 7.71],
          ],
        ],
      },
      'Nur aussen scannen (innen wird saniert).',
    ),
    area('arena-school', 'Schulhaus Arena', 'exterior', 'building', 'exterior', {
      layer: 'site',
      x: 8.05,
      y: 12.84,
      w: 4.0,
      h: 4.63,
      labelAt: [10.05, 15.2],
      points: [
        [
          [9.64, 12.84],
          [10.9, 15.6],
          [12.05, 16.55],
          [11.3, 17.47],
          [8.05, 14.79],
        ],
      ],
    }),
    area('widmermatte-school', 'Schulhaus Widmermatte', 'exterior', 'building', 'exterior', {
      layer: 'site',
      x: 9.19,
      y: 9.61,
      w: 4.82,
      h: 5.99,
      labelAt: [11.8, 11.3],
      points: [
        [
          [9.19, 12.42],
          [11.39, 9.61],
          [14.01, 11.58],
          [10.9, 15.6],
          [9.64, 12.84],
        ],
      ],
    }),
    area('arena-hall', 'Gemeindesaal Arena', 'exterior', 'building', 'exterior', {
      layer: 'site',
      x: 5.62,
      y: 11.84,
      w: 2.94,
      h: 2.75,
      points: [
        [
          [5.62, 12.84],
          [6.44, 11.84],
          [8.56, 13.59],
          [7.75, 14.59],
        ],
      ],
    }),
    // Open yard between the buildings, including the inner courtyard between the
    // Turnhalle and Widmermatte (shared edges with their footprints).
    area('playground', 'Pausenplatz', 'exterior', 'outdoor', 'exterior', {
      layer: 'site',
      x: 4.2,
      y: 7.71,
      w: 7.75,
      h: 7.08,
      labelAt: [6.5, 10.4],
      points: [
        [
          [4.4, 13.5],
          [4.2, 12.3],
          [4.7, 10.9],
          [6.0, 9.2],
          [7.5, 7.75],
          [8.26, 7.71],
          [9.85, 8.91],
          [10.32, 8.29],
          [11.95, 9.53],
          [11.39, 9.61],
          [9.19, 12.42],
          [9.64, 12.84],
          [8.05, 14.79],
          [7.75, 14.59],
          [8.56, 13.59],
          [6.44, 11.84],
          [5.62, 12.84],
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
