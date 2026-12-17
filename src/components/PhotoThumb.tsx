import { useEffect, useState } from 'react';
import { getPhotoBlob, getThumb, putThumb } from '../lib/db';
import { makeThumbnail } from '../lib/image';
import { useObjectUrl } from './app';
import { Icon } from './icons';

/**
 * Small preview of a stored photo. Photos that arrived without a thumbnail (archive
 * import) get one on first display.
 */
export function PhotoThumb({ photoId, alt }: { photoId: string; alt: string }) {
  const [thumb, setThumb] = useState<Blob | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    void (async () => {
      let blob = await getThumb(photoId);
      if (!blob) {
        const full = await getPhotoBlob(photoId);
        const made = full ? await makeThumbnail(full) : null;
        if (made) {
          await putThumb(photoId, made);
          blob = made;
        }
      }
      if (!alive) return;
      if (blob) setThumb(blob);
      else setFailed(true);
    })();
    return () => {
      alive = false;
    };
  }, [photoId]);
  const url = useObjectUrl(thumb);
  if (url) return <img className="thumb" src={url} alt={alt} loading="lazy" />;
  return (
    <span className="thumb placeholder" role="img" aria-label={alt}>
      {failed ? <Icon name="image" /> : null}
    </span>
  );
}
