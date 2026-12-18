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
    // Positions and rotations are measured on the bundled swisstopo aerial photo
    // (BUILTIN_BACKGROUNDS.site, north up, 50 px per grid unit, photo covers grid x 12..32
    // and y 0..22 of the wider 1600x1100 stitch): each shape sits on its building or yard.
    area(
      'turnhalle',
      'Turnhalle',
      'exterior',
      'building',
      'exterior',
      { layer: 'site', x: 8.2, y: 4.2, w: 5.0, h: 3.5, rot: -51 },
      'Nur aussen scannen (innen wird saniert).',
    ),
    area('arena-school', 'Schulhaus Arena', 'exterior', 'building', 'exterior', {
      layer: 'site', x: 8.1, y: 13.65, w: 2.9, h: 2.9, rot: -45,
    }),
    area('widmermatte-school', 'Schulhaus Widmermatte', 'exterior', 'building', 'exterior', {
      layer: 'site', x: 9.2, y: 9.95, w: 3.5, h: 3.5, rot: 42,
    }),
    area('arena-hall', 'Gemeindesaal Arena', 'exterior', 'building', 'exterior', {
      layer: 'site', x: 6.2, y: 12.4, w: 2.4, h: 2.2, rot: -45,
    }),
    area('playground', 'Pausenplatz', 'exterior', 'outdoor', 'exterior', {
      layer: 'site', x: 4.95, y: 9.5, w: 3.9, h: 2.2, rot: -49,
    }),
    area('parking', 'Parking', 'exterior', 'outdoor', 'exterior', {
      layer: 'site', x: 14.1, y: 3.3, w: 3.6, h: 3.2, rot: -40,
    }),
    area('outdoor-areas', 'Outdoor Areas', 'exterior', 'outdoor', 'exterior', {
      layer: 'site', x: 13.7, y: 13.35, w: 5.4, h: 3.5, rot: 39,
    }),
    area('roof', 'Roof', 'exterior', 'roof', 'exterior', {
      layer: 'site', x: 0.5, y: 19.3, w: 3.2, h: 2.2,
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
