import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useApp, useLive, useObjectUrl } from '../../components/app';
import { Icon } from '../../components/icons';
import { navigate } from '../../components/router';
import { ConfirmButton, Field, Notice, Screen, Sheet, StatusChip, useErrorText } from '../../components/ui';
import {
  coverageFraction,
  heatColor,
  normalizeDegrees,
  photoTarget,
} from '../../lib/coverage';
import {
  addLayer,
  deleteLayer,
  getRecommendations,
  listAreas,
  listLayers,
  photoCountsByArea,
  updateArea,
  updateLayer,
} from '../../lib/db';
import { blobBytes, bytesToBlob } from '../../lib/hash';
import { recommendNext } from '../../lib/recommend';
import { BUILTIN_BACKGROUNDS, MAP_GRID, MAP_SHORT_LABELS } from '../../lib/seed';
import { GENERIC_INTERIOR_IDS, getPlan } from '../../lib/plan';
import { AREA_STATUSES, ROOT_AREA_IDS, type Area, type MapLayer, type MapRect } from '../../lib/types';
import { IndoorPlan } from './IndoorPlan';

const MIN_SIZE = 2;
/** Drawing units per grid unit, so text sizes stay well above one unit. */
const U = 10;
const DEFAULT_SIZE = { w: 6, h: 4 };
type MapMode = 'status' | 'heat';
type Side = 'outdoor' | 'indoor';
/** Stays chosen when one comes back from an area. */
let lastSide: Side = 'outdoor';

/** The next visit of the map starts with the interior plan. */
export function showIndoorMap(): void {
  lastSide = 'indoor';
}

interface Drag {
  areaId: string;
  mode: 'move' | 'resize' | 'rotate';
  /** Pointer position in grid units when the drag began. */
  startX: number;
  startY: number;
  origin: MapRect;
  current: MapRect;
}

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));
const round1 = (v: number): number => Math.round(v * 10) / 10;
const round2 = (v: number): number => Math.round(v * 100) / 100;

/** Copy of a rectangle without a zero rotation (keeps stored records small). */
function cleanRect(r: MapRect): MapRect {
  const out: MapRect = { layer: r.layer, x: round1(r.x), y: round1(r.y), w: round1(r.w), h: round1(r.h) };
  const rot = normalizeDegrees(r.rot ?? 0);
  if (rot !== 0) out.rot = rot;
  if (r.points) out.points = r.points.map((ring) => ring.map(([px, py]) => [round2(px), round2(py)]));
  if (r.labelAt) out.labelAt = [round2(r.labelAt[0]), round2(r.labelAt[1])];
  return out;
}

/** Scales the outline rings of a shape around the centre of its bounding box. */
function scalePoints(origin: MapRect, w: number, h: number): [number, number][][] | undefined {
  if (!origin.points) return undefined;
  const cx = origin.x + origin.w / 2;
  const cy = origin.y + origin.h / 2;
  const fx = w / origin.w;
  const fy = h / origin.h;
  return origin.points.map((ring) => ring.map(([px, py]) => [round2(cx + (px - cx) * fx), round2(cy + (py - cy) * fy)]));
}

/** Scales the label anchor of a shape with the outline (undefined when it sits at the centre). */
function scaleLabel(origin: MapRect, w: number, h: number): [number, number] | undefined {
  if (!origin.labelAt) return undefined;
  const cx = origin.x + origin.w / 2;
  const cy = origin.y + origin.h / 2;
  return [round2(cx + (origin.labelAt[0] - cx) * (w / origin.w)), round2(cy + (origin.labelAt[1] - cy) * (h / origin.h))];
}

function dragged(d: Drag, x: number, y: number): MapRect {
  const dx = x - d.startX;
  const dy = y - d.startY;
  const rot = d.origin.rot ?? 0;
  if (d.mode === 'rotate') {
    const cx = d.origin.x + d.origin.w / 2;
    const cy = d.origin.y + d.origin.h / 2;
    const angle = (Math.atan2(y - cy, x - cx) * 180) / Math.PI + 90;
    return cleanRect({ ...d.origin, rot: normalizeDegrees(angle) });
  }
  if (d.mode === 'move') {
    const rdx = Math.round(dx);
    const rdy = Math.round(dy);
    const nx = clamp(d.origin.x + rdx, 0, MAP_GRID.width - d.origin.w);
    const ny = clamp(d.origin.y + rdy, 0, MAP_GRID.height - d.origin.h);
    const sx = nx - d.origin.x;
    const sy = ny - d.origin.y;
    const points = d.origin.points?.map((ring) => ring.map(([px, py]): [number, number] => [round2(px + sx), round2(py + sy)]));
    const labelAt: [number, number] | undefined = d.origin.labelAt
      ? [round2(d.origin.labelAt[0] + sx), round2(d.origin.labelAt[1] + sy)]
      : undefined;
    return { ...d.origin, x: nx, y: ny, ...(points ? { points } : {}), ...(labelAt ? { labelAt } : {}) };
  }
  if (rot === 0) {
    const w = clamp(d.origin.w + Math.round(dx), MIN_SIZE, MAP_GRID.width - d.origin.x);
    const h = clamp(d.origin.h + Math.round(dy), MIN_SIZE, MAP_GRID.height - d.origin.y);
    const points = scalePoints(d.origin, w, h);
    const labelAt = scaleLabel(d.origin, w, h);
    return { ...d.origin, w, h, ...(points ? { points } : {}), ...(labelAt ? { labelAt } : {}) };
  }
  // Rotated rectangle: resize around its centre along its own axes.
  const a = (rot * Math.PI) / 180;
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  const lx = dx * ca + dy * sa;
  const ly = -dx * sa + dy * ca;
  const cx = d.origin.x + d.origin.w / 2;
  const cy = d.origin.y + d.origin.h / 2;
  const maxW = 2 * Math.min(cx, MAP_GRID.width - cx);
  const maxH = 2 * Math.min(cy, MAP_GRID.height - cy);
  const w = clamp(d.origin.w + lx, MIN_SIZE, maxW);
  const h = clamp(d.origin.h + ly, MIN_SIZE, maxH);
  const points = scalePoints(d.origin, w, h);
  const labelAt = scaleLabel(d.origin, w, h);
  return {
    ...d.origin,
    x: round1(cx - w / 2),
    y: round1(cy - h / 2),
    w: round1(w),
    h: round1(h),
    ...(points ? { points } : {}),
    ...(labelAt ? { labelAt } : {}),
  };
}

/** First free spot for a new rectangle, scanning rows; falls back to the top-left corner. */
function freeSpot(placed: MapRect[]): { x: number; y: number } {
  const overlaps = (x: number, y: number): boolean =>
    placed.some((r) => x < r.x + r.w && x + DEFAULT_SIZE.w > r.x && y < r.y + r.h && y + DEFAULT_SIZE.h > r.y);
  for (let y = 0; y + DEFAULT_SIZE.h <= MAP_GRID.height; y++) {
    for (let x = 0; x + DEFAULT_SIZE.w <= MAP_GRID.width; x++) {
      if (!overlaps(x, y)) return { x, y };
    }
  }
  return { x: 0, y: 0 };
}

/** Shortens a label to what fits `width` drawing units at the label font size. */
function fitLabel(label: string, width: number): string {
  const max = Math.max(3, Math.floor((width + 20) / 4.3));
  return label.length <= max ? label : `${label.slice(0, max - 1)}…`;
}

/** Splits a label into at most two lines that fit `width` drawing units, else truncates. */
function labelLines(label: string, width: number): string[] {
  const max = Math.max(3, Math.floor((width + 20) / 4.3));
  if (label.length <= max) return [label];
  const words = label.split(' ');
  if (words.length > 1) {
    const first = words[0]!;
    const rest = words.slice(1).join(' ');
    if (first.length <= max && rest.length <= max) return [first, rest];
  }
  return [`${label.slice(0, max - 1)}…`];
}

function MapCanvas({
  layer,
  areas,
  counts,
  editing,
  selected,
  mode,
  onSelect,
}: {
  layer: MapLayer;
  areas: Area[];
  counts: Record<string, number>;
  editing: boolean;
  selected: string | null;
  mode: MapMode;
  onSelect: (areaId: string | null) => void;
}) {
  const { t, areaName } = useApp();
  const svgRef = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const background = useObjectUrl(layer.background);
  // A custom image from the phone replaces the bundled aerial photo of this layer.
  const builtIn = BUILTIN_BACKGROUNDS[layer.id];
  const backgroundUrl = background ?? (builtIn ? `${import.meta.env.BASE_URL}${builtIn.url}` : null);

  const toGrid = (e: ReactPointerEvent): { x: number; y: number } => {
    const box = svgRef.current!.getBoundingClientRect();
    return {
      x: ((e.clientX - box.left) / box.width) * MAP_GRID.width,
      y: ((e.clientY - box.top) / box.height) * MAP_GRID.height,
    };
  };

  const begin = (e: ReactPointerEvent, area: Area, dragMode: Drag['mode']): void => {
    if (!editing || !area.map) return;
    e.stopPropagation();
    svgRef.current?.setPointerCapture(e.pointerId);
    const p = toGrid(e);
    onSelect(area.id);
    setDrag({ areaId: area.id, mode: dragMode, startX: p.x, startY: p.y, origin: area.map, current: area.map });
  };

  const move = (e: ReactPointerEvent): void => {
    if (!drag) return;
    const p = toGrid(e);
    setDrag({ ...drag, current: dragged(drag, p.x, p.y) });
  };

  const end = (): void => {
    if (!drag) return;
    const { areaId, origin, current } = drag;
    setDrag(null);
    const changed =
      current.x !== origin.x ||
      current.y !== origin.y ||
      current.w !== origin.w ||
      current.h !== origin.h ||
      (current.rot ?? 0) !== (origin.rot ?? 0);
    if (changed) void updateArea(areaId, { map: cleanRect(current) });
  };

  const placed = areas.filter((a) => a.map?.layer === layer.id);
  const width = MAP_GRID.width * U;
  const height = MAP_GRID.height * U;
  const svgClass = `${editing ? 'map editing' : 'map'}${backgroundUrl ? ' has-bg' : ''}`;

  return (
    <svg
      ref={svgRef}
      className={svgClass}
      viewBox={`0 0 ${width} ${height}`}
      data-testid="map-canvas"
      role="img"
      aria-label={t('map.schematic')}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onPointerDown={() => editing && onSelect(null)}
    >
      <defs>
        <pattern id="map-grid" width={U} height={U} patternUnits="userSpaceOnUse">
          <path d={`M${U} 0H0V${U}`} fill="none" className="map-gridline" strokeWidth="0.4" />
        </pattern>
      </defs>
      <rect width={width} height={height} className="map-bg" />
      {backgroundUrl ? (
        <image
          href={backgroundUrl}
          width={width}
          height={height}
          preserveAspectRatio="xMidYMid meet"
          opacity={mode === 'heat' ? 0.9 : 0.72}
          data-testid="map-bg-image"
        />
      ) : null}
      <rect width={width} height={height} fill="url(#map-grid)" />
      {placed.map((area) => {
        const r = drag?.areaId === area.id ? drag.current : area.map!;
        const isSelected = editing && selected === area.id;
        const x = r.x * U;
        const y = r.y * U;
        const w = r.w * U;
        const h = r.h * U;
        const cx = x + w / 2;
        const cy = y + h / 2;
        const rot = r.rot ?? 0;
        let lx = cx;
        let ly = cy;
        if (r.labelAt) {
          const a = (rot * Math.PI) / 180;
          const dx = r.labelAt[0] * U - cx;
          const dy = r.labelAt[1] * U - cy;
          lx = cx + dx * Math.cos(a) - dy * Math.sin(a);
          ly = cy + dx * Math.sin(a) + dy * Math.cos(a);
        }
        const n = counts[area.id] ?? 0;
        const lines = labelLines(MAP_SHORT_LABELS[area.id] ?? areaName(area), w - 4);
        // Small shapes keep the photo count in the heat map (where it is the number that matters).
        const showSub = r.h >= 2;
        const fill =
          mode === 'heat' ? heatColor(coverageFraction(n, area.kind)) : `var(--st-${area.status})`;
        return (
          <g
            key={area.id}
            className="map-area"
            data-testid={`map-area-${area.id}`}
            onPointerDown={(e) => begin(e, area, 'move')}
            onClick={() => {
              if (!editing) navigate(`/areas/${encodeURIComponent(area.id)}`);
            }}
          >
            <g transform={rot ? `rotate(${rot} ${cx} ${cy})` : undefined}>
              {r.points ? (
                r.points.map((ring, i) => (
                  <polygon
                    key={i}
                    points={ring.map(([px, py]) => `${px * U},${py * U}`).join(' ')}
                    className={isSelected ? 'map-rect selected' : 'map-rect'}
                    style={{ fill, fillOpacity: mode === 'heat' ? 0.62 : undefined }}
                  />
                ))
              ) : (
                <rect
                  x={x + 1}
                  y={y + 1}
                  width={Math.max(1, w - 2)}
                  height={Math.max(1, h - 2)}
                  rx="2.5"
                  className={isSelected ? 'map-rect selected' : 'map-rect'}
                  style={{ fill, fillOpacity: mode === 'heat' ? 0.62 : undefined }}
                />
              )}
              {isSelected ? (
                <>
                  <g onPointerDown={(e) => begin(e, area, 'resize')} data-testid={`map-resize-${area.id}`}>
                    {/* Generous invisible hit area around the small visible handle. */}
                    <rect x={x + w - 16} y={y + h - 16} width="22" height="22" fill="transparent" />
                    <rect x={x + w - 9} y={y + h - 9} width="9" height="9" rx="1.5" className="map-handle" />
                  </g>
                  <g onPointerDown={(e) => begin(e, area, 'rotate')} data-testid={`map-rotate-handle-${area.id}`}>
                    <line x1={cx} y1={y + 1} x2={cx} y2={y - 12} className="map-rotate-stem" />
                    <circle cx={cx} cy={y - 15} r="11" fill="transparent" />
                    <circle cx={cx} cy={y - 15} r="5" className="map-handle" />
                  </g>
                </>
              ) : null}
            </g>
            <text x={lx} y={lines.length > 1 ? ly - (showSub ? 5.5 : 1.5) : ly - 0.5} textAnchor="middle" className={lines.length > 1 ? 'map-label small' : 'map-label'}>
              {lines.map((line, i) => (
                <tspan key={i} x={lx} dy={i === 0 ? 0 : 7.5}>
                  {line}
                </tspan>
              ))}
            </text>
            {showSub ? (
              <text x={lx} y={lines.length > 1 ? ly + 9.5 : ly + 8.5} textAnchor="middle" className={lines.length > 1 ? 'map-sub small' : 'map-sub'}>
                {mode === 'heat' ? `${n}/${photoTarget(area.kind)}` : fitLabel(t('common.photoCount', { n }), w - 4)}
              </text>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}

function LayerSheet({ layer, onClose }: { layer: MapLayer; onClose: () => void }) {
  const { t } = useApp();
  const errorText = useErrorText();
  const [name, setName] = useState(layer.name);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const builtIn = BUILTIN_BACKGROUNDS[layer.id];

  const run = async (action: () => Promise<unknown>, close = false): Promise<void> => {
    try {
      await action();
      if (close) onClose();
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <Sheet title={t('map.layerSettings')} onClose={onClose}>
      <div className="form">
        <Field label={t('map.layerName')}>
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} data-testid="layer-name" />
        </Field>
        <button
          type="button"
          className="btn"
          disabled={name.trim() === '' || name === layer.name}
          onClick={() => void run(() => updateLayer(layer.id, { name: name.trim() }))}
        >
          {t('common.save')}
        </button>
        <div className="field">
          <span className="field-label">{t('map.background')}</span>
          <span className="field-hint">{builtIn ? t('map.backgroundBuiltInHint') : t('map.backgroundHint')}</span>
          <input
            ref={fileInput}
            className="visually-hidden"
            type="file"
            accept="image/*"
            tabIndex={-1}
            data-testid="layer-background-input"
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = '';
              // Stored as a copy of the bytes, independent of the picked file.
              if (file) void run(async () => updateLayer(layer.id, { background: bytesToBlob(await blobBytes(file), file.type) }));
            }}
          />
          <div className="btn-row">
            <button type="button" className="btn" onClick={() => fileInput.current?.click()}>
              {layer.background ? t('map.backgroundReplace') : t('map.backgroundChoose')}
            </button>
            {layer.background ? (
              <button
                type="button"
                className="btn"
                data-testid="layer-background-remove"
                onClick={() => void run(() => updateLayer(layer.id, { background: null }))}
              >
                {builtIn ? t('map.backgroundReset') : t('map.backgroundRemove')}
              </button>
            ) : null}
          </div>
        </div>
        {error ? <Notice kind="error">{error}</Notice> : null}
        {layer.custom ? (
          <ConfirmButton label={t('map.layerDelete')} onConfirm={() => void run(() => deleteLayer(layer.id), true)} />
        ) : null}
      </div>
    </Sheet>
  );
}

export function MapScreen() {
  const { t, areaName, layerName, formatDate } = useApp();
  const errorText = useErrorText();
  const allLayers = useLive(listLayers);
  const plan = useLive(getPlan);
  const [side, setSide] = useState<Side>(lastSide);
  const areas = useLive(listAreas);
  const counts = useLive(photoCountsByArea);
  const pipeline = useLive(getRecommendations);
  const [layerId, setLayerId] = useState('site');
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [sheet, setSheet] = useState<'layer' | 'new-layer' | null>(null);
  const [newName, setNewName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<MapMode>('status');

  // The built-in floor layers belong indoors; a loaded plan takes their place.
  const layers = allLayers?.filter((l) => GENERIC_INTERIOR_IDS.includes(l.id) === (side === 'indoor'));
  const showsPlan = side === 'indoor' && Boolean(plan);
  const layer = layers?.find((l) => l.id === layerId) ?? layers?.[0];
  const builtIn = layer ? BUILTIN_BACKGROUNDS[layer.id] : undefined;
  const showsBuiltIn = layer !== undefined && layer.background === null && builtIn !== undefined;
  useEffect(() => {
    setSelected(null);
  }, [layerId, editing]);

  if (!allLayers || !layers || !areas || !counts || !layer || plan === undefined) return <Screen title={t('tab.map')}>{null}</Screen>;

  const scannable = areas.filter((a) => !ROOT_AREA_IDS.includes(a.id));
  const drawn = new Set(plan?.rooms.map((r) => r.areaId));
  const unplaced = scannable.filter((a) => !drawn.has(a.id) && (a.map === null || !allLayers.some((l) => l.id === a.map?.layer)));
  const selectedArea = scannable.find((a) => a.id === selected && a.map?.layer === layer.id);
  const next = recommendNext(areas, counts, 8);
  const byId = new Map(areas.map((a) => [a.id, a]));

  const place = (area: Area): void => {
    const taken = scannable.flatMap((a) => (a.map?.layer === layer.id ? [a.map] : []));
    void updateArea(area.id, { map: { layer: layer.id, ...freeSpot(taken), ...DEFAULT_SIZE } });
    setSelected(area.id);
  };

  const rotate = (area: Area, delta: number | null): void => {
    if (!area.map) return;
    const rot = delta === null ? 0 : normalizeDegrees((area.map.rot ?? 0) + delta);
    void updateArea(area.id, { map: cleanRect({ ...area.map, rot }) });
  };

  const createLayer = async (): Promise<void> => {
    try {
      const created = await addLayer(newName);
      setLayerId(created.id);
      setNewName('');
      setSheet(null);
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <Screen
      title={t('tab.map')}
      action={side === 'indoor' ? undefined : (
        <button
          type="button"
          className={editing ? 'icon-btn active' : 'icon-btn'}
          aria-label={t('map.edit')}
          aria-pressed={editing}
          data-testid="map-edit"
          onClick={() => setEditing(!editing)}
        >
          <Icon name={editing ? 'check' : 'edit'} />
        </button>
      )}
    >
      <div className="map-mode" role="group" aria-label={t('map.side')}>
        {(['outdoor', 'indoor'] as const).map((s) => (
          <button
            key={s}
            type="button"
            className={side === s ? 'seg active' : 'seg'}
            aria-pressed={side === s}
            data-testid={`map-side-${s}`}
            onClick={() => {
              lastSide = s;
              setSide(s);
              setEditing(false);
            }}
          >
            {t(`map.${s}`)}
          </button>
        ))}
      </div>
      {side === 'indoor' ? null : (
        <Notice kind="warn" testId="map-disclaimer">
          {t('map.disclaimer')}
        </Notice>
      )}
      {side === 'indoor' && !plan ? (
        <section className="card" data-testid="plan-missing">
          <p>{t('plan.missing')}</p>
          <a className="btn primary" href="#/import">
            <Icon name="import" size={20} /> {t('plan.load')}
          </a>
        </section>
      ) : null}

      {side === 'indoor' ? null : <div className="layer-tabs" role="tablist" aria-label={t('map.layers')}>
        {layers.map((l) => (
          <button
            key={l.id}
            type="button"
            role="tab"
            aria-selected={l.id === layer.id}
            className={l.id === layer.id ? 'layer-tab active' : 'layer-tab'}
            data-testid={`layer-${l.id}`}
            onClick={() => setLayerId(l.id)}
          >
            {layerName(l)}
          </button>
        ))}
        <button type="button" className="layer-tab" aria-label={t('map.addLayer')} data-testid="layer-add" onClick={() => setSheet('new-layer')}>
          <Icon name="plus" size={18} />
        </button>
      </div>}

      {side === 'indoor' && !plan ? null : <div className="map-mode" role="group" aria-label={t('map.mode')}>
        <button
          type="button"
          className={mode === 'status' ? 'seg active' : 'seg'}
          aria-pressed={mode === 'status'}
          data-testid="map-mode-status"
          onClick={() => setMode('status')}
        >
          {t('map.modeStatus')}
        </button>
        <button
          type="button"
          className={mode === 'heat' ? 'seg active' : 'seg'}
          aria-pressed={mode === 'heat'}
          data-testid="map-mode-heat"
          onClick={() => setMode('heat')}
        >
          {t('map.modeHeat')}
        </button>
      </div>}

      {side === 'indoor' ? plan && <IndoorPlan plan={plan} areas={areas} counts={counts} mode={mode} /> : <div className="map-wrap card flush">
        <MapCanvas
          layer={layer}
          areas={scannable}
          counts={counts}
          editing={editing}
          selected={selected}
          mode={mode}
          onSelect={setSelected}
        />
      </div>}
      {side === 'indoor' && !plan ? null : (
        <p className="hint">{showsPlan ? t('plan.hint') : editing ? t('map.editHint') : t('map.viewHint')}</p>
      )}
      {showsPlan ? (
        <p className="hint map-bg-tip">
          <span data-testid="plan-date">{t('plan.date', { date: formatDate(plan!.updatedAt) })}</span>
          <a className="btn small" href="#/import">
            {t('plan.replace')}
          </a>
        </p>
      ) : null}
      {showsBuiltIn && builtIn ? (
        <p className="hint map-bg-tip" data-testid="map-background-tip">
          <span data-testid="map-attribution">{builtIn.attribution}</span>
          <button type="button" className="btn small" data-testid="map-background-open" onClick={() => setSheet('layer')}>
            {t('map.backgroundOwn')}
          </button>
        </p>
      ) : null}
      {!layer.background && !builtIn && side === 'outdoor' ? (
        <p className="hint map-bg-tip" data-testid="map-background-tip">
          <span>{t('map.backgroundTip')}</span>
          <button type="button" className="btn small" data-testid="map-background-open" onClick={() => setSheet('layer')}>
            {t('map.backgroundChoose')}
          </button>
        </p>
      ) : null}

      {editing ? (
        <section className="card" data-testid="map-tools">
          <div className="btn-row">
            <button type="button" className="btn" onClick={() => setSheet('layer')} data-testid="layer-settings">
              {t('map.layerSettings')}
            </button>
            <button
              type="button"
              className="btn"
              disabled={!selectedArea}
              data-testid="map-unplace"
              onClick={() => {
                if (selectedArea) void updateArea(selectedArea.id, { map: null });
                setSelected(null);
              }}
            >
              {t('map.unplace')}
            </button>
          </div>
          {selectedArea && selectedArea.map ? (
            <div className="btn-row map-rotate-tools" data-testid="map-rotate-tools">
              <button type="button" className="btn small" data-testid="map-rotate-left" onClick={() => rotate(selectedArea, -5)}>
                {t('map.rotateLeft')}
              </button>
              <button
                type="button"
                className="btn small"
                data-testid="map-rotate-reset"
                disabled={!selectedArea.map.rot}
                onClick={() => rotate(selectedArea, null)}
              >
                {t('map.rotateReset')}
              </button>
              <button type="button" className="btn small" data-testid="map-rotate-right" onClick={() => rotate(selectedArea, 5)}>
                {t('map.rotateRight')}
              </button>
            </div>
          ) : null}
          <h2>{t('map.unplaced')}</h2>
          {unplaced.length === 0 ? (
            <p className="muted">{t('map.allPlaced')}</p>
          ) : (
            <ul className="list">
              {unplaced.map((a) => (
                <li key={a.id} className="row static">
                  <span className="row-main">{areaName(a)}</span>
                  <button type="button" className="btn small" onClick={() => place(a)} data-testid={`map-place-${a.id}`}>
                    {t('map.place')}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      <section className="card">
        <h2>{t('map.legend')}</h2>
        {mode === 'status' ? (
          <ul className="legend" data-testid="map-legend">
            {AREA_STATUSES.map((s) => (
              <li key={s}>
                <StatusChip status={s} />
              </li>
            ))}
          </ul>
        ) : (
          <>
            <div className="heat-legend" data-testid="map-legend-heat">
              <span className="heat-end">{t('map.heatLow')}</span>
              <span className="heat-bar" aria-hidden="true">
                {[0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1].map((f) => (
                  <span key={f} style={{ background: heatColor(f) }} />
                ))}
              </span>
              <span className="heat-end">{t('map.heatHigh')}</span>
            </div>
            <p className="hint">{t('map.heatHint')}</p>
          </>
        )}
      </section>

      <section className="card">
        <h2>{t('dash.next')}</h2>
        {pipeline && pipeline.items.length > 0 ? (
          <>
            <p className="hint">{t('dash.nextPipeline', { date: formatDate(pipeline.generatedAt) })}</p>
            <ul className="list">
              {pipeline.items.map((item, i) => {
                const area = byId.get(item.areaId);
                return (
                  <li key={`${item.areaId}-${i}`} className="row static">
                    <span className="row-main">
                      {area ? areaName(area) : item.areaId}
                      <small>{item.reason}</small>
                    </span>
                  </li>
                );
              })}
            </ul>
            <p className="hint">{t('dash.nextLocal')}</p>
          </>
        ) : null}
        {next.length === 0 ? (
          <p className="muted">{t('dash.nextNone')}</p>
        ) : (
          <ol className="list numbered" data-testid="map-next">
            {next.map((r) => {
              const area = byId.get(r.areaId)!;
              return (
                <li key={r.areaId}>
                  <a className="row" href={`#/areas/${encodeURIComponent(r.areaId)}`}>
                    <span className="row-main">
                      {areaName(area)}
                      <small>{t(`reason.${r.reason}`, { n: r.photoCount })}</small>
                    </span>
                    <StatusChip status={area.status} />
                  </a>
                </li>
              );
            })}
          </ol>
        )}
      </section>

      {sheet === 'layer' ? <LayerSheet key={layer.id} layer={layer} onClose={() => setSheet(null)} /> : null}
      {sheet === 'new-layer' ? (
        <Sheet title={t('map.addLayer')} onClose={() => setSheet(null)}>
          <form
            className="form"
            onSubmit={(e) => {
              e.preventDefault();
              void createLayer();
            }}
          >
            <Field label={t('map.layerName')}>
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                maxLength={40}
                data-testid="new-layer-name"
                placeholder={t('map.layerPlaceholder')}
              />
            </Field>
            {error ? <Notice kind="error">{error}</Notice> : null}
            <button type="submit" className="btn primary" disabled={newName.trim() === ''} data-testid="new-layer-save">
              {t('common.save')}
            </button>
          </form>
        </Sheet>
      ) : null}
    </Screen>
  );
}
