import { useEffect, useRef, useState } from 'react';
import { AreaPicker } from '../../components/AreaPicker';
import { PhotoThumb } from '../../components/PhotoThumb';
import { SensorPanel } from '../../components/SensorPanel';
import { useApp, useLive } from '../../components/app';
import { Icon } from '../../components/icons';
import { ConfirmButton, Field, Notice, Screen, useErrorText } from '../../components/ui';
import { storeCapturedPhoto } from '../../lib/capture';
import {
  endSession,
  getActiveAreaId,
  getActiveSession,
  listAreas,
  listPhotos,
  listSessions,
  nextSessionDefaults,
  setActiveAreaId,
  startSession,
} from '../../lib/db';
import { NOT_REQUESTED_SAMPLE, sensors } from '../../lib/sensors';
import { ROOT_AREA_IDS, type SensorSample, type Session } from '../../lib/types';
import { isValidSessionName } from '../../lib/validation';
import { LiveCamera } from './LiveCamera';

const RECENT = 8;

function StartSession() {
  const { t } = useApp();
  const errorText = useErrorText();
  const defaults = useLive(nextSessionDefaults);
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const value = name ?? defaults?.name ?? '';

  const start = async (): Promise<void> => {
    try {
      await startSession(value);
      setName(null);
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <section className="card">
      <h2>{t('scan.new')}</h2>
      <Field label={t('scan.name')} hint={t('scan.nameHint')}>
        <input
          type="text"
          value={value}
          onChange={(e) => setName(e.target.value)}
          data-testid="session-name"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          maxLength={80}
        />
      </Field>
      {error ? <Notice kind="error">{error}</Notice> : null}
      <button
        type="button"
        className="btn primary big"
        data-testid="session-start"
        disabled={!isValidSessionName(value)}
        onClick={() => void start()}
      >
        {t('scan.start')}
      </button>
    </section>
  );
}

function ActiveSession({ session }: { session: Session }) {
  const { t, areaName, formatDate, settings } = useApp();
  const errorText = useErrorText();
  const areas = useLive(listAreas);
  const storedAreaId = useLive(getActiveAreaId);
  const photos = useLive(() => listPhotos({ sessionId: session.id }), [session.id]);
  const nativeInput = useRef<HTMLInputElement>(null);
  const libraryInput = useRef<HTMLInputElement>(null);
  const pendingSample = useRef<Promise<SensorSample> | null>(null);
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(0);
  const [error, setError] = useState<string | null>(null);

  // Sensors the user switched on earlier start again by themselves where the browser
  // allows it; on iOS the compass still waits for a tap on "Enable sensors".
  useEffect(() => {
    if (settings.sensorsEnabled && !sensors().getState().enabled) void sensors().enable();
  }, [settings.sensorsEnabled]);

  const area = areas?.find((a) => a.id === storedAreaId && !ROOT_AREA_IDS.includes(a.id));
  const areaId = area?.id ?? null;

  const store = async (
    files: File[],
    mode: 'native' | 'library',
    pending: Promise<SensorSample> | null,
  ): Promise<void> => {
    if (!areaId || files.length === 0) return;
    setError(null);
    setBusy((n) => n + files.length);
    let remaining = files.length;
    const finishOne = (): void => {
      remaining--;
      setBusy((n) => Math.max(0, n - 1));
    };
    try {
      // Native: the reading taken when the button was pressed. Library: never any.
      let sample: SensorSample;
      if (mode === 'native') {
        try {
          sample = await (pending ?? sensors().sample());
        } catch (e) {
          setError(errorText(e));
          setBusy((n) => Math.max(0, n - remaining));
          return;
        }
      } else {
        sample = NOT_REQUESTED_SAMPLE;
      }
      let failed = 0;
      for (const file of files) {
        try {
          // The browser offers no capture time for a picked file; its modification time is the closest.
          const capturedAt = file.lastModified > 0 ? new Date(file.lastModified) : new Date();
          await storeCapturedPhoto({ sessionId: session.id, areaId, file, mode, sample, capturedAt });
        } catch {
          failed++;
        } finally {
          finishOne();
        }
      }
      if (failed > 0) setError(t('scan.importFailed', { failed, total: files.length }));
    } finally {
      if (pending !== null && pendingSample.current === pending) pendingSample.current = null;
    }
  };

  const onFiles = (input: HTMLInputElement, mode: 'native' | 'library'): void => {
    const files = [...(input.files ?? [])];
    // Reset so that picking the same file again fires `change`.
    input.value = '';
    const pending = pendingSample.current;
    void store(files, mode, pending);
  };

  const openNativeCamera = (): void => {
    // Sensors are read now, at the button press; the system camera returns later.
    pendingSample.current = sensors().sample();
    nativeInput.current?.click();
  };

  const recent = (photos ?? []).slice(-RECENT).reverse();

  return (
    <>
      <section className="card">
        <p className="eyebrow">{t('scan.active')}</p>
        <h2>
          <a href={`#/sessions/${session.id}`} data-testid="active-session-link">
            {session.name}
          </a>
        </h2>
        <p className="muted">
          {t('dash.sessionSince', { date: formatDate(session.startedAt) })} ·{' '}
          <span data-testid="session-photo-count">{photos?.length ?? 0}</span> {t('dash.photos')}
        </p>
        <div className="field">
          <span className="field-label">{t('scan.area')}</span>
          <AreaPicker
            value={areaId}
            onChange={(id) => void setActiveAreaId(id)}
            testId="active-area"
            placeholder={t('scan.pickArea')}
            big
          />
        </div>
      </section>

      <section className="capture-buttons" aria-label={t('scan.capture')}>
        <button type="button" className="capture" disabled={!areaId} onClick={() => setCamera(true)} data-testid="capture-live">
          <Icon name="camera" size={30} />
          <strong>{t('scan.live')}</strong>
          <small>{t('scan.liveHint')}</small>
        </button>
        <button type="button" className="capture" disabled={!areaId} onClick={openNativeCamera} data-testid="capture-native">
          <Icon name="phone" size={30} />
          <strong>{t('scan.native')}</strong>
          <small>{t('scan.nativeHint')}</small>
        </button>
        <button
          type="button"
          className="capture"
          disabled={!areaId}
          onClick={() => libraryInput.current?.click()}
          data-testid="capture-library"
        >
          <Icon name="image" size={30} />
          <strong>{t('scan.library')}</strong>
          <small>{t('scan.libraryHint')}</small>
        </button>
      </section>
      <input
        ref={nativeInput}
        className="visually-hidden"
        type="file"
        accept="image/*"
        capture="environment"
        data-testid="native-input"
        tabIndex={-1}
        onChange={(e) => onFiles(e.currentTarget, 'native')}
      />
      <input
        ref={libraryInput}
        className="visually-hidden"
        type="file"
        accept="image/*"
        multiple
        data-testid="library-input"
        tabIndex={-1}
        onChange={(e) => onFiles(e.currentTarget, 'library')}
      />
      {!areaId ? <Notice kind="info">{t('scan.pickAreaFirst')}</Notice> : null}
      {busy > 0 ? <Notice kind="info" testId="saving">{t('scan.saving', { n: busy })}</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}

      <SensorPanel />

      <section className="card">
        <h2>{t('scan.recent')}</h2>
        {recent.length === 0 ? (
          <p className="muted">{t('scan.noPhotos')}</p>
        ) : (
          <div className="thumb-grid" data-testid="recent-photos">
            {recent.map((p) => (
              <a key={p.id} href={`#/photos/${p.id}`}>
                <PhotoThumb photoId={p.id} alt={formatDate(p.capturedAt)} />
              </a>
            ))}
          </div>
        )}
        <a className="btn" href={`#/sessions/${session.id}`}>
          {t('scan.allPhotos')}
        </a>
      </section>

      <section className="card">
        <ConfirmButton label={t('scan.end')} testId="session-end" onConfirm={() => void endSession(session.id)} />
        <p className="hint">{t('scan.endHint')}</p>
      </section>

      {camera && areaId && area ? (
        <LiveCamera
          sessionId={session.id}
          areaId={areaId}
          areaLabel={areaName(area)}
          onClose={() => setCamera(false)}
          onSaveError={(message) => setError(message)}
        />
      ) : null}
    </>
  );
}

export function ScanScreen() {
  const { t, formatDate } = useApp();
  const active = useLive(getActiveSession);
  const sessions = useLive(listSessions);
  const photos = useLive(() => listPhotos());
  if (active === undefined || !sessions) return <Screen title={t('tab.scan')}>{null}</Screen>;

  const perSession = new Map<string, number>();
  for (const p of photos ?? []) perSession.set(p.sessionId, (perSession.get(p.sessionId) ?? 0) + 1);
  const past = sessions.filter((s) => s.id !== active?.id);

  return (
    <Screen title={t('tab.scan')}>
      {active ? <ActiveSession key={active.id} session={active} /> : <StartSession />}
      <section className="card">
        <h2>{t('scan.past')}</h2>
        {past.length === 0 ? (
          <p className="muted">{t('scan.noPast')}</p>
        ) : (
          <ul className="list" data-testid="session-list">
            {past.map((s) => (
              <li key={s.id}>
                <a className="row" href={`#/sessions/${s.id}`}>
                  <span className="row-main">
                    {s.name}
                    <small>
                      {formatDate(s.startedAt)} · {t('common.photoCount', { n: perSession.get(s.id) ?? 0 })}
                    </small>
                  </span>
                  <Icon name="chevron" />
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>
    </Screen>
  );
}
