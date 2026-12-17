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
}: {
  sessionId: string;
  areaId: string;
  areaLabel: string;
  onClose: () => void;
}) {
  const { t } = useApp();
  const errorText = useErrorText();
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [ready, setReady] = useState(false);
  const [resolution, setResolution] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [taken, setTaken] = useState(0);
  const [saving, setSaving] = useState(0);
  const [flash, setFlash] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error(t('cam.unsupported'));
        const stream = await openRearCamera();
        if (cancelled) {
          stopStream(stream);
          return;
        }
        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play();
          setResolution(`${video.videoWidth} × ${video.videoHeight}`);
          setReady(true);
        }
      } catch (e) {
        if (!cancelled) setError(errorText(e));
      }
    })();
    return () => {
      cancelled = true;
      stopStream(streamRef.current);
      streamRef.current = null;
    };
    // Opened once per mount.
  }, []);

  const shoot = async (): Promise<void> => {
    const stream = streamRef.current;
    const video = videoRef.current;
    if (!stream || !video) return;
    // Shutter moment: timestamp, sensors and frame are all taken here.
    const capturedAt = new Date();
    const sample = sensors().sample();
    setFlash(true);
    setTimeout(() => setFlash(false), 120);
    setSaving((n) => n + 1);
    try {
      const file = await grabPhoto(stream, video);
      await storeCapturedPhoto({ sessionId, areaId, file, mode: 'live', sample: await sample, capturedAt });
      setTaken((n) => n + 1);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving((n) => n - 1);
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
