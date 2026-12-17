import { useApp, useLive } from '../../components/app';
import { Icon, type IconName } from '../../components/icons';
import { Screen } from '../../components/ui';
import type { MessageKey } from '../../i18n';
import { getTotals } from '../../lib/db';

const LINKS: ReadonlyArray<{ href: string; icon: IconName; label: MessageKey; hint: MessageKey; testId: string }> = [
  { href: '#/measurements', icon: 'ruler', label: 'more.measurements', hint: 'more.measurementsHint', testId: 'more-measurements' },
  { href: '#/corrections', icon: 'edit', label: 'more.corrections', hint: 'more.correctionsHint', testId: 'more-corrections' },
  { href: '#/viewer', icon: 'cube', label: 'more.viewer', hint: 'more.viewerHint', testId: 'more-viewer' },
  { href: '#/export', icon: 'export', label: 'more.export', hint: 'more.exportHint', testId: 'more-export' },
  { href: '#/import', icon: 'import', label: 'more.import', hint: 'more.importHint', testId: 'more-import' },
  { href: '#/settings', icon: 'settings', label: 'more.settings', hint: 'more.settingsHint', testId: 'more-settings' },
];

export function MoreScreen() {
  const { t } = useApp();
  const totals = useLive(getTotals);
  const counts: Partial<Record<string, number>> = {
    '#/measurements': totals?.measurements,
    '#/corrections': totals?.corrections,
  };
  return (
    <Screen title={t('tab.more')}>
      <ul className="list card flush">
        {LINKS.map((link) => (
          <li key={link.href}>
            <a className="row tall" href={link.href} data-testid={link.testId}>
              <Icon name={link.icon} />
              <span className="row-main">
                {t(link.label)}
                <small>{t(link.hint)}</small>
              </span>
              {counts[link.href] !== undefined ? <span className="count">{counts[link.href]}</span> : null}
              <Icon name="chevron" />
            </a>
          </li>
        ))}
      </ul>
      <p className="hint center">{t('more.privacy')}</p>
    </Screen>
  );
}
