const DEFAULT_PATH = "/app/bible/cuvs/john/1";

export function readerStorageKey(name: "place" | "history" | "position") {
  const user = localStorage.getItem("lh.userId");
  return "lh.reader." + name + (user ? "." + user : "");
}

// Claim legacy unscoped reading data only for the session present at upgrade.
// A new sign-in on this device must never upload a previous reader's history.
export function migrateReaderStorage() {
  try {
    const migrated = "lh.reader.scoped.v1";
    if (localStorage.getItem(migrated)) return;
    if (localStorage.getItem("lh.token") && localStorage.getItem("lh.userId")) {
      for (const name of ["place", "history"] as const) {
        const legacy = "lh.reader." + name;
        const raw = localStorage.getItem(legacy);
        const key = readerStorageKey(name);
        if (raw && !localStorage.getItem(key)) localStorage.setItem(key, raw);
        localStorage.removeItem(legacy);
      }
    }
    localStorage.setItem(migrated, "1");
  } catch {
    // Storage quota errors must not prevent the shell from starting.
  }
}

export type ReaderPlace = {
  tid: string;
  bookSlug: string;
  chapter: number;
};

export function parseReaderPlace(raw: string | null | undefined): ReaderPlace | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ReaderPlace>;
    if (
      typeof parsed.tid !== "string" ||
      !/^[a-z0-9-]{1,32}$/.test(parsed.tid) ||
      typeof parsed.bookSlug !== "string" ||
      !/^[a-z0-9-]{1,40}$/.test(parsed.bookSlug) ||
      typeof parsed.chapter !== "number" ||
      !Number.isInteger(parsed.chapter) ||
      parsed.chapter < 1 ||
      parsed.chapter > 200
    ) {
      return null;
    }
    return { tid: parsed.tid, bookSlug: parsed.bookSlug, chapter: parsed.chapter };
  } catch {
    return null;
  }
}

export function readerPlacePath(place: ReaderPlace | null | undefined): string {
  if (!place) return DEFAULT_PATH;
  return `/app/bible/${place.tid}/${place.bookSlug}/${place.chapter}`;
}

export function loadReaderPlace(): ReaderPlace | null {
  if (typeof localStorage === "undefined") return null;
  return parseReaderPlace(localStorage.getItem(readerStorageKey("place")));
}

export function saveReaderPlace(place: ReaderPlace): void {
  const parsed = parseReaderPlace(JSON.stringify(place));
  if (!parsed || typeof localStorage === "undefined") return;
  localStorage.setItem(readerStorageKey("place"), JSON.stringify(parsed));
}

/** Last opened passage, or John 1 when nothing valid is stored. */
export function readerHomePath(): string {
  return readerPlacePath(loadReaderPlace());
}

// Anonymous reading is a device-only bookmark, never part of an account vault.
const LOCAL_PLACE_KEY = "lh.localReading.place";

export function localReaderPath(place?: ReaderPlace | null): string {
  const saved = place ?? parseReaderPlace(localStorage.getItem(LOCAL_PLACE_KEY));
  return saved ? `/app/read/${saved.bookSlug}/${saved.chapter}` : "/app/read/john/1";
}

export function saveLocalReaderPlace(place: ReaderPlace): void {
  localStorage.setItem(LOCAL_PLACE_KEY, JSON.stringify(place));
}

/** Only the current guest chapter and today's completion are eligible for
 * an explicit, one-time transfer on account creation. Never import history. */
export function guestProgress(now = new Date()) {
  const place = parseReaderPlace(localStorage.getItem(LOCAL_PLACE_KEY));
  const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()].join("-");
  const daily = localStorage.getItem("lh.localReading.daily") === today ? today : null;
  const chapter = place?.tid === "cuvs" ? place : null;
  if (!daily && !chapter) return null;
  return { chapter, daily };
}

export function continueGuestReading(progress: NonNullable<ReturnType<typeof guestProgress>>) {
  if (!localStorage.getItem("lh.userId")) return;
  const {chapter, daily} = progress;
  if (daily) localStorage.setItem("lh.dailyDone." + localStorage.getItem("lh.userId"), daily);
  if (!chapter) return;
  saveReaderPlace(chapter);
  try {
    const position = JSON.parse(localStorage.getItem("lh.localReading.position") ?? "null");
    if (position?.passage?.toLowerCase() === `cuvs.${chapter.bookSlug}.${chapter.chapter}` &&
        Number.isSafeInteger(position.verse) && position.verse > 0 && position.verse <= 176 &&
        Number.isFinite(position.offset) && position.offset >= -1 && position.offset <= 128) {
      const {passage, verse, offset} = position;
      localStorage.setItem(readerStorageKey("position"), JSON.stringify({passage, verse, offset}));
    }
  } catch {
    // Older installations only have a chapter.
  }
}
