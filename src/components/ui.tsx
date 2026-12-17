import { useEffect, useState, type ReactNode } from 'react';
import { DataError } from '../lib/db';
import type { AreaStatus } from '../lib/types';
import { ArchiveError } from '../lib/validation';
import { useApp } from './app';
import { Icon } from './icons';

export function Screen({
  title,
  back,
  action,
  children,
}: {
  title: string;
  /** Route of the parent screen, e.g. `/areas`. Omitted on tab roots. */
  back?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useApp();
  return (
    <>
      <header className="topbar">
        {back !== undefined ? (
          <a className="icon-btn" href={`#${back}`} aria-label={t('common.back')}>
            <Icon name="back" />
          </a>
        ) : (
          <span className="icon-btn-space" />
        )}
        <h1>{title}</h1>
        <div className="topbar-action">{action ?? <span className="icon-btn-space" />}</div>
      </header>
      <main className="content">{children}</main>
    </>
  );
}

export function Sheet({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useApp();
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2>{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={t('common.close')}>
            <Icon name="close" />
          </button>
        </div>
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  );
}

/** Destructive actions need a second tap within a few seconds. */
export function ConfirmButton({
  label,
  onConfirm,
  testId,
  disabled,
}: {
  label: string;
  onConfirm: () => void;
  testId?: string;
  disabled?: boolean;
}) {
  const { t } = useApp();
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(timer);
  }, [armed]);
  return (
    <button
      type="button"
      className={armed ? 'btn danger solid' : 'btn danger'}
      data-testid={testId}
      disabled={disabled}
      onClick={() => {
        if (armed) onConfirm();
        setArmed(!armed);
      }}
    >
      {armed ? t('common.confirmAgain') : label}
    </button>
  );
}

export function StatusChip({ status }: { status: AreaStatus }) {
  const { t } = useApp();
  return (
    <span className="chip">
      <span className="chip-dot" style={{ background: `var(--st-${status})` }} />
      {t(`status.${status}`)}
    </span>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint ? <span className="field-hint">{hint}</span> : null}
    </label>
  );
}

export function Notice({ kind, children, testId }: { kind: 'info' | 'error' | 'ok' | 'warn'; children: ReactNode; testId?: string }) {
  return (
    <div className={`notice ${kind}`} role={kind === 'error' ? 'alert' : 'status'} data-testid={testId}>
      {children}
    </div>
  );
}

/**
 * Turns anything thrown into text for the user. Errors of the data layer carry a code
 * and are shown in the UI language; an archive error also names the file or field.
 */
export function useErrorText(): (e: unknown) => string {
  const { t } = useApp();
  return (e) => {
    if (e instanceof DataError) return t(`err.${e.code}`);
    if (e instanceof ArchiveError) {
      const text = t(`archive.${e.code}`);
      return e.detail ? `${text} (${e.detail})` : text;
    }
    return e instanceof Error ? e.message : String(e);
  };
}

/** Text input that accepts both `.` and `,` as decimal separator. `null` for empty or invalid. */
export function parseDecimal(text: string): number | null {
  const trimmed = text.trim().replace(',', '.');
  if (trimmed === '') return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}
