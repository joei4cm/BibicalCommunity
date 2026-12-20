import { BOOK_LIST } from "./books.js";
import { parseRef } from "./refs.js";

// "weread" is a legacy wire ID. The reader links to WeDevote, not WeChat.
export type PartnerId = "endao" | "weread";

export type PartnerAuthOptions = {
  ref?: string;
  state?: string;
  ssoEnabled: boolean;
  /** OAuth requires a client, return URL and endpoint supplied by the operator. */
  oauthClientId?: string;
  /** Full OAuth redirect_uri. */
  redirectUri?: string;
  /** Explicit authorize endpoint host/path (no query). */
  authorizeBase?: string;
};

export const STUDY_SITES = {
  weread: "https://wd.bible/",
  endao: "https://ebook.endao.co/",
} as const;

// USFM identifiers in BOOK_LIST order. Never pass through an arbitrary path,
// user query, account identifier or other reader state to a third party.
const USFM = (
  "gen exo lev num deu jos jdg rut 1sa 2sa 1ki 2ki 1ch 2ch ezr neh est job psa pro ecc sng " +
  "isa jer lam ezk dan hos jol amo oba jon mic nam hab zep hag zec mal " +
  "mat mrk luk jhn act rom 1co 2co gal eph php col 1th 2th 1ti 2ti tit phm heb jas 1pe 2pe 1jn 2jn 3jn jud rev"
).split(" ");

export function buildPartnerDeepLink(partner: PartnerId, ref = ""): string {
  const home = STUDY_SITES[partner];
  // Endao is a bookstore. Do not invent a passage search or auth contract.
  if (partner === "endao") return home;
  const parsed = parseRef(ref);
  if (!parsed) return home;
  const index = BOOK_LIST.findIndex((b) => b.id.toLowerCase() === parsed.book.toLowerCase());
  const book = BOOK_LIST[index];
  const code = USFM[index];
  const { chapter, verseStart } = parsed;
  if (!book || !code || chapter < 1 || chapter > book.chapters) return home;
  if (verseStart == null) return home + "bible/" + code + "." + chapter + ".cunps";
  if (verseStart < 1 || verseStart > 176) return home;
  return home + "verse/" + code + "." + chapter + "." + verseStart + ".cunps";
}

/**
 * Build a partner handoff or SSO authorize URL.
 * @param partner endao | weread
 * @param opts.ssoEnabled from ENDAO_SSO_ENABLED / WEREAD_SSO_ENABLED
 * @param opts.oauthClientId from ENDAO_OAUTH_CLIENT_ID / WEREAD_OAUTH_CLIENT_ID
 */
export function buildPartnerAuthUrl(partner: PartnerId, opts: PartnerAuthOptions): string {
  const ref = opts.ref ?? "";
  const base = opts.authorizeBase?.trim();
  const clientId = opts.oauthClientId?.trim();
  const redirectUri = opts.redirectUri?.trim();
  if (!opts.ssoEnabled || !base?.startsWith("https://") || !clientId || !redirectUri) {
    return buildPartnerDeepLink(partner, ref);
  }
  const parts = [
    `client_id=${encodeURIComponent(clientId)}`,
    `response_type=code`,
    `scope=${encodeURIComponent("bible.read")}`,
    `redirect_uri=${encodeURIComponent(redirectUri)}`,
  ];
  if (opts.state) parts.push(`state=${encodeURIComponent(opts.state)}`);
  if (ref) parts.push(`ref=${encodeURIComponent(ref)}`);
  return `${base}?${parts.join("&")}`;
}

export function isPartnerId(id: string): id is PartnerId {
  return id === "endao" || id === "weread";
}

/** Interpret a pasted WeDevote passage locally. Never follow or store its URL. */
export function weDevoteReference(input: string): string | null {
  const match =
    /^https:\/\/wd\.bible\/(?:bible\/)?(?:verse\/)?([1-3a-z][a-z0-9]{2})\.([1-9]\d{0,2})(?:\.([1-9]\d{0,2}))?\.[a-z0-9_-]{1,32}\/?(?:[?#].*)?$/i.exec(
      input.trim(),
    );
  if (!match) return null;
  const book = BOOK_LIST[USFM.indexOf(match[1]!.toLowerCase())];
  const chapter = Number(match[2]);
  const verse = match[3];
  if (!book || chapter > book.chapters || (verse && Number(verse) > 176)) return null;
  return book.id + "." + chapter + (verse ? "." + verse : "");
}
