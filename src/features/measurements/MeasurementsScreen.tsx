import { useEffect, useState } from 'react';
import { AreaPicker } from '../../components/AreaPicker';
import { PhotoThumb } from '../../components/PhotoThumb';
import { useApp, useLive } from '../../components/app';
import { Icon } from '../../components/icons';
import { navigate, type Route } from '../../components/router';
import { ConfirmButton, Field, Notice, parseDecimal, Screen, Sheet, useErrorText } from '../../components/ui';
import {
  addMeasurement,
  deleteMeasurement,
  getActiveAreaId,
  getActiveSession,
  listAreas,
  listMeasurements,
  listPhotos,
  saveMeasurement,
} from '../../lib/db';
import { QUANTITIES, UNITS, type Measurement, type Quantity, type Unit } from '../../lib/types';

interface Draft {
  id: string | null;
  areaId: string | null;
  objectLabel: string;
  quantity: Quantity;
  value: string;
  unit: Unit;
  notes: string;
  photoId: string | null;
}

function MeasurementForm({ initial, onClose }: { initial: Draft; onClose: () => void }) {
  const { t, formatDate } = useApp();
  const errorText = useErrorText();
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const existing = useLive(listMeasurements);
  const photos = useLive(
    async () => (draft.areaId ? listPhotos({ areaId: draft.areaId }) : []),
    [draft.areaId],
  );
  const set = (patch: Partial<Draft>): void => setDraft((d) => ({ ...d, ...patch }));
  const value = parseDecimal(draft.value);

  const save = async (): Promise<void> => {
    if (!draft.areaId || value === null) return;
    const fields = {
      areaId: draft.areaId,
      objectLabel: draft.objectLabel.trim(),
      quantity: draft.quantity,
      value,
      unit: draft.unit,
      notes: draft.notes.trim(),
      photoId: draft.photoId,
    };
    try {
      const current = draft.id ? existing?.find((m) => m.id === draft.id) : undefined;
      if (current) await saveMeasurement({ ...current, ...fields });
      else await addMeasurement({ ...fields, sessionId: (await getActiveSession())?.id ?? null });
      onClose();
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <Sheet title={draft.id ? t('meas.edit') : t('meas.add')} onClose={onClose}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="field">
          <span className="field-label">{t('scan.area')}</span>
          <AreaPicker value={draft.areaId} onChange={(areaId) => set({ areaId, photoId: null })} testId="m-area" />
        </div>
        <Field label={t('meas.object')} hint={t('meas.objectHint')}>
          <input
            type="text"
            value={draft.objectLabel}
            onChange={(e) => set({ objectLabel: e.target.value })}
            data-testid="m-object"
            maxLength={80}
          />
        </Field>
        <div className="grid3">
          <Field label={t('meas.quantity')}>
            <select value={draft.quantity} onChange={(e) => set({ quantity: e.target.value as Quantity })} data-testid="m-quantity">
              {QUANTITIES.map((q) => (
                <option key={q} value={q}>
                  {t(`quantity.${q}`)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('meas.value')}>
            <input
              type="text"
              inputMode="decimal"
              value={draft.value}
              onChange={(e) => set({ value: e.target.value })}
              data-testid="m-value"
              required
            />
          </Field>
          <Field label={t('meas.unit')}>
            <select value={draft.unit} onChange={(e) => set({ unit: e.target.value as Unit })} data-testid="m-unit">
              {UNITS.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label={t('common.notes')}>
          <textarea rows={2} value={draft.notes} onChange={(e) => set({ notes: e.target.value })} data-testid="m-notes" />
        </Field>
        {photos && photos.length > 0 ? (
          <div className="field">
            <span className="field-label">{t('meas.photo')}</span>
            <div className="thumb-strip">
              {photos.map((p) => (
                <button
                  type="button"
                  key={p.id}
                  className={p.id === draft.photoId ? 'thumb-choice selected' : 'thumb-choice'}
                  aria-pressed={p.id === draft.photoId}
                  onClick={() => set({ photoId: p.id === draft.photoId ? null : p.id })}
                >
                  <PhotoThumb photoId={p.id} alt={formatDate(p.capturedAt)} />
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {draft.value.trim() !== '' && value === null ? <Notice kind="error">{t('meas.invalid')}</Notice> : null}
        {error ? <Notice kind="error">{error}</Notice> : null}
        <button type="submit" className="btn primary" disabled={!draft.areaId || value === null} data-testid="m-save">
          {t('common.save')}
        </button>
      </form>
    </Sheet>
  );
}

function toDraft(m: Measurement): Draft {
  return {
    id: m.id,
    areaId: m.areaId,
    objectLabel: m.objectLabel,
    quantity: m.quantity,
    value: String(m.value),
    unit: m.unit,
    notes: m.notes,
    photoId: m.photoId,
  };
}

function blank(areaId: string | null, photoId: string | null): Draft {
  return { id: null, areaId, objectLabel: '', quantity: 'height', value: '', unit: 'cm', notes: '', photoId };
}

export function MeasurementsScreen({ route }: { route: Route }) {
  const { t, areaName } = useApp();
  const measurements = useLive(listMeasurements);
  const areas = useLive(listAreas);
  const activeAreaId = useLive(getActiveAreaId);
  const [draft, setDraft] = useState<Draft | null>(null);

  // Opened from an area or a photo: start with that context filled in, then drop the query.
  useEffect(() => {
    if (route.params.get('new') !== '1') return;
    setDraft(blank(route.params.get('area'), route.params.get('photo')));
    navigate('/measurements', true);
  }, [route]);

  const byId = new Map((areas ?? []).map((a) => [a.id, a]));

  return (
    <Screen
      title={t('more.measurements')}
      back="/more"
      action={
        <button
          type="button"
          className="icon-btn"
          aria-label={t('meas.add')}
          data-testid="m-add"
          onClick={() => setDraft(blank(activeAreaId ?? null, null))}
        >
          <Icon name="plus" />
        </button>
      }
    >
      {measurements && measurements.length === 0 ? <Notice kind="info">{t('meas.empty')}</Notice> : null}
      <ul className="list card flush" data-testid="m-list">
        {(measurements ?? []).map((m) => {
          const area = byId.get(m.areaId);
          return (
            <li key={m.id} className="row static" data-testid="m-item">
              <button type="button" className="row-main as-button" onClick={() => setDraft(toDraft(m))}>
                <span>
                  {m.objectLabel || t('meas.noObject')} · {t(`quantity.${m.quantity}`)}{' '}
                  <strong>
                    {m.value} {m.unit}
                  </strong>
                </span>
                <small>
                  {area ? areaName(area) : m.areaId}
                  {m.notes ? ` · ${m.notes}` : ''}
                  {m.photoId ? ` · ${t('meas.hasPhoto')}` : ''}
                </small>
              </button>
              <ConfirmButton label={t('common.delete')} onConfirm={() => void deleteMeasurement(m.id)} />
            </li>
          );
        })}
      </ul>
      <button type="button" className="btn primary" onClick={() => setDraft(blank(activeAreaId ?? null, null))}>
        <Icon name="plus" size={20} /> {t('meas.add')}
      </button>
      {draft ? <MeasurementForm key={draft.id ?? 'new'} initial={draft} onClose={() => setDraft(null)} /> : null}
    </Screen>
  );
}
