import { useSyncExternalStore } from 'react';
import { mapOrientationOutcome, sensors, type LiveStatus } from '../lib/sensors';
import { useApp } from './app';
import { Icon } from './icons';

function statusClass(status: LiveStatus): string {
  if (status === 'ok') return 'sensor ok';
  if (status === 'waiting' || status === 'not_requested') return 'sensor idle';
  return 'sensor bad';
}

/** Live state of GPS and compass, with the button that starts them from a tap. */
export function SensorPanel({ compact = false }: { compact?: boolean }) {
  const { t, updateSettings } = useApp();
  const controller = sensors();
  const state = useSyncExternalStore(controller.subscribe, controller.getState);
  const { gps, orientation } = state;
  const mapped = orientation.reading
    ? mapOrientationOutcome({ kind: 'reading', reading: orientation.reading })
    : null;
  const needsTap = !state.enabled || orientation.status === 'not_requested';

  const enable = (): void => {
    // Called straight from the tap: iOS shows its motion prompt only then.
    void controller.enable();
    void updateSettings({ sensorsEnabled: true });
  };
  const disable = (): void => {
    controller.disable();
    void updateSettings({ sensorsEnabled: false });
  };

  const gpsText =
    gps.coords && gps.status === 'ok'
      ? `${gps.coords.latitude.toFixed(5)}, ${gps.coords.longitude.toFixed(5)}` +
        (gps.coords.accuracy !== null ? ` ±${Math.round(gps.coords.accuracy)} m` : '')
      : t(`sensor.${gps.status}`);
  const headingText = mapped?.heading ? `${Math.round(mapped.heading.degrees)}°` : null;
  const tiltText =
    mapped?.tilt && mapped.tilt.beta !== null && mapped.tilt.gamma !== null
      ? `β ${Math.round(mapped.tilt.beta)}° γ ${Math.round(mapped.tilt.gamma)}°`
      : null;
  const orientationText =
    orientation.status === 'ok'
      ? [headingText ?? t('sensor.noHeading'), tiltText].filter(Boolean).join(' · ')
      : t(`sensor.${orientation.status}`);

  return (
    <div className={compact ? 'sensor-panel compact' : 'sensor-panel card'} data-testid="sensor-panel">
      <div className={statusClass(gps.status)} data-testid="sensor-gps" data-status={gps.status}>
        <Icon name="pin" size={20} />
        <span className="sensor-label">{t('sensor.gps')}</span>
        <span className="sensor-value">{gpsText}</span>
      </div>
      <div
        className={statusClass(orientation.status)}
        data-testid="sensor-orientation"
        data-status={orientation.status}
      >
        <Icon name="compass" size={20} />
        <span className="sensor-label">{t('sensor.compass')}</span>
        <span className="sensor-value">{orientationText}</span>
      </div>
      {compact ? null : (
        <>
          {needsTap ? (
            <button type="button" className="btn primary" data-testid="sensors-enable" onClick={enable}>
              {t('sensor.enable')}
            </button>
          ) : (
            <button type="button" className="btn" onClick={disable}>
              {t('sensor.disable')}
            </button>
          )}
          <p className="hint">{t('sensor.hint')}</p>
        </>
      )}
    </div>
  );
}
