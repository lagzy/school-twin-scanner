import type { Area, AreaDomain, AreaKind, MapLayer, MapRect } from './types';

/**
 * Map grid (units, not metres). Landscape with the aspect of an aerial photo of the site
 * (about 910 x 622), so an aerial image picked as layer background fits without distortion
 * and the seeded rectangles sit on the real buildings.
 */
export const MAP_GRID = { width: 32, height: 22 } as const;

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
    // Positions and rotations follow Vlad's annotated aerial photo (north up): the five
    // marked areas of the site, slightly inset from the hand-drawn outlines.
    area(
      'turnhalle',
      'Turnhalle',
      'exterior',
      'building',
      'exterior',
      { layer: 'site', x: 15.25, y: 2.93, w: 5.38, h: 3.88, rot: -53 },
      'Nur aussen scannen (innen wird saniert).',
    ),
    area('arena-school', 'Schulhaus Arena', 'exterior', 'building', 'exterior', {
      layer: 'site', x: 13.4, y: 16.4, w: 5.8, h: 4.9,
    }),
    area('widmermatte-school', 'Schulhaus Widmermatte', 'exterior', 'building', 'exterior', {
      layer: 'site', x: 17.16, y: 12.36, w: 5.56, h: 4.49, rot: -55,
    }),
    area('arena-hall', 'Gemeindesaal Arena', 'exterior', 'building', 'exterior', {
      layer: 'site', x: 10.11, y: 16.18, w: 4.43, h: 2.78, rot: 39,
    }),
    area('playground', 'Pausenplatz', 'exterior', 'outdoor', 'exterior', {
      layer: 'site', x: 9.65, y: 8.29, w: 8.83, h: 7.84, rot: -52,
    }),
    area('parking', 'Parking', 'exterior', 'outdoor', 'exterior', {
      layer: 'site', x: 22.5, y: 1.5, w: 8.5, h: 5.5,
    }),
    area('outdoor-areas', 'Outdoor Areas', 'exterior', 'outdoor', 'exterior', {
      layer: 'site', x: 25, y: 8.5, w: 6.5, h: 7.5,
    }),
    area('roof', 'Roof', 'exterior', 'roof', 'exterior', {
      layer: 'site', x: 25.5, y: 17.5, w: 6, h: 3.5,
    }),
    area('interior', 'Interior', 'interior', 'site', 'school'),
    area('ground-floor', 'Ground Floor', 'interior', 'floor', 'interior', {
      layer: 'ground-floor', x: 1, y: 1, w: 30, h: 18,
    }),
    area('first-floor', 'First Floor', 'interior', 'floor', 'interior', {
      layer: 'first-floor', x: 1, y: 1, w: 30, h: 18,
    }),
    area('second-floor', 'Second Floor', 'interior', 'floor', 'interior', {
      layer: 'second-floor', x: 1, y: 1, w: 30, h: 18,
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
