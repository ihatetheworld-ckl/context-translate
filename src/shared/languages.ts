export interface LanguageOption {
  code: string;
  label: string;
  nativeLabel: string;
  featured?: boolean;
}

export const SUPPORTED_LANGUAGES: LanguageOption[] = [
  { code: 'zh-CN', label: '简体中文', nativeLabel: '简体中文', featured: true },
  { code: 'en', label: '英语', nativeLabel: 'English', featured: true },
  { code: 'zh-TW', label: '繁体中文', nativeLabel: '繁體中文' },
  { code: 'ja', label: '日语', nativeLabel: '日本語' },
  { code: 'ko', label: '韩语', nativeLabel: '한국어' },
  { code: 'fr', label: '法语', nativeLabel: 'Français' },
  { code: 'de', label: '德语', nativeLabel: 'Deutsch' },
  { code: 'es', label: '西班牙语', nativeLabel: 'Español' },
  { code: 'ru', label: '俄语', nativeLabel: 'Русский' },
  { code: 'pt', label: '葡萄牙语', nativeLabel: 'Português' },
  { code: 'it', label: '意大利语', nativeLabel: 'Italiano' },
  { code: 'ar', label: '阿拉伯语', nativeLabel: 'العربية' },
];

export const SOURCE_LANGUAGE_OPTIONS: LanguageOption[] = [
  { code: 'auto', label: '自动检测', nativeLabel: 'Auto', featured: true },
  ...SUPPORTED_LANGUAGES,
];

export function getLanguageLabel(code: string): string {
  if (code === 'auto') return '自动检测';
  const normalized = normalizeLangCode(code);
  const match = SUPPORTED_LANGUAGES.find(
    (l) => l.code === code || normalizeLangCode(l.code) === normalized
  );
  return match ? match.label : code;
}

export function getLanguageEnglishName(code: string): string {
  const normalized = normalizeLangCode(code);
  const map: Record<string, string> = {
    'zh-CN': 'Simplified Chinese',
    'zh-TW': 'Traditional Chinese',
    en: 'English',
    ja: 'Japanese',
    ko: 'Korean',
    fr: 'French',
    de: 'German',
    es: 'Spanish',
    ru: 'Russian',
    pt: 'Portuguese',
    it: 'Italian',
    ar: 'Arabic',
  };
  return map[code] ?? map[normalized] ?? code;
}

export function normalizeLangCode(code: string): string {
  const lower = (code || '').trim().toLowerCase();
  if (!lower || lower === 'auto' || lower === 'unknown') return lower || 'unknown';
  if (lower === 'zh' || lower === 'zh-cn' || lower === 'zh-hans' || lower === 'zh_cn') {
    return 'zh-CN';
  }
  if (lower === 'zh-tw' || lower === 'zh-hk' || lower === 'zh-hant' || lower === 'zh_tw') {
    return 'zh-TW';
  }
  const base = lower.split(/[-_]/)[0];
  return base || lower;
}

export function isSameLanguageFamily(a: string, b: string): boolean {
  const na = normalizeLangCode(a);
  const nb = normalizeLangCode(b);
  if (na === 'unknown' || nb === 'unknown') return false;
  if (na === nb) return true;
  // Treat zh-CN and zh-TW separately unless base match is checked explicitly
  return false;
}

export function toChromeTranslatorCode(code: string): string {
  const norm = normalizeLangCode(code);
  if (norm === 'zh-CN') return 'zh';
  if (norm === 'zh-TW') return 'zh-Hant';
  return norm;
}
