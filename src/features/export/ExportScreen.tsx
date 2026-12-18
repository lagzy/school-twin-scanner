import { useEffect, useRef, useState } from 'react';
import { useApp, useLive } from '../../components/app';
import { Icon } from '../../components/icons';
import type { Route } from '../../components/router';
import { Field, Notice, Screen, useErrorText } from '../../components/ui';
import { clearExportCache, getActiveSession, listSessions } from '../../lib/db';
import {
  buildPart,
  estimateExport,
  partImageDataExceeds,
  planExport,
  type CorrectionScope,
  type ExportPlan,
} from '../../lib/exportZip';
import { resizeToJpeg } from '../../lib/image';
import {
  PART_SIZES_MB,
  RESIZE_JPEG_QUALITY,
  RESIZE_LONG_EDGE_PX,
  type ImageExportMode,
  type PartSizeMb,
} from '../../lib/types';

interface Built {
  index: number;
  fileName: string;
  size: number;
  file: File;
  url: string;
}

const MB = 1024 * 1024;

function canShareFile(file: File): boolean {
  return typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });
}

export function ExportScreen({ route }: { route: Route }) {
  const { t, settings, formatBytes, formatDate } = useApp();
  const errorText = useErrorText();
  const sessions = useLive(listSessions);
  const active = useLive(getActiveSession);
  const [chosen, setChosen] = useState<string | null>(route.params.get('session'));
  const [mode, setMode] = useState<ImageExportMode>(settings.imageExport);
  const [partSize, setPartSize] = useState<PartSizeMb>(settings.partSizeMb);
  const [scope, setScope] = useState<CorrectionScope>('open');
  const [plan, setPlan] = useState<ExportPlan | null>(null);
  const [built, setBuilt] = useState<Built | null>(null);
  const [busy, setBusy] = useState<{ label: string; done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shareNote, setShareNote] = useState<string | null>(null);
  const builtRef = useRef<Built | null>(null);

  const sessionId = chosen ?? active?.id ?? sessions?.[0]?.id ?? null;
  const session = sessions?.find((s) => s.id === sessionId);
  const estimate = useLive(
    async () => (sessionId ? estimateExport(sessionId, scope) : null),
    [sessionId, scope],
  );

  const release = (): void => {
    if (builtRef.current) URL.revokeObjectURL(builtRef.current.url);
    builtRef.current = null;
    setBuilt(null);
  };

  // Any change of what is exported invalidates the plan and the file built from it.
  useEffect(() => {
    setPlan(null);
    release();
    setError(null);
    setShareNote(null);
  }, [sessionId, mode, partSize, scope]);

  // Leaving the screen frees the built file and the resized copies.
  useEffect(
    () => () => {
      if (builtRef.current) URL.revokeObjectURL(builtRef.current.url);
      void clearExportCache();
    },
    [],
  );

  const build = async (current: ExportPlan, index: number): Promise<void> => {
    release();
    setShareNote(null);
    const info = current.parts[index - 1];
    if (!info) return;
    setBusy({ label: t('export.building', { name: info.fileName }), done: 0, total: info.imageCount });
    const part = await buildPart(current, index, (done, total) =>
      setBusy({ label: t('export.building', { name: info.fileName }), done, total }),
    );
    const file = new File([part.blob], part.fileName, { type: 'application/zip' });
    const next: Built = { index, fileName: part.fileName, size: file.size, file, url: URL.createObjectURL(file) };
    builtRef.current = next;
    setBuilt(next);
  };

  const start = async (): Promise<void> => {
    if (!sessionId) return;
    setError(null);
    setPlan(null);
    release();
    try {
      setBusy({ label: t('export.preparing'), done: 0, total: 0 });
      const created = await planExport({
        sessionId,
        mode,
        maxPartBytes: partSize * MB,
        corrections: scope,
        resize: (blob) => resizeToJpeg(blob, RESIZE_LONG_EDGE_PX, RESIZE_JPEG_QUALITY),
        onProgress: (done, total) => setBusy({ label: t('export.preparing'), done, total }),
      });
      setPlan(created);
      // A single archive is built right away; parts are built one at a time on demand.
      if (created.parts.length === 1) await build(created, 1);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const buildOne = async (index: number): Promise<void> => {
    if (!plan) return;
    setError(null);
    try {
      await build(plan, index);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const share = async (): Promise<void> => {
    if (!built) return;
    try {
      await navigator.share({ files: [built.file], title: built.fileName });
      setShareNote(t('export.shared'));
    } catch (e) {
      // The user closing the share sheet is not an error.
      if (e instanceof DOMException && e.name === 'AbortError') return;
      setShareNote(t('export.shareFailed', { error: errorText(e) }));
    }
  };

  if (!sessions) return <Screen title={t('more.export')} back="/more">{null}</Screen>;

  const originalBytes = estimate ? estimate.photoBytes + estimate.correctionPhotoBytes : 0;

  return (
    <Screen title={t('more.export')} back="/more">
      {sessions.length === 0 ? (
        <Notice kind="info">{t('export.noSessions')}</Notice>
      ) : (
        <section className="card">
          <Field label={t('export.session')}>
            <select value={sessionId ?? ''} onChange={(e) => setChosen(e.target.value)} data-testid="export-session">
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.endedAt === null ? ` (${t('scan.running')})` : ''}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label={t('settings.imageExport')}
            hint={mode === 'resized' ? t('export.resizedHint', { px: RESIZE_LONG_EDGE_PX }) : t('export.originalHint')}
          >
            <select value={mode} onChange={(e) => setMode(e.target.value as ImageExportMode)} data-testid="export-mode">
              <option value="original">{t('settings.original')}</option>
              <option value="resized">{t('settings.resized', { px: RESIZE_LONG_EDGE_PX })}</option>
            </select>
          </Field>
          <Field label={t('settings.partSize')} hint={t('export.partHint')}>
            <select
              value={partSize}
              onChange={(e) => setPartSize(Number(e.target.value) as PartSizeMb)}
              data-testid="export-part-size"
            >
              {PART_SIZES_MB.map((mb) => (
                <option key={mb} value={mb}>
                  {mb === 0 ? t('settings.noSplit') : `${mb} MB`}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('export.corrections')}>
            <select value={scope} onChange={(e) => setScope(e.target.value as CorrectionScope)} data-testid="export-scope">
              <option value="open">{t('export.scopeOpen')}</option>
              <option value="all">{t('export.scopeAll')}</option>
              <option value="none">{t('export.scopeNone')}</option>
            </select>
          </Field>

          {estimate && partImageDataExceeds(originalBytes, partSize * MB) ? (
            <Notice kind="warn" testId="export-large-warning">
              {t('export.largePartWarning')}
            </Notice>
          ) : null}

          {estimate && session ? (
            <dl className="kv" data-testid="export-estimate">
              <dt>{t('export.contents')}</dt>
              <dd>
                {t('export.contentsLine', {
                  photos: estimate.photos,
                  measurements: estimate.measurements,
                  corrections: estimate.corrections,
                  refs: estimate.correctionPhotos,
                })}
              </dd>
              <dt>{t('export.size')}</dt>
              <dd data-testid="export-size">
                {formatBytes(originalBytes)}
                <small>{mode === 'resized' ? t('export.sizeResized') : t('export.sizeOriginal')}</small>
              </dd>
              {session.endedAt === null ? (
                <>
                  <dt>{t('export.note')}</dt>
                  <dd>{t('export.running')}</dd>
                </>
              ) : null}
            </dl>
          ) : null}

          <button
            type="button"
            className="btn primary big"
            disabled={!sessionId || busy !== null}
            onClick={() => void start()}
            data-testid="export-start"
          >
            <Icon name="export" size={22} /> {mode === 'resized' || partSize > 0 ? t('export.prepare') : t('export.create')}
          </button>
        </section>
      )}

      {busy ? (
        <Notice kind="info" testId="export-busy">
          {busy.label}
          {busy.total > 0 ? ` ${busy.done} / ${busy.total}` : ''}
        </Notice>
      ) : null}
      {error ? <Notice kind="error" testId="export-error">{error}</Notice> : null}

      {plan ? (
        <section className="card" data-testid="export-plan">
          <h2>{t('export.result')}</h2>
          <p>
            {t('export.planLine', { parts: plan.parts.length, size: formatBytes(plan.estimatedBytes) })}
            <br />
            <span className="muted">{t('export.exportedAt', { date: formatDate(plan.exportedAt) })}</span>
          </p>
          {plan.warnings.map((w, i) => (
            <Notice kind="warn" key={`${w.code}-${i}`}>
              {t(`export.warn.${w.code}`, { subject: w.subject })}
            </Notice>
          ))}
          <ul className="list">
            {plan.parts.map((p) => (
              <li key={p.index} className="row static" data-testid="export-part">
                <span className="row-main">
                  {p.fileName}
                  <small>
                    {t('export.partLine', { n: p.imageCount, size: formatBytes(p.estimatedBytes) })}
                  </small>
                </span>
                {built?.index === p.index ? (
                  <Icon name="check" />
                ) : (
                  <button
                    type="button"
                    className="btn small"
                    disabled={busy !== null}
                    onClick={() => void buildOne(p.index)}
                    data-testid={`export-build-${p.index}`}
                  >
                    {t('export.build')}
                  </button>
                )}
              </li>
            ))}
          </ul>
          {plan.parts.length > 1 ? <p className="hint">{t('export.partsHint')}</p> : null}
        </section>
      ) : null}

      {built ? (
        <section className="card" data-testid="export-ready">
          <h2>{built.fileName}</h2>
          <p data-testid="export-built-size">{formatBytes(built.size)}</p>
          {canShareFile(built.file) ? (
            <button type="button" className="btn primary big" onClick={() => void share()} data-testid="export-share">
              <Icon name="export" size={22} /> {t('export.share')}
            </button>
          ) : null}
          <a className="btn big" href={built.url} download={built.fileName} data-testid="export-download">
            <Icon name="import" size={22} /> {t('export.download')}
          </a>
          {shareNote ? <Notice kind="info">{shareNote}</Notice> : null}
          <p className="hint">{t('export.keepHint')}</p>
        </section>
      ) : null}
    </Screen>
  );
}
