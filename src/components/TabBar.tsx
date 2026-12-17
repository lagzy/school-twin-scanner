import type { MessageKey } from '../i18n';
import { useApp } from './app';
import { Icon, type IconName } from './icons';

export type TabId = 'home' | 'areas' | 'scan' | 'map' | 'more';

const TABS: ReadonlyArray<{ id: TabId; href: string; icon: IconName; label: MessageKey }> = [
  { id: 'home', href: '#/', icon: 'home', label: 'tab.home' },
  { id: 'areas', href: '#/areas', icon: 'areas', label: 'tab.areas' },
  { id: 'scan', href: '#/scan', icon: 'camera', label: 'tab.scan' },
  { id: 'map', href: '#/map', icon: 'map', label: 'tab.map' },
  { id: 'more', href: '#/more', icon: 'more', label: 'tab.more' },
];

export function TabBar({ active }: { active: TabId }) {
  const { t } = useApp();
  return (
    <nav className="tabbar" aria-label={t('tab.navigation')}>
      {TABS.map((tab) => (
        <a
          key={tab.id}
          href={tab.href}
          className={tab.id === active ? 'tab active' : 'tab'}
          aria-current={tab.id === active ? 'page' : undefined}
          data-testid={`tab-${tab.id}`}
        >
          <Icon name={tab.icon} />
          <span>{t(tab.label)}</span>
        </a>
      ))}
    </nav>
  );
}
