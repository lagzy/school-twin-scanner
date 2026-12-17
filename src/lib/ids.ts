import { AREA_ID_RE } from './validation';

function randomHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  let out = '';
  for (const b of buf) out += b.toString(16).padStart(2, '0');
  return out;
}

/** Short prefixed id: `p-0f6f2a0e3b1c`, `m-…`, `c-…`. */
export function newId(prefix: 'p' | 'm' | 'c'): string {
  return `${prefix}-${randomHex(6)}`;
}

export function newUuid(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const h = randomHex(16).split('');
  h[12] = '4';
  h[16] = ((parseInt(h[16]!, 16) & 0x3) | 0x8).toString(16);
  const s = h.join('');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}

const TRANSLITERATE: Record<string, string> = {
  ä: 'ae',
  ö: 'oe',
  ü: 'ue',
  ß: 'ss',
  é: 'e',
  è: 'e',
  ê: 'e',
  à: 'a',
  â: 'a',
  ç: 'c',
  î: 'i',
  ô: 'o',
  û: 'u',
};

/** Turns a display name into an area id slug (`^[a-z0-9]+(-[a-z0-9]+)*$`). */
export function slugify(name: string): string {
  const lowered = name
    .toLowerCase()
    .replace(/[äöüßéèêàâçîôû]/g, (c) => TRANSLITERATE[c] ?? c);
  const slug = lowered
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  return AREA_ID_RE.test(slug) ? slug : 'area';
}

/** Appends `-2`, `-3`, … until the slug is not in `taken`. */
export function uniqueSlug(name: string, taken: ReadonlySet<string>): string {
  const base = slugify(name);
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

export function sessionNameForDay(dayNumber: number): string {
  return `School_Scan_Day_${String(dayNumber).padStart(3, '0')}`;
}
