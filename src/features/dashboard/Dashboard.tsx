import { useEffect, useState } from 'react';
import { useApp, useLive } from '../../components/app';
import { Notice, Screen, StatusChip } from '../../components/ui';
import {
  getActiveSession,
  getRecommendations,
  getTotals,
  listAreas,
  listPhotos,
  photoCountsByArea,
} from '../../lib/db';
import { overallProgress, recommendNext, statusCounts } from '../../lib/recommend';
import { AREA_STATUSES } from '../../lib/types';

interface StorageInfo {
  usage: number | null;
  quota: number | null;
  persisted: boolean | null;
}

async function readStorage(): Promise<StorageInfo> {
  const storage = navigator.storage;
  if (!storage) return { usage: null, quota: null, persisted: null };
  const estimate = typeof storage.estimate === 'function' ? await storage.estimate() : {};
  const persisted = typeof storage.persisted === 'function' ? await storage.persisted() : null;
  return { usage: estimate.usage ?? null, quota: estimate.quota ?? null, persisted };
}

function StorageCard() {
  const { t, formatBytes } = useApp();
  const [info, setInfo] = useState<StorageInfo | null>(null);
  const [refused, setRefused] = useState(false);
  // Usage changes with every photo; reading it again on each data change keeps it current.
  const totals = useLive(getTotals);
  useEffect(() => {
    let alive = true;
    void readStorage().then((i) => {
      if (alive) setInfo(i);
    });
    return () => {
      alive = false;
    };
  }, [totals?.photos]);

  const requestPersistence = async (): Promise<void> => {
    if (typeof navigator.storage?.persist !== 'function') {
      setRefused(true);
      return;
    }
    const granted = await navigator.storage.persist();
    setRefused(!granted);
    setInfo(await readStorage());
  };

  return (
    <section className="card">
      <h2>{t('dash.storage')}</h2>
      <p data-testid="storage-usage">
        {info && info.usage !== null
          ? t('dash.storageUsed', {
              used: formatBytes(info.usage),
              quota: info.quota !== null ? formatBytes(info.quota) : '?',
            })
          : t('dash.storageUnknown')}
      </p>
      {info && info.usage !== null && info.quota ? (
        <div className="progress small">
          <div style={{ width: `${Math.min(100, (info.usage / info.quota) * 100)}%` }} />
        </div>
      ) : null}
      <p className="hint">
        {info?.persisted === true
          ? t('dash.persisted')
          : info?.persisted === false
            ? t('dash.notPersisted')
            : t('dash.persistUnknown')}
      </p>
      {info?.persisted === true ? null : (
        <button type="button" className="btn" data-testid="persist" onClick={() => void requestPersistence()}>
          {t('dash.persist')}
        </button>
      )}
      {refused ? <Notice kind="warn">{t('dash.persistRefused')}</Notice> : null}
    </section>
  );
}

export function Dashboard() {
  const { t, areaName, formatDate } = useApp();
  const totals = useLive(getTotals);
  const areas = useLive(listAreas);
  const counts = useLive(photoCountsByArea);
  const active = useLive(getActiveSession);
  const pipeline = useLive(getRecommendations);
  const sessionPhotos = useLive(
    async () => (active ? (await listPhotos({ sessionId: active.id })).length : 0),
    [active?.id],
  );
  if (!totals || !areas || !counts) return <Screen title={t('app.name')}>{null}</Screen>;

  const progress = overallProgress(areas);
  const perStatus = statusCounts(areas);
  const scannable = Object.values(perStatus).reduce((a, b) => a + b, 0);
  const next = recommendNext(areas, counts, 5);
  const byId = new Map(areas.map((a) => [a.id, a]));

  return (
    <Screen title={t('app.name')}>
      <section className="card">
        <h2>{t('dash.progress')}</h2>
        <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
          <div style={{ width: `${progress * 100}%` }} />
        </div>
        <p className="progress-label">
          <strong data-testid="progress-percent">{Math.round(progress * 100)} %</strong>
          <span className="muted">{t('dash.progressHint')}</span>
        </p>
      </section>

      <section className="stat-grid">
        <a className="stat" href="#/areas">
          <strong data-testid="total-areas">{scannable}</strong>
          <span>{t('dash.areas')}</span>
        </a>
        <a className="stat" href="#/scan">
          <strong data-testid="total-photos">{totals.photos}</strong>
          <span>{t('dash.photos')}</span>
        </a>
        <a className="stat" href="#/measurements">
          <strong data-testid="total-measurements">{totals.measurements}</strong>
          <span>{t('dash.measurements')}</span>
        </a>
        <a className="stat" href="#/corrections">
          <strong data-testid="total-corrections">{totals.corrections}</strong>
          <span>{t('dash.corrections')}</span>
        </a>
      </section>

      <section className="card">
        <h2>{t('dash.session')}</h2>
        {active ? (
          <>
            <p>
              <strong data-testid="active-session-name">{active.name}</strong>
            </p>
            <p className="muted">
              {t('dash.sessionSince', { date: formatDate(active.startedAt) })} ·{' '}
              {t('common.photoCount', { n: sessionPhotos ?? 0 })}
            </p>
            <a className="btn primary" href="#/scan">
              {t('dash.continue')}
            </a>
          </>
        ) : (
          <>
            <p className="muted">{t('dash.noSession', { n: totals.sessions })}</p>
            <a className="btn primary" href="#/scan" data-testid="dash-start">
              {t('dash.start')}
            </a>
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
                  <li key={`${item.areaId}-${i}`}>
                    <a className="row" href={`#/areas/${encodeURIComponent(item.areaId)}`}>
                      <span className="row-main">
                        {area ? areaName(area) : item.areaId}
                        <small>{item.reason}</small>
                      </span>
                    </a>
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
          <ul className="list" data-testid="next-list">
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
          </ul>
        )}
      </section>

      <section className="card">
        <h2>{t('dash.byStatus')}</h2>
        <ul className="status-list">
          {AREA_STATUSES.map((s) => (
            <li key={s}>
              <StatusChip status={s} />
              <strong data-testid={`status-count-${s}`}>{perStatus[s]}</strong>
            </li>
          ))}
        </ul>
      </section>

      <StorageCard />
    </Screen>
  );
}
