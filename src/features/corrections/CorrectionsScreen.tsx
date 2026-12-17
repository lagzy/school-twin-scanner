import { useEffect, useRef, useState } from 'react';
import { AreaPicker } from '../../components/AreaPicker';
import { useApp, useLive, useObjectUrl } from '../../components/app';
import { Icon } from '../../components/icons';
import { navigate, type Route } from '../../components/router';
import { ConfirmButton, Field, Notice, Screen, Sheet, useErrorText } from '../../components/ui';
import {
  addCorrection,
  addCorrectionPhoto,
  deleteCorrection,
  deleteCorrectionPhoto,
  getActiveAreaId,
  getCorrection,
  listAreas,
  listCorrectionPhotos,
  listCorrections,
  listMeasurements,
  updateCorrection,
} from '../../lib/db';
import { blobBytes } from '../../lib/hash';
import {
  CORRECTION_STATUSES,
  type CorrectionPhoto,
  type CorrectionStatus,
  type Measurement,
} from '../../lib/types';

/** Checkbox list of measurements; those of the correction's own area come first. */
function MeasurementLinks({
  areaId,
  selected,
  onChange,
}: {
  areaId: string | null;
  selected: string[];
  onChange: (ids: string[]) => void;
}) {
  const { t, areaName } = useApp();
  const measurements = useLive(listMeasurements);
  const areas = useLive(listAreas);
  if (!measurements || measurements.length === 0) return <p className="hint">{t('corr.noMeasurements')}</p>;
  const rank = (m: Measurement): number => (m.areaId === areaId ? 0 : 1);
  const sorted = [...measurements].sort((a, b) => rank(a) - rank(b));
  return (
    <ul className="list">
      {sorted.map((m) => {
        const area = areas?.find((a) => a.id === m.areaId);
        const checked = selected.includes(m.id);
        return (
          <li key={m.id}>
            <label className="row check">
              <input
                type="checkbox"
                checked={checked}
                data-testid="c-measurement"
                onChange={() => onChange(checked ? selected.filter((id) => id !== m.id) : [...selected, m.id])}
              />
              <span className="row-main">
                {m.objectLabel || t('meas.noObject')} · {t(`quantity.${m.quantity}`)} {m.value} {m.unit}
                <small>{area ? areaName(area) : m.areaId}</small>
              </span>
            </label>
          </li>
        );
      })}
    </ul>
  );
}

function NewCorrectionSheet({ areaId, onClose }: { areaId: string | null; onClose: () => void }) {
  const { t } = useApp();
  const errorText = useErrorText();
  const [area, setArea] = useState(areaId);
  const [objectLabel, setObjectLabel] = useState('');
  const [text, setText] = useState('');
  const [measurementIds, setMeasurementIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const save = async (): Promise<void> => {
    if (!area) return;
    try {
      const c = await addCorrection({ areaId: area, objectLabel: objectLabel.trim(), text: text.trim(), measurementIds });
      onClose();
      navigate(`/corrections/${c.id}`);
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <Sheet title={t('corr.add')} onClose={onClose}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="field">
          <span className="field-label">{t('scan.area')}</span>
          <AreaPicker value={area} onChange={setArea} testId="c-area" />
        </div>
        <Field label={t('meas.object')} hint={t('meas.objectHint')}>
          <input type="text" value={objectLabel} onChange={(e) => setObjectLabel(e.target.value)} data-testid="c-object" maxLength={80} />
        </Field>
        <Field label={t('corr.text')} hint={t('corr.textHint')}>
          <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} data-testid="c-text" required />
        </Field>
        <div className="field">
          <span className="field-label">{t('corr.measurements')}</span>
          <MeasurementLinks areaId={area} selected={measurementIds} onChange={setMeasurementIds} />
        </div>
        <p className="hint">{t('corr.photosAfter')}</p>
        {error ? <Notice kind="error">{error}</Notice> : null}
        <button type="submit" className="btn primary" disabled={!area || text.trim() === ''} data-testid="c-save">
          {t('common.save')}
        </button>
      </form>
    </Sheet>
  );
}

export function CorrectionsScreen({ route }: { route: Route }) {
  const { t, areaName, formatDate } = useApp();
  const corrections = useLive(listCorrections);
  const areas = useLive(listAreas);
  const activeAreaId = useLive(getActiveAreaId);
  const [adding, setAdding] = useState<{ areaId: string | null } | null>(null);

  // Opened from an area: start with that area filled in, then drop the query.
  useEffect(() => {
    if (route.params.get('new') !== '1') return;
    setAdding({ areaId: route.params.get('area') });
    navigate('/corrections', true);
  }, [route]);

  return (
    <Screen
      title={t('more.corrections')}
      back="/more"
      action={
        <button
          type="button"
          className="icon-btn"
          aria-label={t('corr.add')}
          data-testid="c-add"
          onClick={() => setAdding({ areaId: activeAreaId ?? null })}
        >
          <Icon name="plus" />
        </button>
      }
    >
      <p className="hint">{t('corr.intro')}</p>
      {corrections && corrections.length === 0 ? <Notice kind="info">{t('corr.empty')}</Notice> : null}
      <ul className="list card flush" data-testid="c-list">
        {(corrections ?? []).map((c) => {
          const area = areas?.find((a) => a.id === c.areaId);
          return (
            <li key={c.id} data-testid="c-item">
              <a className="row" href={`#/corrections/${c.id}`}>
                <span className="row-main">
                  {area ? areaName(area) : c.areaId}
                  {c.objectLabel ? ` · ${c.objectLabel}` : ''}
                  <small>{c.text}</small>
                  <small>{formatDate(c.updatedAt)}</small>
                </span>
                <span className={`chip cstatus-${c.status}`}>{t(`cstatus.${c.status}`)}</span>
              </a>
            </li>
          );
        })}
      </ul>
      <button type="button" className="btn primary" onClick={() => setAdding({ areaId: activeAreaId ?? null })}>
        <Icon name="plus" size={20} /> {t('corr.add')}
      </button>
      {adding ? <NewCorrectionSheet areaId={adding.areaId} onClose={() => setAdding(null)} /> : null}
    </Screen>
  );
}

function ReferencePhoto({ photo }: { photo: CorrectionPhoto }) {
  const { t } = useApp();
  const url = useObjectUrl(photo.blob);
  return (
    <div className="ref-photo" data-testid="c-photo">
      {url ? <img src={url} alt={photo.key} /> : null}
      <ConfirmButton label={t('common.delete')} onConfirm={() => void deleteCorrectionPhoto(photo.key)} />
    </div>
  );
}

export function CorrectionDetail({ correctionId }: { correctionId: string }) {
  const { t, formatDate } = useApp();
  const errorText = useErrorText();
  const correction = useLive(async () => (await getCorrection(correctionId)) ?? null, [correctionId]);
  const photos = useLive(() => listCorrectionPhotos(correctionId), [correctionId]);
  const fileInput = useRef<HTMLInputElement>(null);
  const [objectLabel, setObjectLabel] = useState('');
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (correction) {
      setObjectLabel(correction.objectLabel);
      setText(correction.text);
    }
    // Reset the text fields when another correction is shown.
  }, [correction?.id]);

  if (correction === undefined) return <Screen title="" back="/corrections">{null}</Screen>;
  if (correction === null) {
    return (
      <Screen title={t('corr.missing')} back="/corrections">
        <Notice kind="error">{t('corr.missing')}</Notice>
      </Screen>
    );
  }

  const dirty = objectLabel !== correction.objectLabel || text !== correction.text;
  const run = async (action: () => Promise<unknown>): Promise<void> => {
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(errorText(e));
    }
  };

  const attach = (input: HTMLInputElement): void => {
    const files = [...(input.files ?? [])];
    input.value = '';
    void run(async () => {
      // Stored byte for byte, like scan photos.
      for (const file of files) await addCorrectionPhoto(correction.id, await blobBytes(file), file.type);
    });
  };

  return (
    <Screen title={t('corr.title')} back="/corrections">
      <section className="card">
        <p className="muted">
          <code>{correction.id}</code> · {t('corr.updated')} {formatDate(correction.updatedAt)}
        </p>
        <Field label={t('corr.status')}>
          <select
            value={correction.status}
            data-testid="c-status"
            onChange={(e) => void run(() => updateCorrection(correction.id, { status: e.target.value as CorrectionStatus }))}
          >
            {CORRECTION_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`cstatus.${s}`)}
              </option>
            ))}
          </select>
        </Field>
        <div className="field">
          <span className="field-label">{t('scan.area')}</span>
          <AreaPicker
            value={correction.areaId}
            onChange={(areaId) => void run(() => updateCorrection(correction.id, { areaId }))}
            testId="c-edit-area"
          />
        </div>
        <Field label={t('meas.object')}>
          <input type="text" value={objectLabel} onChange={(e) => setObjectLabel(e.target.value)} maxLength={80} />
        </Field>
        <Field label={t('corr.text')}>
          <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} data-testid="c-edit-text" />
        </Field>
        <button
          type="button"
          className="btn"
          disabled={!dirty || text.trim() === ''}
          onClick={() => void run(() => updateCorrection(correction.id, { objectLabel: objectLabel.trim(), text: text.trim() }))}
        >
          {t('common.save')}
        </button>
      </section>

      {correction.resolution ? (
        <section className="card">
          <h2>{t('corr.resolution')}</h2>
          <p className="quote" data-testid="c-resolution">{correction.resolution}</p>
        </section>
      ) : null}

      <section className="card">
        <h2>{t('corr.measurements')}</h2>
        <MeasurementLinks
          areaId={correction.areaId}
          selected={correction.measurementIds}
          onChange={(measurementIds) => void run(() => updateCorrection(correction.id, { measurementIds }))}
        />
      </section>

      <section className="card">
        <h2>
          {t('corr.photos')} <span className="count">{photos?.length ?? 0}</span>
        </h2>
        <div className="ref-grid">{(photos ?? []).map((p) => <ReferencePhoto key={p.key} photo={p} />)}</div>
        <input
          ref={fileInput}
          className="visually-hidden"
          type="file"
          accept="image/*"
          multiple
          tabIndex={-1}
          data-testid="c-photo-input"
          onChange={(e) => attach(e.currentTarget)}
        />
        <button type="button" className="btn" onClick={() => fileInput.current?.click()}>
          <Icon name="image" size={20} /> {t('corr.addPhoto')}
        </button>
      </section>

      {error ? <Notice kind="error">{error}</Notice> : null}

      <section className="card">
        <ConfirmButton
          label={t('corr.delete')}
          testId="c-delete"
          onConfirm={() => {
            void deleteCorrection(correction.id).then(() => navigate('/corrections', true));
          }}
        />
      </section>
    </Screen>
  );
}
