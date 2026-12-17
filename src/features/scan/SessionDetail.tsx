import { useEffect, useState } from 'react';
import { PhotoThumb } from '../../components/PhotoThumb';
import { useApp, useLive } from '../../components/app';
import { Icon } from '../../components/icons';
import { navigate } from '../../components/router';
import { ConfirmButton, Field, Notice, Screen, useErrorText } from '../../components/ui';
import { deleteSession, endSession, getSession, listAreas, listPhotos, updateSession } from '../../lib/db';
import type { StoredPhoto } from '../../lib/types';
import { isValidSessionName } from '../../lib/validation';

export function SessionDetail({ sessionId }: { sessionId: string }) {
  const { t, areaName, formatDate, formatBytes } = useApp();
  const errorText = useErrorText();
  const session = useLive(async () => (await getSession(sessionId)) ?? null, [sessionId]);
  const photos = useLive(() => listPhotos({ sessionId }), [sessionId]);
  const areas = useLive(listAreas);
  const [name, setName] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (session) {
      setName(session.name);
      setNotes(session.notes);
    }
    // Reset the form when another session is shown.
  }, [session?.id]);

  if (session === undefined) return <Screen title="" back="/scan">{null}</Screen>;
  if (session === null) {
    return (
      <Screen title={t('scan.missing')} back="/scan">
        <Notice kind="error">{t('scan.missing')}</Notice>
      </Screen>
    );
  }

  const byArea = new Map<string, StoredPhoto[]>();
  for (const p of photos ?? []) {
    const list = byArea.get(p.areaId) ?? [];
    list.push(p);
    byArea.set(p.areaId, list);
  }
  const totalBytes = (photos ?? []).reduce((sum, p) => sum + p.bytes, 0);
  const dirty = name !== session.name || notes !== session.notes;

  const save = async (): Promise<void> => {
    setError(null);
    try {
      await updateSession(session.id, { name, notes });
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <Screen title={session.name} back="/scan">
      <section className="card">
        <p className="muted">
          {t('scan.started')}: {formatDate(session.startedAt)}
          <br />
          {t('scan.ended')}: {session.endedAt ? formatDate(session.endedAt) : t('scan.running')}
          <br />
          {t('common.photoCount', { n: photos?.length ?? 0 })} · {formatBytes(totalBytes)}
        </p>
        <Field label={t('scan.name')} hint={t('scan.nameHint')}>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            data-testid="session-edit-name"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            maxLength={80}
          />
        </Field>
        <Field label={t('common.notes')}>
          <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} data-testid="session-notes" />
        </Field>
        {error ? <Notice kind="error">{error}</Notice> : null}
        <button
          type="button"
          className="btn"
          disabled={!dirty || !isValidSessionName(name)}
          onClick={() => void save()}
          data-testid="session-save"
        >
          {t('common.save')}
        </button>
        <a className="btn primary" href={`#/export?session=${session.id}`} data-testid="session-export">
          <Icon name="export" size={20} /> {t('scan.export')}
        </a>
      </section>

      {[...byArea.entries()].map(([areaId, list]) => {
        const area = areas?.find((a) => a.id === areaId);
        return (
          <section className="card" key={areaId}>
            <h2>
              {area ? areaName(area) : areaId} <span className="count">{list.length}</span>
            </h2>
            <div className="thumb-grid">
              {list.map((p) => (
                <a key={p.id} href={`#/photos/${p.id}`} data-testid="session-photo">
                  <PhotoThumb photoId={p.id} alt={formatDate(p.capturedAt)} />
                </a>
              ))}
            </div>
          </section>
        );
      })}
      {photos && photos.length === 0 ? <Notice kind="info">{t('scan.noPhotos')}</Notice> : null}

      <section className="card">
        {session.endedAt === null ? (
          <ConfirmButton label={t('scan.end')} onConfirm={() => void endSession(session.id)} />
        ) : null}
        <ConfirmButton
          label={t('scan.delete')}
          testId="session-delete"
          onConfirm={() => {
            void deleteSession(session.id).then(() => navigate('/scan', true));
          }}
        />
        <p className="hint">{t('scan.deleteHint')}</p>
      </section>
    </Screen>
  );
}
