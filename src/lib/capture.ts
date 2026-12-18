/**
 * Browser side of photo capture: rear camera stream, grabbing a still, and storing a
 * captured or picked file with its sensor reading.
 */
import { deferred } from './async';
import { addPhoto } from './db';
import { blobBytes } from './hash';
import { decodeImageSize, makeThumbnail, readImageSize } from './image';
import type { CaptureMode, SensorSample, StoredPhoto } from './types';

export interface StorePhotoInput {
  sessionId: string;
  areaId: string;
  file: Blob;
  mode: CaptureMode;
  sample: SensorSample;
  capturedAt: Date;
}

/** Stores the file bytes unchanged, plus a small thumbnail for lists. */
export async function storeCapturedPhoto(input: StorePhotoInput): Promise<StoredPhoto> {
  const bytes = await blobBytes(input.file);
  const thumb = await makeThumbnail(input.file);
  const decodedSize = readImageSize(bytes) === null ? await decodeImageSize(input.file) : null;
  return addPhoto({
    sessionId: input.sessionId,
    areaId: input.areaId,
    bytes,
    declaredMime: input.file.type,
    mode: input.mode,
    sample: input.sample,
    capturedAt: input.capturedAt.toISOString(),
    thumb,
    decodedSize,
  });
}

/**
 * Opens the rear camera and then asks the track for the largest frame it offers.
 * What comes back is whatever the device grants; `videoWidth`/`videoHeight` tell.
 */
export async function openRearCamera(): Promise<MediaStream> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 4096 }, height: { ideal: 3072 } },
  });
  const track = stream.getVideoTracks()[0];
  if (track && typeof track.getCapabilities === 'function') {
    try {
      const caps = track.getCapabilities();
      if (caps.width?.max && caps.height?.max) {
        await track.applyConstraints({ width: { ideal: caps.width.max }, height: { ideal: caps.height.max } });
      }
    } catch {
      // The first constraints already apply; a refused upgrade changes nothing.
    }
  }
  return stream;
}

export function stopStream(stream: MediaStream | null): void {
  for (const track of stream?.getTracks() ?? []) track.stop();
}

interface ImageCaptureLike {
  takePhoto(): Promise<Blob>;
}
type ImageCaptureCtor = new (track: MediaStreamTrack) => ImageCaptureLike;

/** How long a single `takePhoto()` call may take before the video frame is used instead. */
export const TAKE_PHOTO_TIMEOUT_MS = 3_000;

/** The in-flight native `takePhoto()` call, so overlapping shutter presses never start a second one. */
let activeTakePhoto: Promise<Blob | null> | null = null;

/**
 * One still from the running camera. `ImageCapture.takePhoto()` (Chromium and Safari 18.4+)
 * gives a full sensor photo when it answers in time; older Safari and a hung call fall back
 * to encoding the current video frame as JPEG. Only one `takePhoto()` runs at a time.
 */
export async function grabPhoto(stream: MediaStream, video: HTMLVideoElement): Promise<Blob> {
  const track = stream.getVideoTracks()[0];
  // Not part of lib.dom; available in Chromium and Safari 18.4+.
  const ImageCapture: ImageCaptureCtor | undefined = Reflect.get(globalThis, 'ImageCapture');
  if (track && ImageCapture) {
    const current = activeTakePhoto;
    if (current === null) {
      const started: Promise<Blob | null> = (async () => {
        try {
          return await new ImageCapture(track).takePhoto();
        } catch {
          return null;
        }
      })();
      activeTakePhoto = started;
      void started.finally(() => {
        if (activeTakePhoto === started) activeTakePhoto = null;
      });
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), TAKE_PHOTO_TIMEOUT_MS);
      });
      const photo = await Promise.race([started, timeout]);
      clearTimeout(timer);
      if (photo !== null && photo.size > 0) return photo;
    }
    // Another takePhoto() is still running: use the current video frame instead.
  }
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height) throw new Error('The camera has not delivered a frame yet.');
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No 2D canvas available.');
  ctx.drawImage(video, 0, 0, width, height);
  const encoded = deferred<Blob | null>();
  canvas.toBlob((b) => encoded.resolve(b), 'image/jpeg', 0.95);
  const blob = await encoded.promise;
  canvas.width = 0;
  canvas.height = 0;
  if (!blob) throw new Error('The camera frame could not be encoded.');
  return blob;
}
