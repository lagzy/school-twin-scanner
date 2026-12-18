import { beforeEach, describe, expect, it } from 'vitest';
import { addPhoto, listPhotos, startSession } from '../src/lib/db';
import {
  applyManualValues,
  buildSample,
  cameraHeadingDeg,
  GPS_MAX_AGE_MS,
  isStaleGpsFix,
  mapGeoOutcome,
  mapOrientationOutcome,
  normalizeScreenAngle,
  NOT_REQUESTED_SAMPLE,
  ORIENTATION_MAX_AGE_MS,
  pickOrientationReading,
  validateManualPatch,
  type GeoCoords,
  type OrientationReading,
} from '../src/lib/sensors';
import { DEVICE_SAMPLE, randomBytes, resetDb } from './helpers';

// Synthetic coordinates; no real place is meant.
const COORDS: GeoCoords = { latitude: 10.5, longitude: 20.25, altitude: 432.1, accuracy: 6.5, altitudeAccuracy: 4 };

describe('geolocation mapping', () => {
  it('maps a fix to device GPS values', () => {
    expect(mapGeoOutcome({ kind: 'position', coords: COORDS })).toEqual({
      gps: { lat: 10.5, lon: 20.25, altitudeM: 432.1, accuracyM: 6.5, altitudeAccuracyM: 4, source: 'device' },
      status: 'ok',
    });
  });

  it('keeps optional values the device did not report as null', () => {
    const { gps } = mapGeoOutcome({ kind: 'position', coords: { ...COORDS, altitude: null, altitudeAccuracy: null } });
    expect(gps).toMatchObject({ altitudeM: null, altitudeAccuracyM: null, accuracyM: 6.5 });
  });

  it.each([
    [{ kind: 'error', code: 1 } as const, 'denied'],
    [{ kind: 'error', code: 2 } as const, 'unavailable'],
    [{ kind: 'error', code: 3 } as const, 'timeout'],
    [{ kind: 'timeout' } as const, 'timeout'],
    [{ kind: 'unsupported' } as const, 'unavailable'],
    [{ kind: 'not_requested' } as const, 'not_requested'],
  ])('stores null with the matching status for %j', (outcome, status) => {
    expect(mapGeoOutcome(outcome)).toEqual({ gps: null, status });
  });

  it('treats a fix without usable coordinates as unavailable', () => {
    expect(mapGeoOutcome({ kind: 'position', coords: { ...COORDS, latitude: Number.NaN } })).toEqual({
      gps: null,
      status: 'unavailable',
    });
  });
});

describe('orientation mapping', () => {
  const reading = (r: Partial<OrientationReading>): OrientationReading => ({
    alpha: null,
    beta: null,
    gamma: null,
    absolute: false,
    ...r,
  });

  it.each([
    [{ kind: 'denied' } as const, 'denied'],
    [{ kind: 'unsupported' } as const, 'unavailable'],
    [{ kind: 'no_data' } as const, 'unavailable'],
    [{ kind: 'not_requested' } as const, 'not_requested'],
  ])('stores null heading and tilt for %j', (outcome, status) => {
    expect(mapOrientationOutcome(outcome)).toEqual({ heading: null, tilt: null, status });
  });

  it('uses the iOS compass heading and accuracy as magnetic with a device-top axis', () => {
    const out = mapOrientationOutcome({
      kind: 'reading',
      reading: reading({
        alpha: 12.1,
        beta: 78.4,
        gamma: -1.2,
        screenAngle: 90,
        webkitCompassHeading: 212.4,
        webkitCompassAccuracy: 15,
      }),
    });
    expect(out).toEqual({
      heading: {
        degrees: 212.4,
        accuracyDeg: 15,
        reference: 'magnetic',
        source: 'device',
        axis: 'device_top',
      },
      tilt: { alpha: 12.1, beta: 78.4, gamma: -1.2, source: 'device', screenAngle: 90 },
      status: 'ok',
    });
  });

  it('does not invent a heading from an uncalibrated iOS compass', () => {
    const out = mapOrientationOutcome({
      kind: 'reading',
      reading: reading({ alpha: 3, beta: 80, gamma: 0, webkitCompassHeading: -1, webkitCompassAccuracy: -1 }),
    });
    expect(out.heading).toBeNull();
    expect(out.tilt).toEqual({ alpha: 3, beta: 80, gamma: 0, source: 'device', screenAngle: null });
    expect(out.status).toBe('ok');
  });

  it('ignores a compass angle when iOS reports negative accuracy (not usable)', () => {
    const out = mapOrientationOutcome({
      kind: 'reading',
      reading: reading({ alpha: 3, beta: 80, gamma: 0, webkitCompassHeading: 212.4, webkitCompassAccuracy: -1 }),
    });
    expect(out.heading).toBeNull();
    expect(out.tilt).toEqual({ alpha: 3, beta: 80, gamma: 0, source: 'device', screenAngle: null });
  });

  it('does not derive a heading from a relative alpha', () => {
    const out = mapOrientationOutcome({ kind: 'reading', reading: reading({ alpha: 90, beta: 90, gamma: 0 }) });
    expect(out.heading).toBeNull();
    expect(out.status).toBe('ok');
  });

  it('derives the camera heading from absolute angles, with unknown reference', () => {
    const out = mapOrientationOutcome({
      kind: 'reading',
      reading: reading({ alpha: 90, beta: 90, gamma: 0, absolute: true }),
    });
    expect(out.heading).toMatchObject({
      accuracyDeg: null,
      reference: 'unknown',
      source: 'device',
      axis: 'camera',
    });
    expect(out.heading!.degrees).toBeCloseTo(270, 6);
  });

  it('reports unavailable when an event carries no values (desktop without sensors)', () => {
    expect(mapOrientationOutcome({ kind: 'reading', reading: reading({}) })).toEqual({
      heading: null,
      tilt: null,
      status: 'unavailable',
    });
  });

  it('computes the direction the rear camera looks at', () => {
    // Phone upright, screen towards the user.
    expect(cameraHeadingDeg(0, 90, 0)).toBeCloseTo(0, 6);
    expect(cameraHeadingDeg(270, 90, 0)).toBeCloseTo(90, 6);
    expect(cameraHeadingDeg(180, 90, 0)).toBeCloseTo(180, 6);
    expect(cameraHeadingDeg(90, 60, 0)).toBeCloseTo(270, 6);
    // Lying flat, camera towards the floor: there is no heading.
    expect(cameraHeadingDeg(45, 0, 0)).toBeNull();
  });

  it('falls back to the relative event when the absolute one carries no angles', () => {
    const now = 1_000_000;
    const empty = { reading: reading({ absolute: true }), at: now - 10 };
    const relative = { reading: reading({ alpha: 30, beta: 80, gamma: 2 }), at: now - 20 };
    const absolute = { reading: reading({ alpha: 200, beta: 80, gamma: 2, absolute: true }), at: now - 30 };
    // Seen in Chrome on a machine without magnetometer: `deviceorientationabsolute` fires with nulls.
    expect(pickOrientationReading(empty, relative, now)).toBe(relative);
    expect(pickOrientationReading(absolute, relative, now)).toBe(absolute);
    expect(pickOrientationReading(null, relative, now)).toBe(relative);
    // Only an empty event: it is passed on and maps to "unavailable".
    expect(pickOrientationReading(empty, null, now)).toBe(empty);
    expect(mapOrientationOutcome({ kind: 'reading', reading: empty.reading }).status).toBe('unavailable');
  });

  it('ignores readings that are too old to describe the photo', () => {
    const now = 1_000_000;
    const stale = { reading: reading({ alpha: 30, beta: 80, gamma: 2 }), at: now - ORIENTATION_MAX_AGE_MS - 1 };
    const fresh = { reading: reading({ alpha: 31, beta: 80, gamma: 2 }), at: now - ORIENTATION_MAX_AGE_MS };
    expect(pickOrientationReading(stale, stale, now)).toBeNull();
    expect(pickOrientationReading(stale, fresh, now)).toBe(fresh);
  });
});

describe('sample for a photo', () => {
  beforeEach(resetDb);

  it('combines both sensors and never fills a gap', () => {
    expect(buildSample({ kind: 'error', code: 1 }, { kind: 'unsupported' })).toEqual({
      gps: null,
      heading: null,
      tilt: null,
      sensorStatus: { gps: 'denied', orientation: 'unavailable' },
    });
    expect(buildSample({ kind: 'position', coords: COORDS }, { kind: 'denied' })).toMatchObject({
      gps: { lat: 10.5, source: 'device' },
      heading: null,
      tilt: null,
      sensorStatus: { gps: 'ok', orientation: 'denied' },
    });
  });

  it('stores a denied sample on the photo as null plus status', async () => {
    const session = await startSession();
    const denied = buildSample({ kind: 'error', code: 1 }, { kind: 'denied' });
    const stored = await addPhoto({
      sessionId: session.id,
      areaId: 'turnhalle',
      bytes: randomBytes(100, 1),
      declaredMime: 'image/jpeg',
      mode: 'live',
      sample: denied,
      capturedAt: '2026-12-17T13:00:00.000Z',
    });
    expect(stored).toMatchObject({
      gps: null,
      heading: null,
      tilt: null,
      sensorStatus: { gps: 'denied', orientation: 'denied' },
      capture: { mode: 'live', sensorTiming: 'at_shutter' },
    });
  });

  it('does not carry values from one photo to the next', async () => {
    const session = await startSession();
    const base = { sessionId: session.id, areaId: 'turnhalle', declaredMime: 'image/jpeg', mode: 'native' as const };
    await addPhoto({ ...base, bytes: randomBytes(100, 1), sample: DEVICE_SAMPLE, capturedAt: '2026-12-17T13:00:00.000Z' });
    await addPhoto({
      ...base,
      bytes: randomBytes(100, 2),
      sample: buildSample({ kind: 'timeout' }, { kind: 'no_data' }),
      capturedAt: '2026-12-17T13:00:05.000Z',
    });
    const [first, second] = await listPhotos();
    expect(first!.gps).not.toBeNull();
    expect(second).toMatchObject({
      gps: null,
      heading: null,
      tilt: null,
      sensorStatus: { gps: 'timeout', orientation: 'unavailable' },
    });
  });

  it('strips sensor values from a library import', async () => {
    const session = await startSession();
    const stored = await addPhoto({
      sessionId: session.id,
      areaId: 'turnhalle',
      bytes: randomBytes(100, 3),
      declaredMime: 'image/jpeg',
      mode: 'library',
      sample: DEVICE_SAMPLE,
      capturedAt: '2026-12-17T13:00:00.000Z',
    });
    expect(stored).toMatchObject({ ...NOT_REQUESTED_SAMPLE, capture: { mode: 'library', sensorTiming: 'none' } });
  });
});

describe('values typed by hand', () => {
  it('marks them as manual', () => {
    const next = applyManualValues(NOT_REQUESTED_SAMPLE, {
      gps: { lat: 10.6, lon: 20.35, altitudeM: null, accuracyM: 10 },
      heading: { degrees: 370, reference: 'true' },
      tilt: { alpha: null, beta: 85, gamma: 0 },
    });
    expect(next).toEqual({
      gps: { lat: 10.6, lon: 20.35, altitudeM: null, accuracyM: 10, altitudeAccuracyM: null, source: 'manual' },
      heading: { degrees: 10, accuracyDeg: null, reference: 'true', source: 'manual', axis: 'camera' },
      tilt: { alpha: null, beta: 85, gamma: 0, source: 'manual' },
      sensorStatus: { gps: 'manual', orientation: 'manual' },
    });
    // The input sample is not modified.
    expect(NOT_REQUESTED_SAMPLE.gps).toBeNull();
  });

  it('leaves untouched groups alone and can remove a value', () => {
    const headingOnly = applyManualValues(DEVICE_SAMPLE, { heading: { degrees: 90, reference: 'magnetic' } });
    expect(headingOnly.gps).toEqual(DEVICE_SAMPLE.gps);
    expect(headingOnly.tilt).toEqual(DEVICE_SAMPLE.tilt);
    expect(headingOnly.sensorStatus).toEqual({ gps: 'ok', orientation: 'manual' });

    const cleared = applyManualValues(headingOnly, { gps: null, heading: null, tilt: null });
    expect(cleared).toEqual({
      gps: null,
      heading: null,
      tilt: null,
      sensorStatus: { gps: 'unavailable', orientation: 'unavailable' },
    });
  });

  it('normalises screen orientation angles', () => {
    expect(normalizeScreenAngle(0)).toBe(0);
    expect(normalizeScreenAngle(90)).toBe(90);
    expect(normalizeScreenAngle(-90)).toBe(270);
    expect(normalizeScreenAngle(450)).toBe(90);
    expect(normalizeScreenAngle(undefined)).toBeNull();
    expect(normalizeScreenAngle(Number.NaN)).toBeNull();
  });

  it('rejects GPS fixes whose position timestamp is older than the staleness limit', () => {
    const now = 1_000_000;
    expect(isStaleGpsFix(now, now)).toBe(false);
    expect(isStaleGpsFix(now - GPS_MAX_AGE_MS, now)).toBe(false);
    expect(isStaleGpsFix(now - GPS_MAX_AGE_MS - 1, now)).toBe(true);
    expect(isStaleGpsFix(Number.NaN, now)).toBe(true);
  });

  it('rejects coordinates outside the globe', () => {
    expect(validateManualPatch({ gps: { lat: 91, lon: 20, altitudeM: null, accuracyM: null } })).toBe('lat');
    expect(validateManualPatch({ gps: { lat: 10, lon: 181, altitudeM: null, accuracyM: null } })).toBe('lon');
    expect(validateManualPatch({ gps: { lat: 10, lon: 20, altitudeM: null, accuracyM: null } })).toBeNull();
  });
});
