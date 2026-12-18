import { beforeEach, describe, expect, it } from 'vitest';
import { addPhoto, getPhotoBlob, listPhotos, startSession } from '../src/lib/db';
import {
  buildPart,
  LARGE_PART_IMAGE_BYTES,
  partFileName,
  partImageDataExceeds,
  planExport,
} from '../src/lib/exportZip';
import { importScanArchive, validateScanArchive } from '../src/lib/importZip';
import { bytesOf, DEVICE_SAMPLE, randomBytes, resetDb } from './helpers';

const PHOTO_BYTES = 300_000;
const PHOTO_COUNT = 7;
const MAX_PART = 1_000_000;

async function buildParts(): Promise<{ parts: Blob[]; names: string[]; originals: Map<string, Uint8Array> }> {
  const session = await startSession();
  const originals = new Map<string, Uint8Array>();
  for (let i = 0; i < PHOTO_COUNT; i++) {
    const bytes = randomBytes(PHOTO_BYTES + i, 100 + i);
    const photo = await addPhoto({
      sessionId: session.id,
      areaId: i % 2 === 0 ? 'playground' : 'hallways',
      bytes,
      declaredMime: 'image/jpeg',
      mode: 'live',
      sample: DEVICE_SAMPLE,
      capturedAt: new Date(Date.UTC(2026, 11, 17, 13, i)).toISOString(),
    });
    originals.set(photo.id, bytes);
  }
  const plan = await planExport({ sessionId: session.id, mode: 'original', maxPartBytes: MAX_PART });
  const parts: Blob[] = [];
  const names: string[] = [];
  for (const info of plan.parts) {
    const built = await buildPart(plan, info.index);
    parts.push(built.blob);
    names.push(built.fileName);
    // The plan's size is an upper bound the UI shows before building.
    expect(built.blob.size).toBeLessThanOrEqual(info.estimatedBytes);
  }
  return { parts, names, originals };
}

describe('split export', () => {
  beforeEach(resetDb);

  it('warns when one part could carry more than the safe image data', () => {
    expect(partImageDataExceeds(LARGE_PART_IMAGE_BYTES, 0)).toBe(false);
    expect(partImageDataExceeds(LARGE_PART_IMAGE_BYTES + 1, 0)).toBe(true);
    expect(partImageDataExceeds(LARGE_PART_IMAGE_BYTES * 3, 100 * 1024 * 1024)).toBe(false);
    expect(partImageDataExceeds(LARGE_PART_IMAGE_BYTES * 3, 500 * 1024 * 1024)).toBe(true);
    expect(partImageDataExceeds(LARGE_PART_IMAGE_BYTES * 3, 0)).toBe(true);
  });

  it('names parts as in the contract', () => {
    expect(partFileName('School_Scan_Day_001', 1, 1)).toBe('School_Scan_Day_001.zip');
    expect(partFileName('School_Scan_Day_001', 1, 3)).toBe('School_Scan_Day_001_part01of03.zip');
    expect(partFileName('School_Scan_Day_001', 12, 12)).toBe('School_Scan_Day_001_part12of12.zip');
  });

  it('produces parts that each validate and together carry every photo exactly once', async () => {
    const { parts, names, originals } = await buildParts();
    // Three 300 kB photos fit under 1 MB, so seven photos need three parts.
    expect(parts).toHaveLength(3);
    expect(names).toEqual([
      'School_Scan_Day_001_part01of03.zip',
      'School_Scan_Day_001_part02of03.zip',
      'School_Scan_Day_001_part03of03.zip',
    ]);

    const carriedIds: string[] = [];
    for (const [i, blob] of parts.entries()) {
      expect(blob.size).toBeLessThanOrEqual(MAX_PART);
      const archive = await validateScanArchive(blob);
      expect(archive.manifest.part).toEqual({ index: i + 1, total: 3 });
      // Metadata describes the whole session in every part.
      expect(archive.manifest.counts.photos).toBe(PHOTO_COUNT);
      expect(archive.photos).toHaveLength(PHOTO_COUNT);
      expect(archive.manifest.photoIndex).toHaveLength(PHOTO_COUNT);
      // A part holds exactly the image files its photoIndex assigns to it.
      const imageEntries = archive.zip.entries.filter((e) => e.name.endsWith('.jpg'));
      expect(imageEntries).toHaveLength(archive.carried.length);
      carriedIds.push(...archive.carried.map((c) => c.index.id));
    }
    expect(carriedIds).toHaveLength(PHOTO_COUNT);
    expect(new Set(carriedIds)).toEqual(new Set(originals.keys()));
  });

  it('rebuilds the session when the parts are imported one at a time', async () => {
    const { parts, originals } = await buildParts();
    await resetDb();

    const first = await importScanArchive(parts[0]!);
    expect(first.added.photos).toBe(3);
    expect(first.photosInOtherParts).toBe(4);
    expect(await listPhotos()).toHaveLength(3);

    // Order does not matter, and a repeated part adds nothing.
    const third = await importScanArchive(parts[2]!);
    expect(third.sessionAdded).toBe(false);
    const repeat = await importScanArchive(parts[2]!);
    expect(repeat.added.photos).toBe(0);
    const second = await importScanArchive(parts[1]!);
    expect(second.photosInOtherParts).toBe(0);

    const photos = await listPhotos();
    expect(photos).toHaveLength(PHOTO_COUNT);
    for (const [id, original] of originals) {
      const stored = await bytesOf((await getPhotoBlob(id))!);
      expect(Buffer.from(stored).equals(Buffer.from(original))).toBe(true);
    }
  });

  it('gives an oversized photo a part of its own and reports it', async () => {
    const session = await startSession();
    for (const [i, size] of [50_000, 400_000, 50_000].entries()) {
      await addPhoto({
        sessionId: session.id,
        areaId: 'turnhalle',
        bytes: randomBytes(size, 7 + i),
        declaredMime: 'image/jpeg',
        mode: 'native',
        sample: DEVICE_SAMPLE,
        capturedAt: new Date(Date.UTC(2026, 11, 17, 14, i)).toISOString(),
      });
    }
    const plan = await planExport({ sessionId: session.id, mode: 'original', maxPartBytes: 200_000 });
    expect(plan.parts.map((p) => p.imageCount)).toEqual([1, 1, 1]);
    expect(plan.warnings).toEqual([{ code: 'part_exceeds_limit', subject: 'School_Scan_Day_001_part02of03.zip' }]);
    for (const info of plan.parts) await validateScanArchive((await buildPart(plan, info.index)).blob);
  });
});
