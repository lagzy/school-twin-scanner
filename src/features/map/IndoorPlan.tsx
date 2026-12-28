import { useState } from 'react';
import { useApp } from '../../components/app';
import { navigate } from '../../components/router';
import { coverageFraction, heatColor, photoTarget } from '../../lib/coverage';
import { boundsOf, floorName, planView, stairLines, type Point, type SchoolPlan } from '../../lib/plan';
import type { Area } from '../../lib/types';

/** Drawing units per metre. */
const U = 10;
const MARGIN = 14;
/** Rough width of a character of the 10-unit label font. */
const CHAR = 5.4;

/** Building and floor stay chosen when one comes back from a room. */
const last = { building: '', level: 0 };

/** The floor plan of one building: rooms coloured by status or photo count, a tap opens the area. */
export function IndoorPlan({
  plan,
  areas,
  counts,
  mode,
}: {
  plan: SchoolPlan;
  areas: Area[];
  counts: Record<string, number>;
  mode: 'status' | 'heat';
}) {
  const { t } = useApp();
  const buildings = plan.buildings.filter((b) => plan.rooms.some((r) => r.buildingId === b.id));
  const [buildingId, setBuildingId] = useState(last.building);
  const [wanted, setWanted] = useState(last.level);
  const building = buildings.find((b) => b.id === buildingId) ?? buildings[0];
  if (!building) return <p className="muted">{t('plan.empty')}</p>;

  const levels = [...new Set(plan.rooms.filter((r) => r.buildingId === building.id).map((r) => r.level))].sort((a, b) => b - a);
  const level = levels.includes(wanted) ? wanted : (levels[levels.length - 1] ?? 0);
  const here = (o: { buildingId: string; level: number }): boolean => o.buildingId === building.id && o.level === level;
  const toView = planView(building.footprint);
  // A long building stands upright: on a phone its rooms get about twice as large.
  const flat = boundsOf(building.footprint.map(toView));
  const at = (p: Point): Point => {
    const [x, y] = toView(p);
    return flat.w > flat.h ? [-y * U, x * U] : [x * U, y * U];
  };
  const ring = (points: Point[]): string => points.map((p) => at(p).map((v) => v.toFixed(1)).join(',')).join(' ');
  const frame = boundsOf(building.footprint.map(at));
  const status = new Map(areas.map((a) => [a.id, a.status]));

  return (
    <>
      <div className="layer-tabs" role="tablist" aria-label={t('plan.buildings')}>
        {buildings.map((b) => (
          <button
            key={b.id}
            type="button"
            role="tab"
            aria-selected={b.id === building.id}
            className={b.id === building.id ? 'layer-tab active' : 'layer-tab'}
            data-testid={`plan-building-${b.id}`}
            onClick={() => {
              last.building = b.id;
              setBuildingId(b.id);
            }}
          >
            {b.name}
          </button>
        ))}
      </div>
      <div className="plan-floors" role="group" aria-label={t('plan.floors')}>
        {levels.map((l) => (
          <button
            key={l}
            type="button"
            className={l === level ? 'plan-floor active' : 'plan-floor'}
            aria-pressed={l === level}
            data-testid={`plan-level-${l}`}
            onClick={() => {
              last.level = l;
              setWanted(l);
            }}
          >
            {floorName(l)}
          </button>
        ))}
      </div>
      <div className="map-wrap card flush">
        <svg
          className="map plan"
          viewBox={`${frame.x - MARGIN} ${frame.y - MARGIN} ${frame.w + 2 * MARGIN} ${frame.h + 2 * MARGIN}`}
          role="img"
          aria-label={`${building.name}, ${floorName(level)}`}
          data-testid="plan-canvas"
        >
          <defs>
            <marker id="plan-up" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="5" markerHeight="5" orient="auto">
              <path d="M0 0L6 3L0 6z" />
            </marker>
          </defs>
          <path d={[building.footprint, ...(building.holes ?? [])].map((r) => `M${ring(r)}Z`).join('')} fillRule="evenodd" className="plan-house" />
          {plan.rooms.filter(here).map((room) => {
            const n = counts[room.areaId] ?? 0;
            const box = boundsOf(room.outline.map(at));
            const max = Math.floor(box.w / CHAR);
            const name = room.name.length <= max ? room.name : `${room.name.slice(0, Math.max(1, max - 1))}…`;
            const x = box.x + box.w / 2;
            const y = box.y + box.h / 2;
            const fill = mode === 'heat' ? heatColor(coverageFraction(n, room.kind)) : `var(--st-${status.get(room.areaId) ?? 'not_started'})`;
            return (
              <g
                key={room.areaId}
                className="map-area"
                role="link"
                aria-label={room.name}
                data-testid={`plan-room-${room.areaId}`}
                onClick={() => navigate(`/areas/${encodeURIComponent(room.areaId)}`)}
              >
                <polygon points={ring(room.outline)} className="plan-room" style={{ fill }} />
                {max >= 2 ? (
                  <text x={x} y={box.h > 26 ? y - 1 : y + 3.5} textAnchor="middle" className="plan-label">
                    {name}
                  </text>
                ) : null}
                {box.h > 26 && box.w > 24 ? (
                  <text x={x} y={y + 10} textAnchor="middle" className="plan-count">
                    {mode === 'heat' ? `${n}/${photoTarget(room.kind)}` : n}
                  </text>
                ) : null}
              </g>
            );
          })}
          {(plan.stairs ?? []).filter(here).map((s) => {
            const { corners, arrow } = stairLines(s);
            return (
              <g key={s.id} className="plan-stairs" data-testid={`plan-stairs-${s.id}`}>
                <polygon points={ring(corners)} />
                <polyline points={ring(arrow)} markerEnd="url(#plan-up)" />
              </g>
            );
          })}
          {plan.doors.filter(here).map((d) => {
            const [a, b] = [-1, 1].map((side) =>
              at([d.at[0] + (side * d.direction[0] * d.widthM) / 2, d.at[1] + (side * d.direction[1] * d.widthM) / 2]),
            ) as [Point, Point];
            return (
              <line key={d.id} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} className={d.kind === 'entrance' ? 'plan-door entrance' : 'plan-door'} />
            );
          })}
          {plan.labels.filter(here).map((l) => {
            const [x, y] = at(l.at);
            return (
              <g key={l.id} className="plan-pin">
                <circle cx={x} cy={y} r="3" />
                <text x={x + 5} y={y + 3} className="plan-count">
                  {l.text}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </>
  );
}
