import { IDBFactory } from 'fake-indexeddb';
import { closeDb } from '../src/lib/db';
import type { SensorSample } from '../src/lib/types';

/** Fresh, empty IndexedDB; the next access seeds it again. */
export async function resetDb(): Promise<void> {
  await closeDb();
  globalThis.indexedDB = new IDBFactory();
}

/** Deterministic pseudo-random bytes, so failures reproduce. */
export function randomBytes(length: number, seed: number): Uint8Array {
  const out = new Uint8Array(length);
  let s = seed >>> 0 || 1;
  for (let i = 0; i < length; i++) {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    out[i] = s & 0xff;
  }
  return out;
}

/** Smallest byte sequence the JPEG header parser accepts, padded with noise. */
export function fakeJpeg(width: number, height: number, payload: number, seed: number): Uint8Array {
  const head = [
    0xff, 0xd8, // SOI
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, // APP0
    0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, 0x03,
    0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, // SOF0
  ];
  const out = new Uint8Array(head.length + payload);
  out.set(head, 0);
  out.set(randomBytes(payload, seed), head.length);
  return out;
}

export function fakePng(width: number, height: number): Uint8Array {
  const out = new Uint8Array(33);
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 0);
  const view = new DataView(out.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  out[24] = 8;
  out[25] = 2;
  return out;
}

/** A complete device reading. The coordinates are synthetic; no real place is meant. */
export const DEVICE_SAMPLE: SensorSample = {
  gps: { lat: 10.5, lon: 20.25, altitudeM: 432.1, accuracyM: 6.5, altitudeAccuracyM: 4, source: 'device' },
  heading: { degrees: 212.4, accuracyDeg: 15, reference: 'magnetic', source: 'device' },
  tilt: { alpha: 12.1, beta: 78.4, gamma: -1.2, source: 'device' },
  sensorStatus: { gps: 'ok', orientation: 'ok' },
};

export const DENIED_SAMPLE: SensorSample = {
  gps: null,
  heading: null,
  tilt: null,
  sensorStatus: { gps: 'denied', orientation: 'unavailable' },
};

export async function bytesOf(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer());
}
