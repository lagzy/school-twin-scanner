import { useRef, useState } from 'react';
import { useApp } from '../../components/app';
import { Icon } from '../../components/icons';
import { Notice, Screen, useErrorText } from '../../components/ui';
import { makeThumbnail } from '../../lib/image';
import { importArchive, type ImportResult } from '../../lib/importZip';
import { showIndoorMap } from '../map/MapScreen';

interface Outcome {
  fileName: string;
  result?: ImportResult;
  error?: string;
}

function ResultLines({ result }: { result: ImportResult }) {
  const { t, formatDate } = useApp();
  if (result.kind === 'plan') {
    return (
      <>
        <strong>{t('import.planTitle')}</strong>
        <br />
        {t('import.planRooms', { rooms: result.rooms, doors: result.doors, added: result.areasAdded })}
        {result.noLongerDrawn.length > 0 ? (
          <>
            <br />
            {t('import.planGone', { names: result.noLongerDrawn.join(', ') })}
          </>
        ) : null}
        <br />
        <a href="#/map" onClick={showIndoorMap}>{t('import.planShow')}</a>
      </>
    );
  }
  if (result.kind === 'progress') {
    return (
      <>
        <strong>{t('import.progressTitle', { date: formatDate(result.generatedAt) })}</strong>
        <br />
        {t('import.progressAreas', { updated: result.areasUpdated, created: result.areasCreated })}
        <br />
        {t('import.progressModels', { models: result.modelsStored, previews: result.previewsStored })}
        <br />
        {t('import.progressCorrections', { updated: result.correctionsUpdated, unknown: result.correctionsUnknown })}
        {result.missingFiles.length > 0 ? (
          <>
            <br />
            {t('import.progressMissing', { files: result.missingFiles.join(', ') })}
          </>
        ) : null}
      </>
    );
  }
  const { added, duplicates } = result;
  return (
    <>
      <strong>
        {t('import.scanTitle', { name: result.sessionName, index: result.part.index, total: result.part.total })}
      </strong>
      <br />
      {t('import.scanAdded', {
        photos: added.photos,
        measurements: added.measurements,
        corrections: added.corrections,
        areas: added.areas + result.areasAdopted,
      })}
      <br />
      {t('import.scanSkipped', { n: duplicates.photos + duplicates.measurements + duplicates.corrections })}
      {result.photosInOtherParts > 0 ? (
        <>
          <br />
          {t('import.scanPending', { n: result.photosInOtherParts })}
        </>
      ) : null}
    </>
  );
}

export function ImportScreen() {
  const { t } = useApp();
  const errorText = useErrorText();
  const fileInput = useRef<HTMLInputElement>(null);
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (files: File[]): Promise<void> => {
    // One archive after the other: each part is validated and stored before the next is opened.
    for (const file of files) {
      setBusy(t('import.working', { name: file.name }));
      let outcome: Outcome;
      try {
        const result = await importArchive(file, {
          makeThumb: makeThumbnail,
          onProgress: (done, total) => setBusy(`${t('import.working', { name: file.name })} ${done} / ${total}`),
        });
        outcome = { fileName: file.name, result };
      } catch (e) {
        outcome = { fileName: file.name, error: errorText(e) };
      }
      setOutcomes((list) => [outcome, ...list]);
    }
    setBusy(null);
  };

  return (
    <Screen title={t('more.import')} back="/more">
      <section className="card">
        <p>{t('import.intro')}</p>
        <ul className="bullets">
          <li>{t('import.kindScan')}</li>
          <li>{t('import.kindProgress')}</li>
          <li>{t('import.kindPlan')}</li>
        </ul>
        <input
          ref={fileInput}
          className="visually-hidden"
          type="file"
          accept=".zip,.json,application/zip,application/x-zip-compressed,application/json"
          multiple
          tabIndex={-1}
          data-testid="import-input"
          onChange={(e) => {
            const files = [...(e.currentTarget.files ?? [])];
            e.currentTarget.value = '';
            void run(files);
          }}
        />
        <button
          type="button"
          className="btn primary big"
          disabled={busy !== null}
          onClick={() => fileInput.current?.click()}
          data-testid="import-choose"
        >
          <Icon name="import" size={22} /> {t('import.choose')}
        </button>
        <p className="hint">{t('import.hint')}</p>
      </section>

      {busy ? <Notice kind="info" testId="import-busy">{busy}</Notice> : null}

      {outcomes.map((o, i) => (
        <Notice key={`${o.fileName}-${outcomes.length - i}`} kind={o.error ? 'error' : 'ok'} testId={o.error ? 'import-error' : 'import-ok'}>
          <span className="file-name">{o.fileName}</span>
          <br />
          {o.result ? <ResultLines result={o.result} /> : o.error}
        </Notice>
      ))}
    </Screen>
  );
}
