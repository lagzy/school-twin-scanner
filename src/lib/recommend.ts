import { areaRows } from './areaTree';
import { ROOT_AREA_IDS, type Area, type AreaStatus } from './types';

/** Below this many photos an area that is being scanned is still suggested. Heuristic. */
export const FEW_PHOTOS = 20;

export type RecommendReason = 'needs_scanning' | 'needs_corrections' | 'no_photos' | 'few_photos';

export interface Recommendation {
  areaId: string;
  reason: RecommendReason;
  photoCount: number;
}

/** Flagged areas first, then finishing what was started, then untouched areas. */
const PRIORITY: Record<RecommendReason, number> = {
  needs_scanning: 0,
  needs_corrections: 1,
  few_photos: 2,
  no_photos: 3,
};

function reasonFor(status: AreaStatus, photoCount: number): RecommendReason | null {
  if (status === 'needs_scanning') return 'needs_scanning';
  if (status === 'needs_corrections') return 'needs_corrections';
  if (status === 'not_started') return photoCount === 0 ? 'no_photos' : 'few_photos';
  if (status === 'scanning') {
    if (photoCount === 0) return 'no_photos';
    return photoCount < FEW_PHOTOS ? 'few_photos' : null;
  }
  // From ready_for_reconstruction on the pipeline decides; nothing to photograph by default.
  return null;
}

/**
 * "What to photograph next", from status and photo count only.
 * Areas that have sub-areas of their own are left out in favour of those sub-areas.
 * Equal candidates keep the order of the area tree.
 */
export function recommendNext(
  areas: readonly Area[],
  photoCounts: Readonly<Record<string, number>>,
  limit = 8,
): Recommendation[] {
  const parents = new Set(areas.map((a) => a.parentId));
  const out: Recommendation[] = [];
  for (const { area } of areaRows(areas)) {
    if (ROOT_AREA_IDS.includes(area.id)) continue;
    const photoCount = photoCounts[area.id] ?? 0;
    if (parents.has(area.id) && photoCount === 0 && area.status === 'not_started') continue;
    const reason = reasonFor(area.status, photoCount);
    if (reason) out.push({ areaId: area.id, reason, photoCount });
  }
  // Array.prototype.sort is stable, so ties stay in tree order.
  out.sort((a, b) => PRIORITY[a.reason] - PRIORITY[b.reason] || a.photoCount - b.photoCount);
  return out.slice(0, limit);
}

const STATUS_WEIGHT: Record<AreaStatus, number> = {
  not_started: 0,
  needs_scanning: 0.05,
  scanning: 0.25,
  ready_for_reconstruction: 0.4,
  stage1_draft_ready: 0.55,
  stage2_in_progress: 0.7,
  needs_corrections: 0.8,
  stage2_complete: 0.9,
  complete: 1,
};

/** Status-weighted progress over all scannable areas, 0..1. A rough indicator, not a measurement. */
export function overallProgress(areas: readonly Area[]): number {
  const scannable = areas.filter((a) => !ROOT_AREA_IDS.includes(a.id));
  if (scannable.length === 0) return 0;
  return scannable.reduce((sum, a) => sum + STATUS_WEIGHT[a.status], 0) / scannable.length;
}

export function statusCounts(areas: readonly Area[]): Record<AreaStatus, number> {
  const counts: Record<AreaStatus, number> = {
    not_started: 0,
    needs_scanning: 0,
    scanning: 0,
    ready_for_reconstruction: 0,
    stage1_draft_ready: 0,
    stage2_in_progress: 0,
    stage2_complete: 0,
    needs_corrections: 0,
    complete: 0,
  };
  for (const a of areas) {
    if (!ROOT_AREA_IDS.includes(a.id)) counts[a.status]++;
  }
  return counts;
}
