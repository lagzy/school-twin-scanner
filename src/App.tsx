import { useEffect, type ReactNode } from 'react';
import { TabBar, type TabId } from './components/TabBar';
import { AppProvider } from './components/app';
import { useRoute, type Route } from './components/router';
import { AreaDetail } from './features/areas/AreaDetail';
import { AreasScreen } from './features/areas/AreasScreen';
import { CorrectionDetail, CorrectionsScreen } from './features/corrections/CorrectionsScreen';
import { Dashboard } from './features/dashboard/Dashboard';
import { ExportScreen } from './features/export/ExportScreen';
import { ImportScreen } from './features/import/ImportScreen';
import { MapScreen } from './features/map/MapScreen';
import { MeasurementsScreen } from './features/measurements/MeasurementsScreen';
import { MoreScreen } from './features/more/MoreScreen';
import { PhotoDetail } from './features/scan/PhotoDetail';
import { ScanScreen } from './features/scan/ScanScreen';
import { SessionDetail } from './features/scan/SessionDetail';
import { SettingsScreen } from './features/settings/SettingsScreen';
import { ViewerScreen } from './features/viewer/ViewerScreen';

function resolve(route: Route): { tab: TabId; screen: ReactNode } {
  const [section, id] = route.parts;
  switch (section) {
    case 'areas':
      return { tab: 'areas', screen: id ? <AreaDetail key={id} areaId={id} /> : <AreasScreen /> };
    case 'scan':
      return { tab: 'scan', screen: <ScanScreen /> };
    case 'sessions':
      return { tab: 'scan', screen: id ? <SessionDetail key={id} sessionId={id} /> : <ScanScreen /> };
    case 'photos':
      return { tab: 'scan', screen: id ? <PhotoDetail key={id} photoId={id} /> : <ScanScreen /> };
    case 'map':
      return { tab: 'map', screen: <MapScreen /> };
    case 'more':
      return { tab: 'more', screen: <MoreScreen /> };
    case 'measurements':
      return { tab: 'more', screen: <MeasurementsScreen route={route} /> };
    case 'corrections':
      return {
        tab: 'more',
        screen: id ? <CorrectionDetail key={id} correctionId={id} /> : <CorrectionsScreen route={route} />,
      };
    case 'viewer':
      return { tab: 'more', screen: <ViewerScreen areaId={id ?? null} /> };
    case 'export':
      // Keyed by the linked session so "Export this session" always starts from that session.
      return { tab: 'more', screen: <ExportScreen key={route.params.get('session') ?? ''} route={route} /> };
    case 'import':
      return { tab: 'more', screen: <ImportScreen /> };
    case 'settings':
      return { tab: 'more', screen: <SettingsScreen /> };
    default:
      return { tab: 'home', screen: <Dashboard /> };
  }
}

function Shell() {
  const route = useRoute();
  const path = route.parts.join('/');
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [path]);
  const { tab, screen } = resolve(route);
  return (
    <div className="app">
      {screen}
      <TabBar active={tab} />
    </div>
  );
}

export function App() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  );
}
