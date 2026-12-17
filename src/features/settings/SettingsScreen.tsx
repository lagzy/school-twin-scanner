import { useState } from 'react';
import { useApp } from '../../components/app';
import { navigate } from '../../components/router';
import { Field, Notice, Screen, Sheet, useErrorText } from '../../components/ui';
import { deleteAllData } from '../../lib/db';
import { sensors } from '../../lib/sensors';
import {
  APP_VERSION,
  FORMAT_VERSION,
  PART_SIZES_MB,
  RESIZE_LONG_EDGE_PX,
  SCAN_FORMAT,
  type ImageExportMode,
  type LangSetting,
  type PartSizeMb,
  type ThemeSetting,
} from '../../lib/types';

const THEMES: readonly ThemeSetting[] = ['system', 'light', 'dark'];
const LANGS: readonly LangSetting[] = ['auto', 'en', 'de'];

export function SettingsScreen() {
  const { t, settings, updateSettings } = useApp();
  const errorText = useErrorText();
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const word = t('settings.deleteWord');

  const wipe = async (): Promise<void> => {
    try {
      sensors().disable();
      await deleteAllData();
      setConfirming(false);
      navigate('/', true);
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <Screen title={t('more.settings')} back="/more">
      <section className="card">
        <div className="field">
          <span className="field-label">{t('settings.theme')}</span>
          <div className="segmented" role="radiogroup" aria-label={t('settings.theme')}>
            {THEMES.map((theme) => (
              <button
                key={theme}
                type="button"
                role="radio"
                aria-checked={settings.theme === theme}
                className={settings.theme === theme ? 'active' : ''}
                data-testid={`theme-${theme}`}
                onClick={() => void updateSettings({ theme })}
              >
                {t(`settings.theme.${theme}`)}
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <span className="field-label">{t('settings.language')}</span>
          <div className="segmented" role="radiogroup" aria-label={t('settings.language')}>
            {LANGS.map((lang) => (
              <button
                key={lang}
                type="button"
                role="radio"
                aria-checked={settings.lang === lang}
                className={settings.lang === lang ? 'active' : ''}
                data-testid={`lang-${lang}`}
                onClick={() => void updateSettings({ lang })}
              >
                {t(`settings.lang.${lang}`)}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="card">
        <h2>{t('settings.exportDefaults')}</h2>
        <Field label={t('settings.partSize')} hint={t('settings.partSizeHint')}>
          <select
            value={settings.partSizeMb}
            data-testid="settings-part-size"
            onChange={(e) => void updateSettings({ partSizeMb: Number(e.target.value) as PartSizeMb })}
          >
            {PART_SIZES_MB.map((mb) => (
              <option key={mb} value={mb}>
                {mb === 0 ? t('settings.noSplit') : `${mb} MB`}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('settings.imageExport')} hint={t('settings.imageExportHint')}>
          <select
            value={settings.imageExport}
            data-testid="settings-image-export"
            onChange={(e) => void updateSettings({ imageExport: e.target.value as ImageExportMode })}
          >
            <option value="original">{t('settings.original')}</option>
            <option value="resized">{t('settings.resized', { px: RESIZE_LONG_EDGE_PX })}</option>
          </select>
        </Field>
      </section>

      <section className="card">
        <h2>{t('settings.data')}</h2>
        <p className="hint">{t('settings.privacy')}</p>
        <button type="button" className="btn danger" onClick={() => setConfirming(true)} data-testid="delete-all">
          {t('settings.deleteAll')}
        </button>
      </section>

      <section className="card">
        <h2>{t('settings.about')}</h2>
        <dl className="kv">
          <dt>{t('settings.appVersion')}</dt>
          <dd data-testid="app-version">{APP_VERSION}</dd>
          <dt>{t('settings.formatVersion')}</dt>
          <dd data-testid="format-version">
            {SCAN_FORMAT} {FORMAT_VERSION}
          </dd>
        </dl>
        <p className="hint">{t('settings.updateHint')}</p>
      </section>

      {confirming ? (
        <Sheet
          title={t('settings.deleteAll')}
          onClose={() => {
            setConfirming(false);
            setTyped('');
          }}
        >
          <div className="form">
            <Notice kind="error">{t('settings.deleteWarning')}</Notice>
            <Field label={t('settings.deleteType', { word })}>
              <input
                type="text"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                data-testid="delete-confirm-input"
              />
            </Field>
            {error ? <Notice kind="error">{error}</Notice> : null}
            <button
              type="button"
              className="btn danger solid"
              disabled={typed.trim().toUpperCase() !== word}
              onClick={() => void wipe()}
              data-testid="delete-confirm"
            >
              {t('settings.deleteConfirm')}
            </button>
          </div>
        </Sheet>
      ) : null}
    </Screen>
  );
}
