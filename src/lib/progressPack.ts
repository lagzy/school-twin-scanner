/**
 * Progress pack import (docs/SCAN_FORMAT.md §4): pipeline -> app.
 * Takes area status, pipeline notes, model references, models/previews and correction
 * results. Photos, measurements and the user's own notes are never written here.
 */
import { emitChange, getDb, modelKey } from './db';
import { bytesToBlob, fromUtf8 } from './hash';
import { GENERIC_INTERIOR_IDS, getPlan } from './plan';
import type { Area, ModelSlot, StoredRecommendations } from './types';
import { ArchiveError, parseProgressPack } from './validation';
import { openZip, readEntry, type ZipFile } from './zipReader';

export interface ProgressImportResult {
  kind: 'progress';
  generatedAt: string;
  areasUpdated: number;
  areasCreated: number;
  correctionsUpdated: number;
  /** Corrections named by the pack that do not exist on this device. */
  correctionsUnknown: number;
  modelsStored: number;
  previewsStored: number;
  /** Paths the pack refers to without carrying the file. */
  missingFiles: string[];
  recommendations: number;
}

const MIME_BY_SLOT: Record<ModelSlot, string> = {
  stage1: 'model/gltf-binary',
  stage2: 'model/gltf-binary',
  preview: 'image/png',
};

export async function importProgressZip(zip: ZipFile, now: Date = new Date()): Promise<ProgressImportResult> {
  const entry = zip.byName.get('progress.json');
  if (!entry) {
    throw new ArchiveError('not_progress_pack', 'Not a progress pack: progress.json is missing from the root of the ZIP.');
  }
  let raw: unknown;
  try {
    raw = JSON.parse(fromUtf8(await readEntry(zip, entry)));
  } catch (e) {
    if (e instanceof ArchiveError) throw e;
    throw new ArchiveError('invalid_json', '"progress.json" is not valid JSON.', 'progress.json');
  }
  const pack = parseProgressPack(raw);
  const db = await getDb();
  const result: ProgressImportResult = {
    kind: 'progress',
    generatedAt: pack.generatedAt,
    areasUpdated: 0,
    areasCreated: 0,
    correctionsUpdated: 0,
    correctionsUnknown: 0,
    modelsStored: 0,
    previewsStored: 0,
    missingFiles: [],
    recommendations: pack.nextRecommended.length,
  };

  const skippedAreas = new Set<string>();
  // The pipeline still knows the generic interior areas that the rooms of a plan replaced here.
  const replaced = new Set((await getPlan()) ? GENERIC_INTERIOR_IDS : []);
  {
    const tx = db.transaction(['areas', 'areaProgress', 'corrections', 'kv'], 'readwrite');
    const areas = tx.objectStore('areas');
    const progressStore = tx.objectStore('areaProgress');
    for (const pa of pack.areas) {
      const previous = await progressStore.get(pa.id);
      const packTime = Date.parse(pack.generatedAt);
      const storedTime = previous ? Date.parse(previous.generatedAt) : Number.NaN;
      const older =
        previous !== undefined &&
        (Number.isFinite(packTime) && Number.isFinite(storedTime)
          ? packTime < storedTime
          : pack.generatedAt < previous.generatedAt);
      if (older) {
        skippedAreas.add(pa.id);
        continue;
      }
      const existing = await areas.get(pa.id);
      if (!existing && replaced.has(pa.id) && !pa.photoCount) {
        skippedAreas.add(pa.id);
        continue;
      }
      if (existing) {
        await areas.put({ ...existing, status: pa.status });
        result.areasUpdated++;
      } else {
        const created: Area = {
          id: pa.id,
          name: pa.name,
          domain: pa.domain,
          kind: pa.kind,
          parentId: pa.parentId,
          status: pa.status,
          custom: true,
          notes: '',
          map: null,
        };
        await areas.add(created);
        result.areasCreated++;
      }
      await progressStore.put({
        areaId: pa.id,
        photoCount: pa.photoCount,
        stage1: pa.stage1,
        stage2: pa.stage2,
        pipelineNotes: pa.notes,
        generatedAt: pack.generatedAt,
      });
    }
    const corrections = tx.objectStore('corrections');
    for (const pc of pack.corrections) {
      const existing = await corrections.get(pc.id);
      if (!existing) {
        result.correctionsUnknown++;
        continue;
      }
      await corrections.put({
        ...existing,
        status: pc.status,
        resolution: pc.resolution,
        updatedAt: pc.updatedAt ?? existing.updatedAt,
      });
      result.correctionsUpdated++;
    }
    const recommendations: StoredRecommendations = {
      generatedAt: pack.generatedAt,
      items: pack.nextRecommended,
    };
    await tx.objectStore('kv').put(recommendations, 'nextRecommended');
    await tx.done;
  }

  for (const pa of pack.areas) {
    if (skippedAreas.has(pa.id)) continue;
    // A preview may sit at its conventional path even when progress.json leaves it out.
    const conventionalPreview = `previews/${pa.id}.png`;
    const files: Array<[ModelSlot, string | null, string | null]> = [
      ['stage1', pa.stage1.model, pa.stage1.updatedAt],
      ['stage2', pa.stage2.model, pa.stage2.updatedAt],
      [
        'preview',
        pa.stage2.preview ?? (zip.byName.has(conventionalPreview) ? conventionalPreview : null),
        pa.stage2.updatedAt,
      ],
    ];
    for (const [slot, path, updatedAt] of files) {
      // `null` means the pack was built without this file; whatever is stored stays.
      if (path === null) continue;
      const file = zip.byName.get(path);
      if (!file) {
        result.missingFiles.push(path);
        continue;
      }
      const bytes = await readEntry(zip, file);
      await db.put('models', {
        key: modelKey(pa.id, slot),
        areaId: pa.id,
        slot,
        blob: bytesToBlob(bytes, MIME_BY_SLOT[slot]),
        bytes: bytes.byteLength,
        updatedAt,
        importedAt: now.toISOString(),
      });
      if (slot === 'preview') result.previewsStored++;
      else result.modelsStored++;
    }
  }
  emitChange();
  return result;
}

export async function importProgressPack(file: Blob, now: Date = new Date()): Promise<ProgressImportResult> {
  return importProgressZip(await openZip(file), now);
}
