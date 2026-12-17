import type { LangSetting } from '../lib/types';
import { de } from './de';
import { en } from './en';

export type Lang = 'en' | 'de';
export type MessageKey = keyof typeof en;
export type MessageParams = Record<string, string | number>;
export type TFunc = (key: MessageKey, params?: MessageParams) => string;

const DICTIONARIES: Record<Lang, Record<MessageKey, string>> = { en, de };

export function translate(lang: Lang, key: MessageKey, params?: MessageParams): string {
  const template = DICTIONARIES[lang][key];
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => String(params[name] ?? match));
}

export function resolveLang(setting: LangSetting, browserLanguage: string): Lang {
  if (setting !== 'auto') return setting;
  return browserLanguage.toLowerCase().startsWith('de') ? 'de' : 'en';
}

export interface NamedRecord {
  id: string;
  name: string;
  custom: boolean;
}

/**
 * Built-in areas and map layers are stored with their English name. While that name is
 * unchanged it is shown in the UI language; a renamed or user-created one is shown as typed.
 */
export function displaySeededName(lang: Lang, prefix: 'area' | 'layer', record: NamedRecord): string {
  const key = `${prefix}.${record.id}`;
  if (!record.custom && key in en) {
    const typed = key as MessageKey;
    if (en[typed] === record.name) return DICTIONARIES[lang][typed];
  }
  return record.name;
}
