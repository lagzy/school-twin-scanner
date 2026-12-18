/**
 * Record shapes of the scan archive and progress pack formats (docs/SCAN_FORMAT.md, v1.1.0),
 * plus the few records that exist only inside the app (settings, map layers, models).
 */

export const SCAN_FORMAT = 'school-twin-scan';
export const PROGRESS_FORMAT = 'school-twin-progress';
export const FORMAT_VERSION = '1.2.0';
export const FORMAT_MAJOR = 1;
export const APP_NAME = 'school-twin-scanner';
export const APP_VERSION = '0.6.0';

export const RESIZE_LONG_EDGE_PX = 2560;
export const RESIZE_JPEG_QUALITY = 0.85;

export const AREA_STATUSES = [
  'not_started',
  'needs_scanning',
  'scanning',
  'ready_for_reconstruction',
  'stage1_draft_ready',
  'stage2_in_progress',
  'stage2_complete',
  'needs_corrections',
  'complete',
] as const;
export type AreaStatus = (typeof AREA_STATUSES)[number];

/** Statuses the app itself may set; everything later is owned by the pipeline. */
export const APP_STATUSES: readonly AreaStatus[] = [
  'not_started',
  'needs_scanning',
  'scanning',
  'ready_for_reconstruction',
];

export const AREA_DOMAINS = ['exterior', 'interior'] as const;
export type AreaDomain = (typeof AREA_DOMAINS)[number];

export const AREA_KINDS = [
  'site',
  'building',
  'outdoor',
  'roof',
  'floor',
  'room',
  'hallway',
  'staircase',
  'custom',
] as const;
export type AreaKind = (typeof AREA_KINDS)[number];

export interface MapRect {
  layer: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Rotation in degrees, clockwise, around the rectangle's centre. Absent = 0. */
  rot?: number;
  /**
   * Exact outline(s) of the area in grid units (unrotated, absolute coordinates): one or
   * more rings of at least 3 points each. When present, x/y/w/h is the bounding box of the
   * rings and the rectangle itself is only used for the handles and the label.
   */
  points?: [number, number][][];
  /** Where the label sits, in grid units (unrotated). Absent = centre of the bounding box. */
  labelAt?: [number, number];
}

export interface Area {
  id: string;
  name: string;
  domain: AreaDomain;
  kind: AreaKind;
  parentId: string | null;
  status: AreaStatus;
  custom: boolean;
  notes: string;
  map: MapRect | null;
}

export interface SessionDevice {
  userAgent: string;
  platform: string;
}

export interface Session {
  id: string;
  name: string;
  dayNumber: number;
  startedAt: string;
  endedAt: string | null;
  notes: string;
  device: SessionDevice;
}

export const CAPTURE_MODES = ['live', 'native', 'library'] as const;
export type CaptureMode = (typeof CAPTURE_MODES)[number];
export const SENSOR_TIMINGS = ['at_shutter', 'before_capture', 'none'] as const;
export type SensorTiming = (typeof SENSOR_TIMINGS)[number];

export const SENSOR_TIMING_BY_MODE: Record<CaptureMode, SensorTiming> = {
  live: 'at_shutter',
  native: 'before_capture',
  library: 'none',
};

export type ValueSource = 'device' | 'manual';

export interface Gps {
  lat: number;
  lon: number;
  altitudeM: number | null;
  accuracyM: number | null;
  altitudeAccuracyM: number | null;
  source: ValueSource;
}

export const HEADING_REFERENCES = ['magnetic', 'true', 'unknown'] as const;
export type HeadingReference = (typeof HEADING_REFERENCES)[number];
export const HEADING_AXES = ['camera', 'device_top'] as const;
export type HeadingAxis = (typeof HEADING_AXES)[number];

export interface Heading {
  degrees: number;
  accuracyDeg: number | null;
  reference: HeadingReference;
  source: ValueSource;
  /** Which direction the angle refers to. Optional in 1.0 archives. */
  axis?: HeadingAxis;
}

export interface Tilt {
  alpha: number | null;
  beta: number | null;
  gamma: number | null;
  source: ValueSource;
  /** Screen orientation angle at capture (0, 90, 180, 270). Optional in 1.0 archives. */
  screenAngle?: number | null;
}

export const SENSOR_STATUSES = [
  'ok',
  'denied',
  'unavailable',
  'timeout',
  'not_requested',
  'manual',
] as const;
export type SensorStatus = (typeof SENSOR_STATUSES)[number];

export interface SensorStatusPair {
  gps: SensorStatus;
  orientation: SensorStatus;
}

/** One sensor reading as it is attached to a photo. */
export interface SensorSample {
  gps: Gps | null;
  heading: Heading | null;
  tilt: Tilt | null;
  sensorStatus: SensorStatusPair;
}

/** `metadata/photos.json` record. */
export interface PhotoMeta extends SensorSample {
  id: string;
  sessionId: string;
  areaId: string;
  path: string;
  mime: string;
  bytes: number;
  sha256: string;
  width: number | null;
  height: number | null;
  capturedAt: string;
  capture: { mode: CaptureMode; sensorTiming: SensorTiming };
  notes: string;
  tags: string[];
}

/**
 * Photo record as kept in IndexedDB; `path` is derived from the area at export time.
 * `sourceImageExport` marks bytes imported from a resized archive so a later export
 * never declares them as original.
 */
export type StoredPhoto = Omit<PhotoMeta, 'path'> & { sourceImageExport?: ImageExportMode };

export const QUANTITIES = [
  'height',
  'width',
  'length',
  'depth',
  'diameter',
  'distance',
  'other',
] as const;
export type Quantity = (typeof QUANTITIES)[number];
export const UNITS = ['mm', 'cm', 'm'] as const;
export type Unit = (typeof UNITS)[number];
export const MEASUREMENT_ORIGINS = ['user_measured', 'plan', 'photogrammetry', 'ai_estimate'] as const;
export type MeasurementOrigin = (typeof MEASUREMENT_ORIGINS)[number];

export interface Measurement {
  id: string;
  sessionId: string | null;
  areaId: string;
  objectLabel: string;
  quantity: Quantity;
  value: number;
  unit: Unit;
  notes: string;
  photoId: string | null;
  createdAt: string;
  origin: MeasurementOrigin;
}

export const CORRECTION_STATUSES = ['pending', 'processing', 'completed'] as const;
export type CorrectionStatus = (typeof CORRECTION_STATUSES)[number];

export interface Correction {
  id: string;
  areaId: string;
  objectLabel: string;
  text: string;
  status: CorrectionStatus;
  measurementIds: string[];
  photoPaths: string[];
  createdAt: string;
  updatedAt: string;
  resolution: string;
}

/** Reference photo attached to a correction (local store). `key` is `<correctionId>_<n>`. */
export interface CorrectionPhoto {
  key: string;
  correctionId: string;
  n: number;
  mime: string;
  bytes: number;
  sha256: string;
  blob: Blob;
  /** Local-only: bytes came from a resized archive. */
  sourceImageExport?: ImageExportMode;
}

export type ImageExportMode = 'original' | 'resized';

export interface PhotoIndexEntry {
  id: string;
  path: string;
  bytes: number;
  sha256: string;
  part: number;
}

export interface Manifest {
  format: typeof SCAN_FORMAT;
  formatVersion: string;
  app: { name: string; version: string };
  exportedAt: string;
  session: Session;
  part: { index: number; total: number };
  imageExport: {
    mode: ImageExportMode;
    maxLongEdgePx: number | null;
    jpegQuality: number | null;
  };
  counts: { areas: number; photos: number; measurements: number; corrections: number };
  files: { areas: string; photos: string; measurements: string; corrections: string };
  photoIndex: PhotoIndexEntry[];
}

export const MANIFEST_FILES = {
  areas: 'metadata/areas.json',
  photos: 'metadata/photos.json',
  measurements: 'metadata/measurements.json',
  corrections: 'corrections/corrections.json',
} as const;

/* ---------- Progress pack (pipeline -> app) ---------- */

export interface ProgressArea {
  id: string;
  name: string;
  domain: AreaDomain;
  kind: AreaKind;
  parentId: string | null;
  status: AreaStatus;
  photoCount: number | null;
  stage1: { model: string | null; updatedAt: string | null };
  stage2: { model: string | null; preview: string | null; updatedAt: string | null };
  notes: string;
}

export interface ProgressCorrection {
  id: string;
  status: CorrectionStatus;
  resolution: string;
  updatedAt: string | null;
}

export interface NextRecommendation {
  areaId: string;
  reason: string;
}

export interface ProgressPack {
  format: typeof PROGRESS_FORMAT;
  formatVersion: string;
  generatedAt: string;
  areas: ProgressArea[];
  corrections: ProgressCorrection[];
  nextRecommended: NextRecommendation[];
}

/* ---------- Local-only records ---------- */

/** What the last progress pack said about an area. Kept apart from the user's own notes. */
export interface AreaProgress {
  areaId: string;
  photoCount: number | null;
  stage1: { model: string | null; updatedAt: string | null };
  stage2: { model: string | null; preview: string | null; updatedAt: string | null };
  pipelineNotes: string;
  generatedAt: string;
}

export type ModelSlot = 'stage1' | 'stage2' | 'preview';

export interface StoredModel {
  /** `<areaId>:<slot>` */
  key: string;
  areaId: string;
  slot: ModelSlot;
  blob: Blob;
  bytes: number;
  updatedAt: string | null;
  importedAt: string;
}

export interface MapLayer {
  id: string;
  name: string;
  order: number;
  custom: boolean;
  /** Optional backdrop picked from the device. Never exported. */
  background: Blob | null;
}

export type ThemeSetting = 'system' | 'dark' | 'light';
export type LangSetting = 'auto' | 'en' | 'de';
export const PART_SIZES_MB = [0, 10, 25, 50, 100, 500] as const;
export type PartSizeMb = (typeof PART_SIZES_MB)[number];

export interface Settings {
  theme: ThemeSetting;
  lang: LangSetting;
  partSizeMb: PartSizeMb;
  imageExport: ImageExportMode;
  sensorsEnabled: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  lang: 'auto',
  partSizeMb: 100,
  imageExport: 'original',
  sensorsEnabled: false,
};

export interface StoredRecommendations {
  generatedAt: string;
  items: NextRecommendation[];
}

/** Ids of the three structural nodes of the seeded tree. They group areas and hold no photos. */
export const ROOT_AREA_IDS: readonly string[] = ['school', 'exterior', 'interior'];
