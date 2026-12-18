/**
 * Sensor handling in two layers:
 *  - pure mapping from "what the browser reported" to contract fields (unit tested), and
 *  - `SensorController`, which talks to Geolocation and DeviceOrientation in the browser.
 *
 * Rule for both: a value that was not measured is `null` with the matching status.
 * Nothing is defaulted, guessed or carried over from an earlier photo.
 */
import { deferred } from './async';
import type {
  Gps,
  Heading,
  HeadingReference,
  SensorSample,
  SensorStatus,
  Tilt,
} from './types';

export const NOT_REQUESTED_SAMPLE: SensorSample = Object.freeze({
  gps: null,
  heading: null,
  tilt: null,
  sensorStatus: Object.freeze({ gps: 'not_requested', orientation: 'not_requested' }),
}) as SensorSample;

/* ---------- pure mapping ---------- */

export interface GeoCoords {
  latitude: number;
  longitude: number;
  altitude: number | null;
  accuracy: number | null;
  altitudeAccuracy: number | null;
}

export type GeoOutcome =
  | { kind: 'position'; coords: GeoCoords }
  /** `code` as in GeolocationPositionError: 1 denied, 2 unavailable, 3 timeout. */
  | { kind: 'error'; code: number }
  | { kind: 'timeout' }
  | { kind: 'unsupported' }
  | { kind: 'not_requested' };

const finiteOrNull = (v: number | null | undefined): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

function currentScreenAngle(): number | null {
  if (typeof screen !== 'undefined' && screen.orientation) {
    const angle = normalizeScreenAngle(screen.orientation.angle);
    if (angle !== null) return angle;
  }
  if (typeof window !== 'undefined' && 'orientation' in window) {
    return normalizeScreenAngle(window.orientation);
  }
  return null;
}

export function mapGeoOutcome(o: GeoOutcome): { gps: Gps | null; status: SensorStatus } {
  switch (o.kind) {
    case 'position': {
      const lat = finiteOrNull(o.coords.latitude);
      const lon = finiteOrNull(o.coords.longitude);
      if (lat === null || lon === null) return { gps: null, status: 'unavailable' };
      return {
        gps: {
          lat,
          lon,
          altitudeM: finiteOrNull(o.coords.altitude),
          accuracyM: finiteOrNull(o.coords.accuracy),
          altitudeAccuracyM: finiteOrNull(o.coords.altitudeAccuracy),
          source: 'device',
        },
        status: 'ok',
      };
    }
    case 'error':
      if (o.code === 1) return { gps: null, status: 'denied' };
      if (o.code === 3) return { gps: null, status: 'timeout' };
      return { gps: null, status: 'unavailable' };
    case 'timeout':
      return { gps: null, status: 'timeout' };
    case 'unsupported':
      return { gps: null, status: 'unavailable' };
    case 'not_requested':
      return { gps: null, status: 'not_requested' };
  }
}

export interface OrientationReading {
  alpha: number | null;
  beta: number | null;
  gamma: number | null;
  /** True when alpha is referenced to the Earth frame (`deviceorientationabsolute`). */
  absolute: boolean;
  /** iOS only. Negative means the compass is not calibrated. */
  webkitCompassHeading?: number | null;
  webkitCompassAccuracy?: number | null;
  /** Screen orientation angle at the time of the reading, if the browser reports one. */
  screenAngle?: number | null;
}

/** Normalises a screen orientation angle to 0, 90, 180 or 270; null when unknown. */
export function normalizeScreenAngle(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return ((value % 360) + 360) % 360;
}

export type OrientationOutcome =
  | { kind: 'reading'; reading: OrientationReading }
  | { kind: 'denied' }
  | { kind: 'unsupported' }
  | { kind: 'not_requested' }
  /** Permission is there but no event arrived (typical for a desktop without sensors). */
  | { kind: 'no_data' };

/**
 * Compass heading of the direction the rear camera looks at, from Earth-referenced
 * Euler angles (worked example of the W3C DeviceOrientation specification).
 * `null` when the camera points straight up or down, where no heading exists.
 */
export function cameraHeadingDeg(alpha: number, beta: number, gamma: number): number | null {
  const rad = Math.PI / 180;
  const sX = Math.sin(beta * rad);
  const cY = Math.cos(gamma * rad);
  const sY = Math.sin(gamma * rad);
  const cZ = Math.cos(alpha * rad);
  const sZ = Math.sin(alpha * rad);
  const vx = -cZ * sY - sZ * sX * cY;
  const vy = -sZ * sY + cZ * sX * cY;
  if (Math.hypot(vx, vy) < 0.05) return null;
  const deg = Math.atan2(vx, vy) / rad;
  return (deg + 360) % 360;
}

export function mapOrientationOutcome(o: OrientationOutcome): {
  heading: Heading | null;
  tilt: Tilt | null;
  status: SensorStatus;
} {
  if (o.kind === 'denied') return { heading: null, tilt: null, status: 'denied' };
  if (o.kind === 'not_requested') return { heading: null, tilt: null, status: 'not_requested' };
  if (o.kind !== 'reading') return { heading: null, tilt: null, status: 'unavailable' };

  const r = o.reading;
  const alpha = finiteOrNull(r.alpha);
  const beta = finiteOrNull(r.beta);
  const gamma = finiteOrNull(r.gamma);
  const tilt: Tilt | null =
    alpha === null && beta === null && gamma === null
      ? null
      : {
          alpha,
          beta,
          gamma,
          screenAngle: normalizeScreenAngle(r.screenAngle),
          source: 'device',
        };

  let heading: Heading | null = null;
  const compass = finiteOrNull(r.webkitCompassHeading);
  const accuracy = finiteOrNull(r.webkitCompassAccuracy);
  // Apple: a negative webkitCompassAccuracy means "not calibrated, not usable".
  if (compass !== null && compass >= 0 && (accuracy === null || accuracy >= 0)) {
    heading = {
      degrees: compass % 360,
      accuracyDeg: accuracy !== null && accuracy >= 0 ? accuracy : null,
      reference: 'magnetic',
      source: 'device',
      // webkitCompassHeading refers to the device's top edge, not the rear camera.
      axis: 'device_top',
    };
  } else if (r.absolute && alpha !== null && beta !== null && gamma !== null) {
    const degrees = cameraHeadingDeg(alpha, beta, gamma);
    // Browsers do not say whether the absolute frame uses magnetic or true north.
    if (degrees !== null) {
      heading = { degrees, accuracyDeg: null, reference: 'unknown', source: 'device', axis: 'camera' };
    }
  }

  if (!tilt && !heading) return { heading: null, tilt: null, status: 'unavailable' };
  return { heading, tilt, status: 'ok' };
}

export function buildSample(geo: GeoOutcome, orientation: OrientationOutcome): SensorSample {
  const g = mapGeoOutcome(geo);
  const o = mapOrientationOutcome(orientation);
  return {
    gps: g.gps,
    heading: o.heading,
    tilt: o.tilt,
    sensorStatus: { gps: g.status, orientation: o.status },
  };
}

/* ---------- values typed by the user ---------- */

export interface ManualGps {
  lat: number;
  lon: number;
  altitudeM: number | null;
  accuracyM: number | null;
}
export interface ManualHeading {
  degrees: number;
  reference: HeadingReference;
}
export interface ManualTilt {
  alpha: number | null;
  beta: number | null;
  gamma: number | null;
}

/**
 * `undefined` leaves a group untouched, `null` removes its value, an object stores the
 * typed values with `source: "manual"`.
 */
export interface ManualPatch {
  gps?: ManualGps | null;
  heading?: ManualHeading | null;
  tilt?: ManualTilt | null;
}

export function validateManualPatch(patch: ManualPatch): string | null {
  if (patch.gps) {
    const { lat, lon } = patch.gps;
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) return 'lat';
    if (!Number.isFinite(lon) || lon < -180 || lon > 180) return 'lon';
  }
  if (patch.heading && !Number.isFinite(patch.heading.degrees)) return 'heading';
  return null;
}

export function applyManualValues(current: SensorSample, patch: ManualPatch): SensorSample {
  const next: SensorSample = {
    gps: current.gps,
    heading: current.heading,
    tilt: current.tilt,
    sensorStatus: { ...current.sensorStatus },
  };
  if (patch.gps !== undefined) {
    if (patch.gps === null) {
      next.gps = null;
      next.sensorStatus.gps = 'unavailable';
    } else {
      next.gps = {
        lat: patch.gps.lat,
        lon: patch.gps.lon,
        altitudeM: finiteOrNull(patch.gps.altitudeM),
        accuracyM: finiteOrNull(patch.gps.accuracyM),
        altitudeAccuracyM: null,
        source: 'manual',
      };
      next.sensorStatus.gps = 'manual';
    }
  }
  if (patch.heading !== undefined) {
    next.heading =
      patch.heading === null
        ? null
        : {
            degrees: ((patch.heading.degrees % 360) + 360) % 360,
            accuracyDeg: null,
            reference: patch.heading.reference,
            source: 'manual',
            axis: 'camera',
          };
  }
  if (patch.tilt !== undefined) {
    const t = patch.tilt;
    const empty = t === null || (t.alpha === null && t.beta === null && t.gamma === null);
    next.tilt = empty
      ? null
      : {
          alpha: finiteOrNull(t.alpha),
          beta: finiteOrNull(t.beta),
          gamma: finiteOrNull(t.gamma),
          source: 'manual',
        };
  }
  if (patch.heading !== undefined || patch.tilt !== undefined) {
    const manual = next.heading?.source === 'manual' || next.tilt?.source === 'manual';
    if (manual) next.sensorStatus.orientation = 'manual';
    else if (next.heading || next.tilt) next.sensorStatus.orientation = 'ok';
    else next.sensorStatus.orientation = 'unavailable';
  }
  return next;
}

/* ---------- browser controller ---------- */

export type LiveStatus = SensorStatus | 'waiting';

export interface SensorState {
  enabled: boolean;
  gps: { status: LiveStatus; coords: GeoCoords | null; at: number | null };
  orientation: { status: LiveStatus; reading: OrientationReading | null; at: number | null };
}

interface IosOrientationEvent extends DeviceOrientationEvent {
  webkitCompassHeading?: number;
  webkitCompassAccuracy?: number;
}

type OrientationPermissionApi = { requestPermission?: () => Promise<'granted' | 'denied' | 'default'> };

/** A fix older than this is not attached to a photo. */
export const GPS_MAX_AGE_MS = 10_000;
/** How long a shutter press waits for a fresh fix before recording `timeout`. */
const GPS_WAIT_MS = 4_000;
/** An orientation event older than this is not attached to a photo. */
export const ORIENTATION_MAX_AGE_MS = 3_000;

/** True when the browser handed over a cached fix that is already too old to use. */
export function isStaleGpsFix(timestampMs: number, now: number): boolean {
  if (!Number.isFinite(timestampMs)) return true;
  return now - timestampMs > GPS_MAX_AGE_MS;
}

export interface TimedReading {
  reading: OrientationReading;
  /** Arrival time, epoch milliseconds. */
  at: number;
}

/**
 * Chooses between the latest `deviceorientationabsolute` and `deviceorientation` events.
 * The absolute one wins when it carries angles. A device without a magnetometer still
 * fires it, with all values `null`; that must not hide a relative reading that has values.
 */
export function pickOrientationReading(
  absolute: TimedReading | null,
  relative: TimedReading | null,
  now: number,
): TimedReading | null {
  const fresh = (r: TimedReading | null): TimedReading | null =>
    r !== null && now - r.at <= ORIENTATION_MAX_AGE_MS ? r : null;
  const a = fresh(absolute);
  const r = fresh(relative);
  if (a && (a.reading.alpha !== null || a.reading.beta !== null || a.reading.gamma !== null)) return a;
  return r ?? a;
}

export class SensorController {
  private enabled = false;
  private watchId: number | null = null;
  private geoSupported = typeof navigator !== 'undefined' && 'geolocation' in navigator;
  private geoDenied = false;
  private geoErrorCode: number | null = null;
  private fix: { coords: GeoCoords; at: number } | null = null;
  private fixWaiters = new Set<() => void>();

  private orientationPermission: 'granted' | 'denied' | 'unsupported' | 'not_requested' =
    typeof window !== 'undefined' && 'DeviceOrientationEvent' in window ? 'not_requested' : 'unsupported';
  private absolute: TimedReading | null = null;
  private relative: TimedReading | null = null;
  private listening = false;

  private listeners = new Set<() => void>();
  private ticker: number | undefined;
  private state: SensorState = this.computeState();

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getState = (): SensorState => this.state;

  private publish(): void {
    this.state = this.computeState();
    for (const l of [...this.listeners]) l();
  }

  private orientationOutcome(now: number): OrientationOutcome {
    if (this.orientationPermission === 'unsupported') return { kind: 'unsupported' };
    if (this.orientationPermission === 'denied') return { kind: 'denied' };
    if (!this.enabled || this.orientationPermission === 'not_requested') return { kind: 'not_requested' };
    const r = pickOrientationReading(this.absolute, this.relative, now);
    return r ? { kind: 'reading', reading: r.reading } : { kind: 'no_data' };
  }

  private geoOutcomeNow(now: number): GeoOutcome | null {
    if (!this.geoSupported) return { kind: 'unsupported' };
    if (this.geoDenied) return { kind: 'error', code: 1 };
    if (!this.enabled) return { kind: 'not_requested' };
    if (this.fix && now - this.fix.at <= GPS_MAX_AGE_MS) return { kind: 'position', coords: this.fix.coords };
    return null;
  }

  private computeState(): SensorState {
    const now = Date.now();
    const geo = this.geoOutcomeNow(now);
    let gpsStatus: LiveStatus;
    if (geo) gpsStatus = mapGeoOutcome(geo).status;
    else if (this.geoErrorCode === 2) gpsStatus = 'unavailable';
    else gpsStatus = 'waiting';

    const ori = this.orientationOutcome(now);
    let oriStatus: LiveStatus = mapOrientationOutcome(ori).status;
    // No event yet right after enabling: still waiting rather than unavailable.
    if (ori.kind === 'no_data' && this.absolute === null && this.relative === null) oriStatus = 'waiting';
    const reading = ori.kind === 'reading' ? ori.reading : null;

    return {
      enabled: this.enabled,
      gps: {
        status: gpsStatus,
        coords: geo?.kind === 'position' ? geo.coords : null,
        at: geo?.kind === 'position' ? (this.fix?.at ?? null) : null,
      },
      orientation: { status: oriStatus, reading, at: reading ? now : null },
    };
  }

  /**
   * Starts both sensors. Has to run inside a user gesture: iOS only shows the
   * motion/orientation prompt when `requestPermission()` is called from one.
   */
  async enable(): Promise<void> {
    this.enabled = true;
    // First statement that touches a permission API, so it stays inside the gesture.
    const permission = this.requestOrientationPermission();
    this.startGeolocation();
    this.ticker ??= window.setInterval(() => this.publish(), 1000);
    this.publish();
    await permission;
    this.publish();
  }

  private async requestOrientationPermission(): Promise<void> {
    if (this.orientationPermission === 'unsupported' || this.orientationPermission === 'granted') return;
    // lib.dom has no typing for the iOS-only static `requestPermission`.
    const api = DeviceOrientationEvent as unknown as OrientationPermissionApi;
    if (typeof api.requestPermission === 'function') {
      try {
        const answer = await api.requestPermission();
        this.orientationPermission = answer === 'granted' ? 'granted' : 'denied';
      } catch {
        // Not called from a gesture, or the prompt could not be shown: still not requested.
        this.orientationPermission = 'not_requested';
      }
    } else {
      this.orientationPermission = 'granted';
    }
    if (this.orientationPermission === 'granted') this.listenOrientation();
  }

  private listenOrientation(): void {
    if (this.listening) return;
    this.listening = true;
    const toReading = (e: IosOrientationEvent, absolute: boolean): OrientationReading => ({
      alpha: e.alpha,
      beta: e.beta,
      gamma: e.gamma,
      absolute,
      webkitCompassHeading: e.webkitCompassHeading ?? null,
      webkitCompassAccuracy: e.webkitCompassAccuracy ?? null,
      screenAngle: currentScreenAngle(),
    });
    window.addEventListener('deviceorientationabsolute', ((e: DeviceOrientationEvent) => {
      this.absolute = { reading: toReading(e, true), at: Date.now() };
    }) as EventListener);
    window.addEventListener('deviceorientation', (e: DeviceOrientationEvent) => {
      this.relative = { reading: toReading(e, e.absolute === true), at: Date.now() };
    });
  }

  private startGeolocation(): void {
    if (!this.geoSupported || this.watchId !== null) return;
    this.watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const receivedAt = Date.now();
        // An old cached fix must not be stamped as fresh (GeolocationPosition.timestamp).
        if (isStaleGpsFix(pos.timestamp, receivedAt)) return;
        const c = pos.coords;
        this.fix = {
          coords: {
            latitude: c.latitude,
            longitude: c.longitude,
            altitude: c.altitude,
            accuracy: c.accuracy,
            altitudeAccuracy: c.altitudeAccuracy,
          },
          // Arrival time, not pos.timestamp: the freshness check must not depend on the GPS clock.
          at: Date.now(),
        };
        this.geoErrorCode = null;
        this.geoDenied = false;
        for (const w of [...this.fixWaiters]) w();
        this.publish();
      },
      (err) => {
        this.geoErrorCode = err.code;
        if (err.code === 1) {
          this.geoDenied = true;
          this.stopGeolocation();
        }
        for (const w of [...this.fixWaiters]) w();
        this.publish();
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20_000 },
    );
  }

  private stopGeolocation(): void {
    if (this.watchId !== null) navigator.geolocation.clearWatch(this.watchId);
    this.watchId = null;
  }

  disable(): void {
    this.enabled = false;
    this.stopGeolocation();
    clearInterval(this.ticker);
    this.ticker = undefined;
    this.fix = null;
    this.publish();
  }

  /**
   * Reading for one photo, taken now. GPS waits briefly for a fresh fix; if none
   * arrives the photo gets `gps: null` with status `timeout`.
   */
  async sample(waitMs: number = GPS_WAIT_MS): Promise<SensorSample> {
    const pressedAt = Date.now();
    const orientation = this.orientationOutcome(pressedAt);
    let geo = this.geoOutcomeNow(pressedAt);
    if (!geo) {
      const next = deferred<void>();
      const wake = () => next.resolve();
      this.fixWaiters.add(wake);
      const timer = setTimeout(wake, waitMs);
      await next.promise;
      clearTimeout(timer);
      this.fixWaiters.delete(wake);
      geo = this.geoOutcomeNow(Date.now());
      if (!geo) geo = this.geoErrorCode === 2 ? { kind: 'error', code: 2 } : { kind: 'timeout' };
    }
    return buildSample(geo, orientation);
  }
}

let shared: SensorController | null = null;

export function sensors(): SensorController {
  shared ??= new SensorController();
  return shared;
}
