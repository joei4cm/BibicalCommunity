import { buildPartnerDeepLink, STUDY_SITES } from "./partners.js";
import { isDisallowedContentSource } from "./content-policy.js";

export type TranslationLicense = "public-domain" | "licensed" | "external";
export type TranslationProviderKind = "local" | "r2" | "external";
export type TranslationLanguage = "zh" | "en" | "ja";

export interface TranslationMeta {
  id: string;
  abbreviation: string;
  name: Record<"zh-CN" | "en" | "ja", string>;
  language: TranslationLanguage;
  license: TranslationLicense;
  provider: TranslationProviderKind;
  /** Deep link template; `{ref}` replaced with OSIS-like ref */
  externalUrlTemplate?: string;
  /** Partner SSO feature flag key */
  ssoFlag?: "endao" | "weread";
  available: boolean;
}

/**
 * Translation registry.
 *
 * `available: true` ONLY for ids that can serve a complete Protestant corpus
 * (~1189 chapters) via R2 / PD seed today: cuvs, web, kjv, asv.
 * Licensed stubs, sample-only packs, and external deep-links stay registered
 * but hidden from pickers until a full pack exists.
 */
export const TRANSLATION_REGISTRY: TranslationMeta[] = [
  {
    id: "web",
    abbreviation: "WEB",
    name: { "zh-CN": "世界英文圣经", en: "World English Bible", ja: "世界英語聖書" },
    language: "en",
    license: "public-domain",
    /** Downloadable whole-Bible PD pack (not a boot default). */
    provider: "r2",
    available: true,
  },
  {
    id: "kjv",
    abbreviation: "KJV",
    name: { "zh-CN": "钦定版", en: "King James Version", ja: "欽定訳" },
    language: "en",
    license: "public-domain",
    provider: "r2",
    available: true,
  },
  {
    id: "asv",
    abbreviation: "ASV",
    name: { "zh-CN": "美国标准译本", en: "American Standard Version", ja: "アメリカ標準訳" },
    language: "en",
    license: "public-domain",
    provider: "r2",
    available: true,
  },
  {
    id: "niv",
    abbreviation: "NIV",
    name: { "zh-CN": "新国际译本", en: "New International Version", ja: "NIV" },
    language: "en",
    license: "external",
    provider: "external",
    externalUrlTemplate: "https://www.biblegateway.com/passage/?search={ref}&version=NIV",
    available: false,
  },
  {
    id: "esv",
    abbreviation: "ESV",
    name: { "zh-CN": "英语标准译本", en: "English Standard Version", ja: "ESV" },
    language: "en",
    license: "external",
    provider: "external",
    externalUrlTemplate: "https://www.biblegateway.com/passage/?search={ref}&version=ESV",
    available: false,
  },
  {
    id: "nlt",
    abbreviation: "NLT",
    name: { "zh-CN": "新当代译本", en: "New Living Translation", ja: "NLT" },
    language: "en",
    license: "external",
    provider: "external",
    externalUrlTemplate: "https://www.biblegateway.com/passage/?search={ref}&version=NLT",
    available: false,
  },
  {
    id: "nasb",
    abbreviation: "NASB",
    name: { "zh-CN": "新美国标准译本", en: "New American Standard Bible", ja: "NASB" },
    language: "en",
    /** Lockman-licensed — hidden until authorized full R2 pack is uploaded. */
    license: "licensed",
    provider: "r2",
    available: false,
  },
  {
    id: "csb",
    abbreviation: "CSB",
    name: { "zh-CN": "基督教标准译本", en: "Christian Standard Bible", ja: "CSB" },
    language: "en",
    license: "external",
    provider: "external",
    externalUrlTemplate: "https://www.biblegateway.com/passage/?search={ref}&version=CSB",
    available: false,
  },
  {
    id: "nrsv",
    abbreviation: "NRSV",
    name: { "zh-CN": "新修订标准译本", en: "New Revised Standard Version", ja: "NRSV" },
    language: "en",
    license: "external",
    provider: "external",
    externalUrlTemplate: "https://www.biblegateway.com/passage/?search={ref}&version=NRSV",
    available: false,
  },
  {
    id: "cuvs",
    abbreviation: "和合本",
    name: { "zh-CN": "和合本（简体）", en: "Chinese Union Version (Simplified)", ja: "和合本（簡体）" },
    language: "zh",
    /** 1919 和合本简体 is treated as public-domain (getbible `cus` source). */
    license: "public-domain",
    provider: "r2",
    available: true,
  },
  {
    id: "cuvt",
    abbreviation: "和合本",
    name: { "zh-CN": "和合本（繁體）", en: "Chinese Union Version (Traditional)", ja: "和合本（繁体）" },
    language: "zh",
    license: "licensed",
    provider: "r2",
    available: false,
  },
  {
    id: "rcuv",
    abbreviation: "新标点和合本",
    name: { "zh-CN": "新标点和合本", en: "Revised Chinese Union Version", ja: "新標點和合本" },
    language: "zh",
    license: "licensed",
    provider: "r2",
    available: false,
  },
  {
    id: "ccb",
    abbreviation: "圣经当代译本",
    name: { "zh-CN": "圣经当代译本", en: "Chinese Contemporary Bible", ja: "現代中国語訳" },
    language: "zh",
    license: "licensed",
    provider: "r2",
    available: false,
  },
  {
    id: "lzz",
    abbreviation: "吕振中",
    name: { "zh-CN": "吕振中译本", en: "Lü Zhenzhong Translation", ja: "呂振中訳" },
    language: "zh",
    license: "licensed",
    provider: "r2",
    available: false,
  },
  {
    id: "endao",
    abbreviation: "恩道",
    name: { "zh-CN": "恩道电子书（外链）", en: "Endao Books (external)", ja: "恩道（外部）" },
    language: "zh",
    license: "external",
    provider: "external",
    externalUrlTemplate: STUDY_SITES.endao,
    ssoFlag: "endao",
    available: false,
  },
  {
    id: "weread",
    abbreviation: "微读",
    name: { "zh-CN": "微读圣经（外链）", en: "WeDevote Bible (external)", ja: "微読（外部）" },
    language: "zh",
    license: "external",
    provider: "external",
    externalUrlTemplate: STUDY_SITES.weread,
    ssoFlag: "weread",
    available: false,
  },
  {
    id: "sigao",
    abbreviation: "思高",
    name: { "zh-CN": "思高圣经（外链）", en: "Studium Biblicum (external)", ja: "思高（外部）" },
    language: "zh",
    license: "external",
    provider: "external",
    externalUrlTemplate: "https://www.biblegateway.com/passage/?search={ref}&version=CNV",
    available: false,
  },
  {
    id: "kougo",
    abbreviation: "口語訳",
    name: { "zh-CN": "日语口语译本", en: "Japanese Colloquial", ja: "口語訳" },
    language: "ja",
    license: "licensed",
    provider: "r2",
    available: false,
  },
  {
    id: "kougoyaku-pd",
    abbreviation: "文語訳",
    name: { "zh-CN": "日语文语译本", en: "Japanese Classical", ja: "文語訳" },
    language: "ja",
    license: "public-domain",
    provider: "r2",
    /** No PD seed / full R2 pack yet — keep hidden. */
    available: false,
  },
  {
    id: "shinkaiyaku",
    abbreviation: "新改訳",
    name: { "zh-CN": "新改译", en: "New Japanese Bible", ja: "新改訳" },
    language: "ja",
    license: "licensed",
    provider: "r2",
    available: false,
  },
  {
    id: "shinKyoudou",
    abbreviation: "新共同訳",
    name: { "zh-CN": "新共同译", en: "New Interconfessional", ja: "新共同訳" },
    language: "ja",
    license: "licensed",
    provider: "r2",
    available: false,
  },
  {
    id: "living-ja",
    abbreviation: "リビング",
    name: {
      "zh-CN": "日语当代圣经（外链）",
      en: "Japanese Living Bible (external)",
      ja: "リビングバイブル（外部）",
    },
    language: "ja",
    license: "external",
    provider: "external",
    externalUrlTemplate: "https://www.bible.com/bible/1819/{ref}",
    available: false,
  },
];

function translationAllowed(t: TranslationMeta): boolean {
  return !isDisallowedContentSource(
    t.id,
    t.abbreviation,
    t.name["zh-CN"],
    t.name.en,
    t.name.ja,
    t.externalUrlTemplate,
  );
}

export function listTranslations(filter?: {
  language?: TranslationLanguage;
  availableOnly?: boolean;
  /** Exclude external deep-link / SSO stubs (picker shows only downloadable packs). */
  offlineCapableOnly?: boolean;
}): TranslationMeta[] {
  return TRANSLATION_REGISTRY.filter((t) => {
    if (!translationAllowed(t)) return false;
    if (filter?.language && t.language !== filter.language) return false;
    if (filter?.availableOnly && !t.available) return false;
    if (filter?.offlineCapableOnly) {
      if (t.license === "external" || t.provider === "external") return false;
    }
    return true;
  });
}

export function getTranslation(id: string): TranslationMeta | undefined {
  if (isDisallowedContentSource(id)) return undefined;
  const t = TRANSLATION_REGISTRY.find((row) => row.id === id);
  return t && translationAllowed(t) ? t : undefined;
}

export function buildExternalUrl(meta: TranslationMeta, ref: string): string | null {
  if (meta.ssoFlag) return buildPartnerDeepLink(meta.ssoFlag, ref);
  if (!meta.externalUrlTemplate) return null;
  return meta.externalUrlTemplate.replace("{ref}", encodeURIComponent(ref));
}
