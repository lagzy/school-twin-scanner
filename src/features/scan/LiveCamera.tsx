import { useEffect, useRef, useState } from 'react';
import { SensorPanel } from '../../components/SensorPanel';
import { useApp } from '../../components/app';
import { Icon } from '../../components/icons';
import { Notice, useErrorText } from '../../components/ui';
import { grabPhoto, openRearCamera, stopStream, storeCapturedPhoto } from '../../lib/capture';
import { sensors } from '../../lib/sensors';

/**
 * Full-screen in-app camera. Each shutter press reads the sensors in the same instant
 * the frame is grabbed; saving runs in the background so the next photo is not held up.
 */
export function LiveCamera({
  sessionId,
  areaId,
  areaLabel,
  onClose,
  onSaveError,
}: {
  sessionId: string;
  areaId: string;
  areaLabel: string;
  onClose: () => void;
  onSaveError?: (message: string) => void;
}) {
  const { t } = useApp();
  const errorText = useErrorText();
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const mountedRef = useRef(true);
  const openingRef = useRef(false);
  const reopenRef = useRef<() => void>(() => undefined);
  const [ready, setReady] = useState(false);
  const [resolution, setResolution] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [taken, setTaken] = useState(0);
  const [saving, setSaving] = useState(0);
  const [flash, setFlash] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    const handleInterrupt = (): void => {
      if (!mountedRef.current) return;
      setReady(false);
      reopenRef.current();
    };
    let detachTrack: (() => void) | null = null;

    const openStream = async (): Promise<void> => {
      if (openingRef.current) return;
      openingRef.current = true;
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error(t('cam.unsupported'));
        const stream = await openRearCamera();
        if (!mountedRef.current) {
          stopStream(stream);
          return;
        }
        const video = videoRef.current;
        if (!video) {
          stopStream(stream);
          return;
        }
        const previous = streamRef.current;
        detachTrack?.();
        detachTrack = null;
        if (previous && previous !== stream) stopStream(previous);
        streamRef.current = stream;
        video.srcObject = stream;
        await video.play();
        if (!mountedRef.current || streamRef.current !== stream) {
          stopStream(stream);
          return;
        }
        const track = stream.getVideoTracks()[0];
        if (track) {
          track.addEventListener('ended', handleInterrupt);
          track.addEventListener('mute', handleInterrupt);
          detachTrack = () => {
            track.removeEventListener('ended', handleInterrupt);
            track.removeEventListener('mute', handleInterrupt);
          };
        }
        setResolution(`${video.videoWidth} × ${video.videoHeight}`);
        setReady(true);
        setError(null);
      } catch (e) {
        if (mountedRef.current) {
          setReady(false);
          setError(errorText(e));
        }
      } finally {
        openingRef.current = false;
      }
    };

    reopenRef.current = () => {
      setReady(false);
      void openStream();
    };
    const onVisibility = (): void => {
      // Returning from the lock screen or an app switch: iOS may have frozen the old track.
      if (document.visibilityState === 'visible') reopenRef.current();
    };
    document.addEventListener('visibilitychange', onVisibility);
    void openStream();

    return () => {
      mountedRef.current = false;
      document.removeEventListener('visibilitychange', onVisibility);
      detachTrack?.();
      stopStream(streamRef.current);
      streamRef.current = null;
      if (videoRef.current) videoRef.current.srcObject = null;
      reopenRef.current = () => undefined;
    };
    // Opened once per mount; interrupted tracks are reopened by the handlers above.
  }, []);

  const shoot = async (): Promise<void> => {
    const stream = streamRef.current;
    const video = videoRef.current;
    const track = stream?.getVideoTracks()[0];
    if (!stream || !video || !track) return;
    // Refuse a frame from a stopped, muted or not-yet-delivering camera.
    if (
      track.readyState !== 'live' ||
      track.muted ||
      video.paused ||
      video.readyState < 2 ||
      video.videoWidth === 0 ||
      video.videoHeight === 0
    ) {
      setReady(false);
      setError(t('cam.notReady'));
      reopenRef.current();
      return;
    }
    // Shutter moment: timestamp, sensors and frame are all taken here.
    const capturedAt = new Date();
    const sample = sensors().sample();
    setFlash(true);
    setTimeout(() => setFlash(false), 120);
    setSaving((n) => n + 1);
    try {
      const file = await grabPhoto(stream, video);
      if (track.readyState !== 'live' || track.muted || video.readyState < 2) {
        throw new Error(t('cam.notReady'));
      }
      await storeCapturedPhoto({ sessionId, areaId, file, mode: 'live', sample: await sample, capturedAt });
      if (mountedRef.current) setTaken((n) => n + 1);
    } catch (e) {
      const message = errorText(e);
      if (mountedRef.current) setError(message);
      // The camera may be closed while a shot is still being saved; the session screen shows the error.
      onSaveError?.(message);
    } finally {
      if (mountedRef.current) setSaving((n) => Math.max(0, n - 1));
    }
  };

  return (
    <div className="camera" data-testid="live-camera">
      <video ref={videoRef} className="camera-video" playsInline muted autoPlay />
      {flash ? <div className="camera-flash" /> : null}
      <div className="camera-top">
        <button type="button" className="icon-btn on-dark" onClick={onClose} aria-label={t('common.close')} data-testid="camera-close">
          <Icon name="close" />
        </button>
        <div className="camera-info">
          <strong>{areaLabel}</strong>
          <small>
            {resolution} · {t('cam.taken', { n: taken })}
            {saving > 0 ? ` · ${t('cam.saving', { n: saving })}` : ''}
          </small>
        </div>
      </div>
      {error ? (
        <div className="camera-error">
          <Notice kind="error">
            {error}
            <br />
            {t('cam.fallback')}
          </Notice>
        </div>
      ) : null}
      <div className="camera-bottom">
        <SensorPanel compact />
        <button
          type="button"
          className="shutter"
          disabled={!ready}
          onClick={() => void shoot()}
          aria-label={t('cam.shutter')}
          data-testid="shutter"
        />
      </div>
    </div>
  );
}
