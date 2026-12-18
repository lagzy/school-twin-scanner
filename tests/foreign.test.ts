import { strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { beforeEach, describe, expect, it } from 'vitest';
import { addPhoto, getTotals, startSession } from '../src/lib/db';
import { buildPart, planExport } from '../src/lib/exportZip';
import { importArchive, importScanArchive, validateScanArchive } from '../src/lib/importZip';
import type { Manifest, PhotoMeta } from '../src/lib/types';
import { ArchiveError, type ArchiveErrorCode } from '../src/lib/validation';
import { bytesOf, DEVICE_SAMPLE, randomBytes, resetDb } from './helpers';

const blobOf = (files: Zippable): Blob => new Blob([zipSync(files) as BlobPart]);

async function expectRejected(blob: Blob, code: ArchiveErrorCode): Promise<ArchiveError> {
  const error = await importArchive(blob).then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ArchiveError);
  expect((error as ArchiveError).code).toBe(code);
  return error as ArchiveError;
}

/** A valid one-photo archive, unpacked so that single entries can be tampered with. */
async function validArchiveFiles(): Promise<Record<string, Uint8Array>> {
  const session = await startSession();
  await addPhoto({
    sessionId: session.id,
    areaId: 'playground',
    bytes: randomBytes(5000, 42),
    declaredMime: 'image/jpeg',
    mode: 'live',
    sample: DEVICE_SAMPLE,
    capturedAt: '2026-12-17T13:00:00.000Z',
  });
  const plan = await planExport({ sessionId: session.id, mode: 'original', maxPartBytes: 0 });
  const files = unzipSync(await bytesOf((await buildPart(plan, 1)).blob));
  await resetDb();
  return files;
}

const ROOT = 'School_Scan_Day_001/';

function editJson<T>(files: Record<string, Uint8Array>, name: string, edit: (doc: T) => void): void {
  const doc: T = JSON.parse(new TextDecoder().decode(files[ROOT + name]));
  edit(doc);
  files[ROOT + name] = strToU8(JSON.stringify(doc));
}

describe('archives that must be refused', () => {
  beforeEach(resetDb);

  it('rejects a foreign ZIP with a clear message and leaves the device untouched', async () => {
    // Shaped like an export of some other tool: a few loose files, no manifest.
    const foreign = blobOf({
      'report.csv': strToU8('date,hours\n2026-12-14,3.5\n'),
      'attachments/photo.jpg': randomBytes(2000, 9),
    });
    const before = await getTotals();
    const error = await expectRejected(foreign, 'not_scan_archive');
    expect(error.message).toContain('not a School Twin scan archive');
    expect(error.message).toContain('Nothing was imported');
    expect(await getTotals()).toEqual(before);
  });

  it('rejects a ZIP whose root folder has no manifest', async () => {
    await expectRejected(blobOf({ 'Some_Folder/readme.txt': strToU8('hello') }), 'not_scan_archive');
  });

  it('rejects a manifest of another format', async () => {
    const other = blobOf({ 'Export/manifest.json': strToU8(JSON.stringify({ format: 'other-export', version: 3 })) });
    await expectRejected(other, 'not_scan_archive');
  });

  it('rejects a file that is not a ZIP at all', async () => {
    await expectRejected(new Blob([randomBytes(4000, 5) as BlobPart]), 'not_zip');
    await expectRejected(new Blob(['short']), 'not_zip');
  });

  it('rejects an unsupported major version', async () => {
    const files = await validArchiveFiles();
    editJson<Manifest>(files, 'manifest.json', (m) => {
      m.formatVersion = '2.0.0';
    });
    await expectRejected(blobOf(files), 'unsupported_version');
  });

  it('rejects an archive with an unsafe entry path', async () => {
    const files = await validArchiveFiles();
    files[`${ROOT}../outside.txt`] = strToU8('x');
    await expectRejected(blobOf(files), 'unsafe_path');
  });

  it('rejects a photo whose bytes do not match the manifest checksum', async () => {
    const files = await validArchiveFiles();
    const photoName = Object.keys(files).find((n) => n.endsWith('.jpg'))!;
    const tampered = files[photoName]!.slice();
    tampered[100] = tampered[100]! ^ 0xff;
    files[photoName] = tampered;
    const error = await expectRejected(blobOf(files), 'hash_mismatch');
    expect(error.message).toContain('SHA-256');
    expect((await getTotals()).photos).toBe(0);
    expect((await getTotals()).sessions).toBe(0);
  });

  it('rejects a missing photo, a wrong size and a wrong record count', async () => {
    const missing = await validArchiveFiles();
    delete missing[Object.keys(missing).find((n) => n.endsWith('.jpg'))!];
    await expectRejected(blobOf(missing), 'photo_missing');

    const truncated = await validArchiveFiles();
    const name = Object.keys(truncated).find((n) => n.endsWith('.jpg'))!;
    truncated[name] = truncated[name]!.slice(0, 100);
    await expectRejected(blobOf(truncated), 'size_mismatch');

    const miscounted = await validArchiveFiles();
    editJson<Manifest>(miscounted, 'manifest.json', (m) => {
      m.counts.photos = 2;
    });
    await expectRejected(blobOf(miscounted), 'count_mismatch');
  });

  it('rejects a missing metadata file and a photo in an unknown area', async () => {
    const incomplete = await validArchiveFiles();
    delete incomplete[`${ROOT}metadata/measurements.json`];
    await expectRejected(blobOf(incomplete), 'missing_file');

    const orphan = await validArchiveFiles();
    editJson<PhotoMeta[]>(orphan, 'metadata/photos.json', (photos) => {
      photos[0]!.areaId = 'no-such-area';
    });
    await expectRejected(blobOf(orphan), 'unknown_area');
  });

  it('rejects record ids that are not short safe identifiers, with a clear message', async () => {
    const badPhoto = await validArchiveFiles();
    editJson<PhotoMeta[]>(badPhoto, 'metadata/photos.json', (photos) => {
      photos[0]!.id = '../../x';
    });
    const photoError = await expectRejected(blobOf(badPhoto), 'invalid_record');
    expect(photoError.message).toContain('not a valid id');

    const badSession = await validArchiveFiles();
    editJson<Manifest>(badSession, 'manifest.json', (m) => {
      m.session.id = 'has space';
    });
    await expectRejected(blobOf(badSession), 'invalid_record');

    const badIndexId = await validArchiveFiles();
    editJson<Manifest>(badIndexId, 'manifest.json', (m) => {
      m.photoIndex[0]!.id = '../escape_1';
    });
    await expectRejected(blobOf(badIndexId), 'invalid_record');
  });

  it('rejects a photo whose sessionId or bytes do not match the manifest files', async () => {
    const wrongSession = await validArchiveFiles();
    editJson<PhotoMeta[]>(wrongSession, 'metadata/photos.json', (photos) => {
      photos[0]!.sessionId = 'another-session';
    });
    const sessionError = await expectRejected(blobOf(wrongSession), 'invalid_record');
    expect(sessionError.message).toContain('belongs to session');

    const wrongBytes = await validArchiveFiles();
    editJson<PhotoMeta[]>(wrongBytes, 'metadata/photos.json', (photos) => {
      photos[0]!.bytes += 1;
    });
    const bytesError = await expectRejected(blobOf(wrongBytes), 'invalid_record');
    expect(bytesError.message).toContain('photoIndex');

    const wrongHash = await validArchiveFiles();
    editJson<PhotoMeta[]>(wrongHash, 'metadata/photos.json', (photos) => {
      photos[0]!.sha256 = '0'.repeat(64);
    });
    await expectRejected(blobOf(wrongHash), 'invalid_record');
  });

  it('validates optional heading.axis and tilt.screenAngle when present', async () => {
    const badAxis = await validArchiveFiles();
    editJson<PhotoMeta[]>(badAxis, 'metadata/photos.json', (photos) => {
      photos[0]!.heading = {
        degrees: 10,
        accuracyDeg: null,
        reference: 'magnetic',
        source: 'device',
        axis: 'sideways' as never,
      };
    });
    await expectRejected(blobOf(badAxis), 'invalid_record');

    const badAngle = await validArchiveFiles();
    editJson<PhotoMeta[]>(badAngle, 'metadata/photos.json', (photos) => {
      photos[0]!.tilt = {
        alpha: 1,
        beta: 2,
        gamma: 3,
        source: 'device',
        screenAngle: 'north' as never,
      };
    });
    await expectRejected(blobOf(badAngle), 'invalid_record');
  });

  it('refuses to merge a different session that uses a taken name', async () => {
    const files = await validArchiveFiles();
    await startSession('School_Scan_Day_001');
    await expectRejected(blobOf(files), 'session_conflict');
    expect((await getTotals()).photos).toBe(0);
  });

  it('accepts the untampered archive (control)', async () => {
    const files = await validArchiveFiles();
    const blob = blobOf(files);
    await expect(validateScanArchive(blob)).resolves.toMatchObject({ root: 'School_Scan_Day_001' });
    expect((await importScanArchive(blob)).added.photos).toBe(1);
  });
});
