import { useEffect, useState } from 'react';
import { PhotoThumb } from '../../components/PhotoThumb';
import { useApp, useLive } from '../../components/app';
import { Icon } from '../../components/icons';
import { navigate } from '../../components/router';
import { ConfirmButton, Field, Notice, Screen, StatusChip, useErrorText } from '../../components/ui';
import {
  deleteArea,
  getAreaProgress,
  listAreas,
  listCorrections,
  listMeasurements,
  listModelInfo,
  listPhotos,
  setActiveAreaId,
  updateArea,
} from '../../lib/db';
import { APP_STATUSES, ROOT_AREA_IDS, type AreaKind, type AreaStatus } from '../../lib/types';
import { AddAreaSheet, USER_KINDS } from './AreasScreen';

const PREVIEW_PHOTOS = 12;

export function AreaDetail({ areaId }: { areaId: string }) {
  const { t, areaName, formatDate } = useApp();
  const errorText = useErrorText();
  const areas = useLive(listAreas);
  const photos = useLive(() => listPhotos({ areaId }), [areaId]);
  const measurements = useLive(listMeasurements);
  const corrections = useLive(listCorrections);
  const progress = useLive(() => getAreaProgress(areaId), [areaId]);
  const models = useLive(listModelInfo);
  const area = areas?.find((a) => a.id === areaId);

  const [name, setName] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    if (area) {
      setName(area.name);
      setNotes(area.notes);
    }
    // Reset the form only when another area is shown, not on every background update.
  }, [area?.id]);

  if (!areas) return <Screen title="" back="/areas">{null}</Screen>;
  if (!area) {
    return (
      <Screen title={t('areas.missing')} back="/areas">
        <Notice kind="error">{t('areas.missing')}</Notice>
      </Screen>
    );
  }

  const root = ROOT_AREA_IDS.includes(area.id);
  const children = areas.filter((a) => a.parentId === area.id);
  const parent = areas.find((a) => a.id === area.parentId);
  const areaMeasurements = (measurements ?? []).filter((m) => m.areaId === area.id);
  const areaCorrections = (corrections ?? []).filter((c) => c.areaId === area.id);
  const hasModel = (models ?? []).some((m) => m.areaId === area.id);
  const statusOptions: AreaStatus[] = APP_STATUSES.includes(area.status)
    ? [...APP_STATUSES]
    : [area.status, ...APP_STATUSES];
  const dirty = name !== area.name || notes !== area.notes;

  const run = async (action: () => Promise<unknown>): Promise<void> => {
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(errorText(e));
    }
  };

  const saveText = (): Promise<void> =>
    run(async () => {
      await updateArea(area.id, { name, notes });
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    });

  return (
    <Screen title={areaName(area)} back="/areas">
      <section className="card">
        <p className="muted">
          {parent && parent.id !== 'school' ? `${areaName(parent)} · ` : ''}
          {t(`kind.${area.kind}`)} · {t(`domain.${area.domain}`)} · <code>{area.id}</code>
        </p>
        {root ? (
          <p className="hint">{t('areas.rootHint')}</p>
        ) : (
          <>
            <Field label={t('areas.status')} hint={t('areas.statusHint')}>
              <select
                value={area.status}
                data-testid="area-status"
                onChange={(e) => void run(() => updateArea(area.id, { status: e.target.value as AreaStatus }))}
              >
                {statusOptions.map((s) => (
                  <option key={s} value={s} disabled={!APP_STATUSES.includes(s)}>
                    {t(`status.${s}`)}
                  </option>
                ))}
              </select>
            </Field>
            <button
              type="button"
              className="btn primary"
              data-testid="area-activate"
              onClick={() =>
                void run(async () => {
                  await setActiveAreaId(area.id);
                  navigate('/scan');
                })
              }
            >
              <Icon name="camera" size={20} /> {t('areas.scanHere')}
            </button>
          </>
        )}
      </section>

      {root ? null : (
        <section className="card">
          <Field label={t('areas.name')}>
            <input type="text" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} data-testid="area-edit-name" />
          </Field>
          {area.custom ? (
            <Field label={t('areas.kind')}>
              <select
                value={area.kind}
                onChange={(e) => void run(() => updateArea(area.id, { kind: e.target.value as AreaKind }))}
              >
                {USER_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t(`kind.${k}`)}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
          <Field label={t('common.notes')}>
            <textarea value={notes} rows={3} onChange={(e) => setNotes(e.target.value)} data-testid="area-notes" />
          </Field>
          <button type="button" className="btn" disabled={!dirty || name.trim() === ''} onClick={() => void saveText()} data-testid="area-save-text">
            {saved ? t('common.saved') : t('common.save')}
          </button>
        </section>
      )}

      {error ? <Notice kind="error">{error}</Notice> : null}

      {progress ? (
        <section className="card">
          <h2>{t('areas.pipeline')}</h2>
          <p className="muted">{t('areas.pipelineFrom', { date: formatDate(progress.generatedAt) })}</p>
          <p>
            <StatusChip status={area.status} />
          </p>
          {progress.photoCount !== null ? <p>{t('areas.pipelinePhotos', { n: progress.photoCount })}</p> : null}
          {progress.pipelineNotes ? <p className="quote">{progress.pipelineNotes}</p> : null}
          {hasModel ? (
            <a className="btn" href={`#/viewer/${encodeURIComponent(area.id)}`}>
              <Icon name="cube" size={20} /> {t('areas.openModel')}
            </a>
          ) : null}
        </section>
      ) : null}

      {root ? null : (
        <section className="card">
          <h2>
            {t('dash.photos')} <span className="count">{photos?.length ?? 0}</span>
          </h2>
          {photos && photos.length > 0 ? (
            <div className="thumb-grid">
              {photos.slice(-PREVIEW_PHOTOS).map((p) => (
                <a key={p.id} href={`#/photos/${p.id}`}>
                  <PhotoThumb photoId={p.id} alt={formatDate(p.capturedAt)} />
                </a>
              ))}
            </div>
          ) : (
            <p className="muted">{t('areas.noPhotos')}</p>
          )}
          {photos && photos.length > PREVIEW_PHOTOS ? (
            <p className="hint">{t('areas.latestPhotos', { n: PREVIEW_PHOTOS })}</p>
          ) : null}
        </section>
      )}

      {root ? null : (
        <section className="card">
          <h2>
            {t('dash.measurements')} <span className="count">{areaMeasurements.length}</span>
          </h2>
          <ul className="list">
            {areaMeasurements.map((m) => (
              <li key={m.id} className="row static">
                <span className="row-main">
                  {m.objectLabel || t('meas.noObject')} · {t(`quantity.${m.quantity}`)}
                  <small>{m.notes}</small>
                </span>
                <strong>
                  {m.value} {m.unit}
                </strong>
              </li>
            ))}
          </ul>
          <a className="btn" href={`#/measurements?area=${encodeURIComponent(area.id)}&new=1`}>
            <Icon name="ruler" size={20} /> {t('meas.add')}
          </a>
        </section>
      )}

      {root ? null : (
        <section className="card">
          <h2>
            {t('dash.corrections')} <span className="count">{areaCorrections.length}</span>
          </h2>
          <ul className="list">
            {areaCorrections.map((c) => (
              <li key={c.id}>
                <a className="row" href={`#/corrections/${c.id}`}>
                  <span className="row-main">
                    {c.objectLabel || t('meas.noObject')}
                    <small>{c.text}</small>
                  </span>
                  <span className="chip">{t(`cstatus.${c.status}`)}</span>
                </a>
              </li>
            ))}
          </ul>
          <a className="btn" href={`#/corrections?area=${encodeURIComponent(area.id)}&new=1`}>
            <Icon name="edit" size={20} /> {t('corr.add')}
          </a>
        </section>
      )}

      <section className="card">
        <h2>
          {t('areas.children')} <span className="count">{children.length}</span>
        </h2>
        <ul className="list">
          {children.map((c) => (
            <li key={c.id}>
              <a className="row" href={`#/areas/${encodeURIComponent(c.id)}`}>
                <span className="row-main">{areaName(c)}</span>
                {ROOT_AREA_IDS.includes(c.id) ? null : <StatusChip status={c.status} />}
              </a>
            </li>
          ))}
        </ul>
        {area.id === 'school' ? null : (
          <button type="button" className="btn" onClick={() => setAdding(true)} data-testid="area-add-child">
            <Icon name="plus" size={20} /> {t('areas.addChild')}
          </button>
        )}
      </section>

      {area.custom ? (
        <section className="card">
          <ConfirmButton
            label={t('areas.delete')}
            testId="area-delete"
            onConfirm={() =>
              void run(async () => {
                await deleteArea(area.id);
                navigate('/areas', true);
              })
            }
          />
          <p className="hint">{t('areas.deleteHint')}</p>
        </section>
      ) : null}

      {adding ? <AddAreaSheet parentId={area.id} onClose={() => setAdding(false)} /> : null}
    </Screen>
  );
}
