import { useEffect, useRef, useState } from 'react';
import { useApp, useLive, useObjectUrl } from '../../components/app';
import { Icon } from '../../components/icons';
import { Notice, Screen, StatusChip, useErrorText } from '../../components/ui';
import { getModel, listAreaProgress, listAreas, listModelInfo } from '../../lib/db';
import type { ModelSlot } from '../../lib/types';
import type { ModelStats, ViewerHandle } from './threeViewer';

type Stage = Exclude<ModelSlot, 'preview'>;

/** Loads three.js on first use and shows one .glb with orbit, zoom and pan by touch. */
function ModelView({ blob, version }: { blob: Blob; version: string }) {
  const { t } = useApp();
  const errorText = useErrorText();
  const stage = useRef<HTMLDivElement>(null);
  const handle = useRef<ViewerHandle | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [stats, setStats] = useState<ModelStats | null>(null);

  useEffect(() => {
    let cancelled = false;
    setState('loading');
    setStats(null);
    void (async () => {
      try {
        const [{ createViewer }, buffer] = await Promise.all([import('./threeViewer'), blob.arrayBuffer()]);
        if (cancelled || !stage.current) return;
        const created = await createViewer(stage.current, buffer);
        if (cancelled) {
          created.dispose();
          return;
        }
        handle.current = created;
        setStats(created.stats);
        setState('ready');
      } catch (e) {
        if (cancelled) return;
        setError(errorText(e));
        setState('error');
      }
    })();
    return () => {
      cancelled = true;
      handle.current?.dispose();
      handle.current = null;
    };
    // Only a different model (identity or updatedAt), not a re-read of the same one.
  }, [version]);

  const fmt = (v: number): string => v.toFixed(2);
  return (
    <div className="viewer">
      <div ref={stage} className="viewer-stage" data-testid="viewer-stage" data-state={state}>
        {state === 'loading' ? <p className="viewer-msg">{t('viewer.loading')}</p> : null}
      </div>
      {state === 'error' ? <Notice kind="error" testId="viewer-error">{t('viewer.failed', { error })}</Notice> : null}
      <div className="btn-row">
        <button
          type="button"
          className="btn"
          disabled={state !== 'ready'}
          onClick={() => handle.current?.resetView()}
          data-testid="viewer-reset"
        >
          {t('viewer.reset')}
        </button>
      </div>
      {stats ? (
        <p className="hint" data-testid="viewer-stats">
          {t('viewer.stats', {
            meshes: stats.meshes,
            triangles: stats.triangles,
            x: fmt(stats.size.x),
            y: fmt(stats.size.y),
            z: fmt(stats.size.z),
          })}
        </p>
      ) : null}
      <p className="hint">{t('viewer.gestures')}</p>
    </div>
  );
}

function AreaModels({ areaId }: { areaId: string }) {
  const { t, areaName, formatDate, formatBytes } = useApp();
  const areas = useLive(listAreas);
  const info = useLive(listModelInfo);
  const [wanted, setWanted] = useState<Stage | null>(null);
  const available = (info ?? []).filter((m) => m.areaId === areaId);
  const has = (slot: ModelSlot): boolean => available.some((m) => m.slot === slot);
  // Newest reconstruction first unless the user picked a stage.
  const stage: Stage | null = wanted && has(wanted) ? wanted : has('stage2') ? 'stage2' : has('stage1') ? 'stage1' : null;
  const model = useLive(async () => (stage ? ((await getModel(areaId, stage)) ?? null) : null), [areaId, stage]);
  const preview = useLive(async () => (await getModel(areaId, 'preview')) ?? null, [areaId]);
  const previewUrl = useObjectUrl(preview?.blob);
  const area = areas?.find((a) => a.id === areaId);
  if (!info || !areas) return null;

  return (
    <section className="card" data-testid="viewer-area">
      <h2>{area ? areaName(area) : areaId}</h2>
      {area ? (
        <p>
          <StatusChip status={area.status} />
        </p>
      ) : null}
      <div className="segmented" role="tablist">
        {(['stage1', 'stage2'] as const).map((s) => (
          <button
            key={s}
            type="button"
            role="tab"
            aria-selected={stage === s}
            className={stage === s ? 'active' : ''}
            disabled={!has(s)}
            data-testid={`viewer-${s}`}
            onClick={() => setWanted(s)}
          >
            {t(`viewer.${s}`)}
          </button>
        ))}
      </div>
      {stage && model ? (
        <>
          <p className="hint">
            {formatBytes(model.bytes)} · {t('viewer.updated', { date: formatDate(model.updatedAt) })}
          </p>
          <ModelView
            key={`${model.key}|${model.updatedAt ?? ''}|${model.importedAt}`}
            version={`${model.key}|${model.updatedAt ?? ''}|${model.importedAt}`}
            blob={model.blob}
          />
        </>
      ) : null}
      {stage === null ? (
        previewUrl ? (
          <>
            <p className="hint">{t('viewer.previewOnly')}</p>
            <img className="viewer-preview" src={previewUrl} alt={t('viewer.preview')} data-testid="viewer-preview" />
          </>
        ) : (
          <Notice kind="info" testId="viewer-none">
            {t('viewer.none')}
          </Notice>
        )
      ) : previewUrl ? (
        <details>
          <summary>{t('viewer.preview')}</summary>
          <img className="viewer-preview" src={previewUrl} alt={t('viewer.preview')} />
        </details>
      ) : null}
    </section>
  );
}

export function ViewerScreen({ areaId }: { areaId: string | null }) {
  const { t, areaName } = useApp();
  const areas = useLive(listAreas);
  const info = useLive(listModelInfo);
  const progress = useLive(listAreaProgress);
  const fileInput = useRef<HTMLInputElement>(null);
  const [loose, setLoose] = useState<File | null>(null);

  const slotsByArea = new Map<string, ModelSlot[]>();
  for (const m of info ?? []) slotsByArea.set(m.areaId, [...(slotsByArea.get(m.areaId) ?? []), m.slot]);
  // Areas the pipeline has reported on, whether or not a model came along.
  const listed = (areas ?? []).filter((a) => slotsByArea.has(a.id) || (progress ?? []).some((p) => p.areaId === a.id));

  return (
    <Screen title={t('more.viewer')} back={areaId ? '/viewer' : '/more'}>
      <section className="card">
        <input
          ref={fileInput}
          className="visually-hidden"
          type="file"
          accept=".glb,model/gltf-binary"
          tabIndex={-1}
          data-testid="glb-input"
          onChange={(e) => {
            setLoose(e.currentTarget.files?.[0] ?? null);
            e.currentTarget.value = '';
          }}
        />
        <button type="button" className="btn" onClick={() => fileInput.current?.click()}>
          <Icon name="cube" size={20} /> {t('viewer.open')}
        </button>
        <p className="hint">{t('viewer.openHint')}</p>
      </section>

      {loose ? (
        <section className="card" data-testid="viewer-loose">
          <h2>{loose.name}</h2>
          <ModelView
            key={`${loose.name}-${loose.size}-${loose.lastModified}`}
            version={`${loose.name}-${loose.size}-${loose.lastModified}`}
            blob={loose}
          />
          <button type="button" className="btn" onClick={() => setLoose(null)}>
            {t('common.close')}
          </button>
        </section>
      ) : null}

      {areaId ? <AreaModels key={areaId} areaId={areaId} /> : null}

      <section className="card">
        <h2>{t('viewer.areas')}</h2>
        {listed.length === 0 ? (
          <p className="muted">{t('viewer.empty')}</p>
        ) : (
          <ul className="list" data-testid="viewer-list">
            {listed.map((a) => {
              const slots = slotsByArea.get(a.id) ?? [];
              const labels = slots.map((s) => t(`viewer.${s}`)).join(' · ');
              return (
                <li key={a.id}>
                  <a
                    className={a.id === areaId ? 'row selected' : 'row'}
                    href={`#/viewer/${encodeURIComponent(a.id)}`}
                    data-testid={`viewer-row-${a.id}`}
                  >
                    <span className="row-main">
                      {areaName(a)}
                      <small>{labels || t('viewer.noFiles')}</small>
                    </span>
                    <StatusChip status={a.status} />
                  </a>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </Screen>
  );
}
