import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useApp, useLive, useObjectUrl } from '../../components/app';
import { Icon } from '../../components/icons';
import { navigate } from '../../components/router';
import { ConfirmButton, Field, Notice, Screen, Sheet, StatusChip, useErrorText } from '../../components/ui';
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
import { MAP_GRID } from '../../lib/seed';
import { AREA_STATUSES, ROOT_AREA_IDS, type Area, type MapLayer, type MapRect } from '../../lib/types';

const MIN_SIZE = 2;
/** Drawing units per grid unit, so text sizes stay well above one unit. */
const U = 10;
const DEFAULT_SIZE = { w: 6, h: 4 };

interface Drag {
  areaId: string;
  mode: 'move' | 'resize';
  /** Pointer position in grid units when the drag began. */
  startX: number;
  startY: number;
  origin: MapRect;
  current: MapRect;
}

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));

function dragged(d: Drag, x: number, y: number): MapRect {
  const dx = Math.round(x - d.startX);
  const dy = Math.round(y - d.startY);
  if (d.mode === 'move') {
    return {
      ...d.origin,
      x: clamp(d.origin.x + dx, 0, MAP_GRID.width - d.origin.w),
      y: clamp(d.origin.y + dy, 0, MAP_GRID.height - d.origin.h),
    };
  }
  return {
    ...d.origin,
    w: clamp(d.origin.w + dx, MIN_SIZE, MAP_GRID.width - d.origin.x),
    h: clamp(d.origin.h + dy, MIN_SIZE, MAP_GRID.height - d.origin.y),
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
  const max = Math.max(2, Math.floor(width / 5));
  return label.length <= max ? label : `${label.slice(0, max - 1)}…`;
}

function MapCanvas({
  layer,
  areas,
  counts,
  editing,
  selected,
  onSelect,
}: {
  layer: MapLayer;
  areas: Area[];
  counts: Record<string, number>;
  editing: boolean;
  selected: string | null;
  onSelect: (areaId: string | null) => void;
}) {
  const { t, areaName } = useApp();
  const svgRef = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const background = useObjectUrl(layer.background);

  const toGrid = (e: ReactPointerEvent): { x: number; y: number } => {
    const box = svgRef.current!.getBoundingClientRect();
    return {
      x: ((e.clientX - box.left) / box.width) * MAP_GRID.width,
      y: ((e.clientY - box.top) / box.height) * MAP_GRID.height,
    };
  };

  const begin = (e: ReactPointerEvent, area: Area, mode: Drag['mode']): void => {
    if (!editing || !area.map) return;
    e.stopPropagation();
    svgRef.current?.setPointerCapture(e.pointerId);
    const p = toGrid(e);
    onSelect(area.id);
    setDrag({ areaId: area.id, mode, startX: p.x, startY: p.y, origin: area.map, current: area.map });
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
    if (current.x !== origin.x || current.y !== origin.y || current.w !== origin.w || current.h !== origin.h) {
      void updateArea(areaId, { map: current });
    }
  };

  const placed = areas.filter((a) => a.map?.layer === layer.id);
  const width = MAP_GRID.width * U;
  const height = MAP_GRID.height * U;

  return (
    <svg
      ref={svgRef}
      className={editing ? 'map editing' : 'map'}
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
      {background ? (
        <image href={background} width={width} height={height} preserveAspectRatio="xMidYMid meet" opacity="0.55" />
      ) : null}
      <rect width={width} height={height} fill="url(#map-grid)" />
      {placed.map((area) => {
        const r = drag?.areaId === area.id ? drag.current : area.map!;
        const isSelected = editing && selected === area.id;
        const x = r.x * U;
        const y = r.y * U;
        const w = r.w * U;
        const h = r.h * U;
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
            <rect
              x={x + 1}
              y={y + 1}
              width={w - 2}
              height={h - 2}
              rx="2.5"
              className={isSelected ? 'map-rect selected' : 'map-rect'}
              style={{ fill: `var(--st-${area.status})` }}
            />
            <text x={x + 4.5} y={y + 12} className="map-label">
              {fitLabel(areaName(area), w - 7)}
            </text>
            {r.h >= 3 ? (
              <text x={x + 4.5} y={y + 22} className="map-sub">
                {fitLabel(t('common.photoCount', { n: counts[area.id] ?? 0 }), w - 7)}
              </text>
            ) : null}
            {isSelected ? (
              <g onPointerDown={(e) => begin(e, area, 'resize')} data-testid={`map-resize-${area.id}`}>
                {/* Generous invisible hit area around the small visible handle. */}
                <rect x={x + w - 16} y={y + h - 16} width="22" height="22" fill="transparent" />
                <rect x={x + w - 9} y={y + h - 9} width="9" height="9" rx="1.5" className="map-handle" />
              </g>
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
          <span className="field-hint">{t('map.backgroundHint')}</span>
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
            <button
              type="button"
              className="btn"
              disabled={!layer.background}
              onClick={() => void run(() => updateLayer(layer.id, { background: null }))}
            >
              {t('map.backgroundRemove')}
            </button>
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
  const layers = useLive(listLayers);
  const areas = useLive(listAreas);
  const counts = useLive(photoCountsByArea);
  const pipeline = useLive(getRecommendations);
  const [layerId, setLayerId] = useState('site');
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [sheet, setSheet] = useState<'layer' | 'new-layer' | null>(null);
  const [newName, setNewName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const layer = layers?.find((l) => l.id === layerId) ?? layers?.[0];
  useEffect(() => {
    setSelected(null);
  }, [layerId, editing]);

  if (!layers || !areas || !counts || !layer) return <Screen title={t('tab.map')}>{null}</Screen>;

  const scannable = areas.filter((a) => !ROOT_AREA_IDS.includes(a.id));
  const unplaced = scannable.filter((a) => a.map === null || !layers.some((l) => l.id === a.map?.layer));
  const selectedArea = scannable.find((a) => a.id === selected && a.map?.layer === layer.id);
  const next = recommendNext(areas, counts, 8);
  const byId = new Map(areas.map((a) => [a.id, a]));

  const place = (area: Area): void => {
    const taken = scannable.flatMap((a) => (a.map?.layer === layer.id ? [a.map] : []));
    void updateArea(area.id, { map: { layer: layer.id, ...freeSpot(taken), ...DEFAULT_SIZE } });
    setSelected(area.id);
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
      action={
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
      }
    >
      <Notice kind="warn" testId="map-disclaimer">
        {t('map.disclaimer')}
      </Notice>

      <div className="layer-tabs" role="tablist" aria-label={t('map.layers')}>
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
      </div>

      <div className="map-wrap card flush">
        <MapCanvas layer={layer} areas={scannable} counts={counts} editing={editing} selected={selected} onSelect={setSelected} />
      </div>
      <p className="hint">{editing ? t('map.editHint') : t('map.viewHint')}</p>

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
        <ul className="legend" data-testid="map-legend">
          {AREA_STATUSES.map((s) => (
            <li key={s}>
              <StatusChip status={s} />
            </li>
          ))}
        </ul>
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
