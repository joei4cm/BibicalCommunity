import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { readerStorageKey } from "./reader-place";

// Device-only, never included in the synced chapter history. A positive offset
// is the gap above the verse, a negative one is the fraction already scrolled.
type Position = { passage: string; verse: number; offset: number };

function load(key: string, passage: string): Position | null {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    if (
      saved?.passage === passage &&
      Number.isSafeInteger(saved.verse) &&
      saved.verse > 0 &&
      Number.isFinite(saved.offset) &&
      saved.offset >= -1 &&
      saved.offset <= 128
    )
      return saved;
  } catch {
    // Missing or invalid local state should never prevent opening a chapter.
  }
  return null;
}

// Look near the first line below the sticky toolbar. A verse may begin halfway
// through a shared line, or span more than one screen in large print.
function atReadingLine(folio: HTMLElement, top: number) {
  const verses = folio.querySelectorAll<HTMLElement>("[data-verse]");
  let start = 0;
  let end = verses.length;
  while (start < end) {
    const mid = (start + end) >>> 1;
    if (verses.item(mid).getBoundingClientRect().top <= top + 42) start = mid + 1;
    else end = mid;
  }
  const candidate = verses[Math.max(0, start - 1)];
  if (candidate && candidate.getBoundingClientRect().bottom < top && start < verses.length) {
    return verses[start];
  }
  return candidate;
}

export function useReaderPosition(
  folioRef: RefObject<HTMLElement | null>,
  passage: string | null,
  localOnly: boolean,
  explicitTarget: boolean,
) {
  const [verse, setVerse] = useState(1);
  const firstOpen = useRef(true);
  const focus = useRef<(target: HTMLElement | null) => void>(() => {});
  useLayoutEffect(() => {
    const folio = folioRef.current;
    const host = folio?.closest<HTMLElement>(".app-main");
    if (!host || !folio || !passage) {
      setVerse(1);
      return;
    }
    const key = localOnly ? "lh.localReading.position" : readerStorageKey("position");
    const header =
      host.querySelector(".reader-plans-return") ?? host.querySelector(".bible-reader-topbar");
    const top = () => header?.getBoundingClientRect().bottom ?? host.getBoundingClientRect().top;
    // Swiping or paging into another chapter must still begin at the top.
    let position = firstOpen.current && !explicitTarget ? load(key, passage) : null;
    firstOpen.current = false;
    let lastScroll = host.scrollTop;
    let timer: number | undefined;

    const restore = () => {
      if (!position) return;
      const node = folio.querySelector<HTMLElement>('[data-verse="' + position.verse + '"]');
      if (!node) return;
      const rect = node.getBoundingClientRect();
      const gap = position.offset < 0 ? position.offset * rect.height : position.offset;
      host.scrollBy({ top: rect.top - top() - gap, behavior: "instant" });
      lastScroll = host.scrollTop;
      setVerse(position.verse);
    };

    // An explicit jump wins even if the last verse cannot scroll all the
    // way to the toolbar. A null target explicitly returns to chapter start.
    const capture = (target?: HTMLElement | null) => {
      clearTimeout(timer);
      if (target === undefined && host.scrollTop === lastScroll) return;
      lastScroll = host.scrollTop;
      const line = top();
      const node = target === undefined && lastScroll > 1 ? atReadingLine(folio, line) : target;
      const rect = node?.getBoundingClientRect();
      if (node && rect?.height) {
        const gap = rect.top - line;
        const offset = gap < 0 ? Math.max(-1, gap / rect.height) : Math.min(128, gap);
        position = { passage, verse: Number(node.dataset.verse), offset };
      } else {
        position = null;
      }
      setVerse(position?.verse ?? 1);
      try {
        if (position) localStorage.setItem(key, JSON.stringify(position));
        else localStorage.removeItem(key);
      } catch {
        // Keep tracking within the open reader if storage is full.
      }
    };

    // Wait for momentum scrolling to settle. Never measure the chapter or
    // update React on every frame, and flush if the reader is backgrounded.
    const flush = () => capture();
    const onScroll = () => {
      clearTimeout(timer);
      timer = window.setTimeout(flush, 140);
    };
    const onVisibility = () => {
      if (document.hidden) flush();
    };
    focus.current = capture;
    if (position) restore();
    else setVerse(1);
    const observer = new ResizeObserver(restore);
    observer.observe(folio);
    host.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      observer.disconnect();
      host.removeEventListener("scroll", onScroll);
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
      focus.current = () => {};
      flush();
    };
  }, [folioRef, passage, localOnly, explicitTarget]);

  return { verse, focus };
}
