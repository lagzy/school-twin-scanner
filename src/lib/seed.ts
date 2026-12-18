import type { Area, AreaDomain, AreaKind, MapLayer, MapRect } from './types';

/** Schematic map grid (units, not metres). */
export const MAP_GRID = { width: 24, height: 30 } as const;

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
    area(
      'turnhalle',
      'Turnhalle',
      'exterior',
      'building',
      'exterior',
      { layer: 'site', x: 8, y: 1, w: 10, h: 5 },
      'Nur aussen scannen (innen wird saniert).',
    ),
    area('arena-school', 'Schulhaus Arena', 'exterior', 'building', 'exterior', {
      layer: 'site', x: 9, y: 17, w: 12, h: 7,
    }),
    area('widmermatte-school', 'Schulhaus Widmermatte', 'exterior', 'building', 'exterior', {
      layer: 'site', x: 17, y: 8, w: 6, h: 9,
    }),
    area('arena-hall', 'Gemeindesaal Arena', 'exterior', 'building', 'exterior', {
      layer: 'site', x: 2, y: 18, w: 6, h: 6,
    }),
    area('playground', 'Pausenplatz', 'exterior', 'outdoor', 'exterior', {
      layer: 'site', x: 5, y: 7, w: 11, h: 9,
    }),
    area('parking', 'Parking', 'exterior', 'outdoor', 'exterior', {
      layer: 'site', x: 19, y: 1, w: 5, h: 6,
    }),
    area('outdoor-areas', 'Outdoor Areas', 'exterior', 'outdoor', 'exterior', {
      layer: 'site', x: 1, y: 25, w: 22, h: 4,
    }),
    area('roof', 'Roof', 'exterior', 'roof', 'exterior', {
      layer: 'site', x: 21, y: 18, w: 3, h: 3,
    }),
    area('interior', 'Interior', 'interior', 'site', 'school'),
    area('ground-floor', 'Ground Floor', 'interior', 'floor', 'interior', {
      layer: 'ground-floor', x: 1, y: 1, w: 22, h: 10,
    }),
    area('first-floor', 'First Floor', 'interior', 'floor', 'interior', {
      layer: 'first-floor', x: 1, y: 1, w: 22, h: 10,
    }),
    area('second-floor', 'Second Floor', 'interior', 'floor', 'interior', {
      layer: 'second-floor', x: 1, y: 1, w: 22, h: 10,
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
