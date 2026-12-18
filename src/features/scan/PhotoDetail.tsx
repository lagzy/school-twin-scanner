import { useEffect, useState } from 'react';
import { AreaPicker } from '../../components/AreaPicker';
import { useApp, useLive, useObjectUrl } from '../../components/app';
import { navigate } from '../../components/router';
import { ConfirmButton, Field, Notice, parseDecimal, Screen } from '../../components/ui';
import { deletePhoto, getPhoto, getPhotoBlob, updatePhoto } from '../../lib/db';
import { applyManualValues, validateManualPatch, type ManualPatch } from '../../lib/sensors';
import { HEADING_REFERENCES, type HeadingReference, type StoredPhoto } from '../../lib/types';

const show = (v: number | null | undefined, digits = 1): string =>
  v === null || v === undefined ? '–' : v.toFixed(digits);

const text = (v: number | null | undefined): string => (v === null || v === undefined ? '' : String(v));

/**
 * Form for typing sensor values. Only a group whose fields were actually edited is
 * written, so a device reading shown in the form is never relabelled as manual.
 */
function ManualSensors({ photo }: { photo: StoredPhoto }) {
  const { t } = useApp();
  const shown = {
    lat: text(photo.gps?.lat),
    lon: text(photo.gps?.lon),
    alt: text(photo.gps?.altitudeM),
    acc: text(photo.gps?.accuracyM),
    heading: text(photo.heading?.degrees),
    reference: photo.heading?.reference ?? 'magnetic',
    alpha: text(photo.tilt?.alpha),
    beta: text(photo.tilt?.beta),
    gamma: text(photo.tilt?.gamma),
  };
  const [lat, setLat] = useState(shown.lat);
  const [lon, setLon] = useState(shown.lon);
  const [alt, setAlt] = useState(shown.alt);
  const [acc, setAcc] = useState(shown.acc);
  const [heading, setHeading] = useState(shown.heading);
  const [reference, setReference] = useState<HeadingReference>(shown.reference);
  const [alpha, setAlpha] = useState(shown.alpha);
  const [beta, setBeta] = useState(shown.beta);
  const [gamma, setGamma] = useState(shown.gamma);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const save = async (): Promise<void> => {
    const fail = (key: 'photo.gpsBoth' | 'photo.invalid' | 'photo.nothingTyped'): void =>
      setMessage({ kind: 'error', text: t(key) });
    const patch: ManualPatch = {};

    if (lat !== shown.lat || lon !== shown.lon || alt !== shown.alt || acc !== shown.acc) {
      if (lat.trim() === '' && lon.trim() === '') {
        // Typing only altitude or accuracy is not a position: keep the recorded status as it is.
        if (alt.trim() !== '' || acc.trim() !== '') return fail('photo.gpsBoth');
        patch.gps = null;
      } else {
        const la = parseDecimal(lat);
        const lo = parseDecimal(lon);
        if (la === null || lo === null) return fail('photo.gpsBoth');
        patch.gps = { lat: la, lon: lo, altitudeM: parseDecimal(alt), accuracyM: parseDecimal(acc) };
      }
    }
    if (heading !== shown.heading || (reference !== shown.reference && heading.trim() !== '')) {
      if (heading.trim() === '') patch.heading = null;
      else {
        const degrees = parseDecimal(heading);
        if (degrees === null) return fail('photo.invalid');
        patch.heading = { degrees, reference };
      }
    }
    if (alpha !== shown.alpha || beta !== shown.beta || gamma !== shown.gamma) {
      const typed = [alpha, beta, gamma].filter((v) => v.trim() !== '');
      if (typed.some((v) => parseDecimal(v) === null)) return fail('photo.invalid');
      patch.tilt = { alpha: parseDecimal(alpha), beta: parseDecimal(beta), gamma: parseDecimal(gamma) };
    }
    if (validateManualPatch(patch) !== null) return fail('photo.invalid');
    if (Object.keys(patch).length === 0) return fail('photo.nothingTyped');
    await updatePhoto(photo.id, applyManualValues(photo, patch));
    setMessage({ kind: 'ok', text: t('photo.manualSaved') });
  };

  /** Removes stored values and empties their fields, so a later save cannot bring them back. */
  const remove = async (group: 'gps' | 'orientation'): Promise<void> => {
    const patch: ManualPatch = group === 'gps' ? { gps: null } : { heading: null, tilt: null };
    await updatePhoto(photo.id, applyManualValues(photo, patch));
    const fields = group === 'gps' ? [setLat, setLon, setAlt, setAcc] : [setHeading, setAlpha, setBeta, setGamma];
    for (const clear of fields) clear('');
    setMessage(null);
  };

  const numberInput = (value: string, set: (v: string) => void, testId: string, placeholder: string) => (
    <input
      type="text"
      inputMode="decimal"
      value={value}
      placeholder={placeholder}
      onChange={(e) => set(e.target.value)}
      data-testid={testId}
    />
  );

  return (
    <div className="form">
      <p className="hint">{t('photo.manualHint')}</p>
      <div className="grid2">
        <Field label={t('photo.lat')}>{numberInput(lat, setLat, 'manual-lat', '±90.000000')}</Field>
        <Field label={t('photo.lon')}>{numberInput(lon, setLon, 'manual-lon', '±180.000000')}</Field>
        <Field label={t('photo.alt')}>{numberInput(alt, setAlt, 'manual-alt', '')}</Field>
        <Field label={t('photo.acc')}>{numberInput(acc, setAcc, 'manual-acc', '')}</Field>
      </div>
      <div className="grid2">
        <Field label={t('photo.heading')}>{numberInput(heading, setHeading, 'manual-heading', '0–360')}</Field>
        <Field label={t('photo.reference')}>
          <select value={reference} onChange={(e) => setReference(e.target.value as HeadingReference)}>
            {HEADING_REFERENCES.map((r) => (
              <option key={r} value={r}>
                {t(`reference.${r}`)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="grid3">
        <Field label="α">{numberInput(alpha, setAlpha, 'manual-alpha', '')}</Field>
        <Field label="β">{numberInput(beta, setBeta, 'manual-beta', '')}</Field>
        <Field label="γ">{numberInput(gamma, setGamma, 'manual-gamma', '')}</Field>
      </div>
      {message ? <Notice kind={message.kind}>{message.text}</Notice> : null}
      <button type="button" className="btn primary" onClick={() => void save()} data-testid="manual-save">
        {t('photo.manualSave')}
      </button>
      <div className="btn-row">
        <button type="button" className="btn" disabled={!photo.gps} onClick={() => void remove('gps')}>
          {t('photo.removeGps')}
        </button>
        <button
          type="button"
          className="btn"
          disabled={!photo.heading && !photo.tilt}
          onClick={() => void remove('orientation')}
        >
          {t('photo.removeOrientation')}
        </button>
      </div>
    </div>
  );
}

export function PhotoDetail({ photoId }: { photoId: string }) {
  const { t, formatDate, formatBytes } = useApp();
  const photo = useLive(async () => (await getPhoto(photoId)) ?? null, [photoId]);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [notes, setNotes] = useState('');
  const [tags, setTags] = useState('');
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    let alive = true;
    void getPhotoBlob(photoId).then((b) => {
      if (alive) setBlob(b ?? null);
    });
    return () => {
      alive = false;
    };
  }, [photoId]);
  useEffect(() => {
    if (photo) {
      setNotes(photo.notes);
      setTags(photo.tags.join(', '));
    }
    // Reset the text fields when another photo is shown.
  }, [photo?.id]);
  const url = useObjectUrl(blob);

  if (photo === undefined) return <Screen title="" back="/scan">{null}</Screen>;
  if (photo === null) {
    return (
      <Screen title={t('photo.missing')} back="/scan">
        <Notice kind="error">{t('photo.missing')}</Notice>
      </Screen>
    );
  }

  const parsedTags = tags
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const dirty = notes !== photo.notes || parsedTags.join(',') !== photo.tags.join(',');
  const back = `/sessions/${photo.sessionId}`;

  return (
    <Screen title={t('photo.title')} back={back}>
      <div className="photo-frame">{url ? <img src={url} alt={t('photo.title')} /> : null}</div>

      <section className="card">
        <p className="muted">
          {formatDate(photo.capturedAt)} · {t(`mode.${photo.capture.mode}`)}
          <br />
          {photo.width && photo.height ? `${photo.width} × ${photo.height} · ` : ''}
          {formatBytes(photo.bytes)} · {photo.mime}
          <br />
          <code>{photo.id}</code> · SHA-256 <code>{photo.sha256.slice(0, 12)}…</code>
        </p>
        <div className="field">
          <span className="field-label">{t('scan.area')}</span>
          <AreaPicker value={photo.areaId} onChange={(areaId) => void updatePhoto(photo.id, { areaId })} testId="photo-area" />
        </div>
        <Field label={t('common.notes')}>
          <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} data-testid="photo-notes" />
        </Field>
        <Field label={t('photo.tags')} hint={t('photo.tagsHint')}>
          <input type="text" value={tags} onChange={(e) => setTags(e.target.value)} data-testid="photo-tags" autoCapitalize="off" />
        </Field>
        <button
          type="button"
          className="btn"
          disabled={!dirty}
          onClick={() => void updatePhoto(photo.id, { notes, tags: parsedTags })}
          data-testid="photo-save"
        >
          {t('common.save')}
        </button>
      </section>

      <section className="card">
        <h2>{t('photo.sensors')}</h2>
        <dl className="kv" data-testid="photo-sensors">
          <dt>{t('sensor.gps')}</dt>
          <dd>
            {photo.gps
              ? `${photo.gps.lat.toFixed(6)}, ${photo.gps.lon.toFixed(6)} · ±${show(photo.gps.accuracyM, 0)} m · ${t('photo.alt')} ${show(photo.gps.altitudeM)} · ${t(`source.${photo.gps.source}`)}`
              : '–'}
            <small data-testid="photo-gps-status">{t(`sensor.${photo.sensorStatus.gps}`)}</small>
          </dd>
          <dt>{t('photo.heading')}</dt>
          <dd>
            {photo.heading
              ? `${show(photo.heading.degrees)}° · ${t(`reference.${photo.heading.reference}`)} · ±${show(photo.heading.accuracyDeg, 0)}° · ${t(`source.${photo.heading.source}`)}`
              : '–'}
          </dd>
          <dt>{t('photo.tilt')}</dt>
          <dd>
            {photo.tilt
              ? `α ${show(photo.tilt.alpha)}° β ${show(photo.tilt.beta)}° γ ${show(photo.tilt.gamma)}° · ${t(`source.${photo.tilt.source}`)}`
              : '–'}
            <small data-testid="photo-orientation-status">{t(`sensor.${photo.sensorStatus.orientation}`)}</small>
          </dd>
          <dt>{t('photo.timing')}</dt>
          <dd>{t(`timing.${photo.capture.sensorTiming}`)}</dd>
        </dl>
        <button type="button" className="btn" onClick={() => setEditing(!editing)} data-testid="manual-toggle">
          {editing ? t('common.close') : t('photo.manual')}
        </button>
        {editing ? <ManualSensors key={photo.id} photo={photo} /> : null}
      </section>

      <section className="card">
        <a className="btn" href={`#/measurements?area=${encodeURIComponent(photo.areaId)}&photo=${photo.id}&new=1`}>
          {t('photo.addMeasurement')}
        </a>
        <ConfirmButton
          label={t('photo.delete')}
          testId="photo-delete"
          onConfirm={() => {
            void deletePhoto(photo.id).then(() => navigate(back, true));
          }}
        />
      </section>
    </Screen>
  );
}
