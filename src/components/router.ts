import { useMemo, useSyncExternalStore } from 'react';

export interface Route {
  /** Path segments after `#/`, already decoded. */
  parts: string[];
  params: URLSearchParams;
}

function parseHash(hash: string): Route {
  const raw = hash.replace(/^#\/?/, '');
  const queryAt = raw.indexOf('?');
  const path = queryAt < 0 ? raw : raw.slice(0, queryAt);
  return {
    parts: path.split('/').filter(Boolean).map(decodeURIComponent),
    params: new URLSearchParams(queryAt < 0 ? '' : raw.slice(queryAt + 1)),
  };
}

function subscribeHash(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

/** Hash routing: works from any sub-path and needs no server rewrite. */
export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash);
  return useMemo(() => parseHash(hash), [hash]);
}

export function navigate(to: string, replace = false): void {
  if (replace) window.location.replace(`#${to}`);
  else window.location.hash = to;
}
