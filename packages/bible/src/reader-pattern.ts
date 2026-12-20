export const READER_PATTERNS = ["none", "linen", "olive", "wheat", "water", "stars"] as const;
export const PATTERN_WEIGHTS = ["light", "medium", "strong"] as const;
export type ReaderPattern = {
  id: (typeof READER_PATTERNS)[number];
  weight: (typeof PATTERN_WEIGHTS)[number];
};
export const PREFERENCE_PATTERN = "lh.readerPattern";
export const PLAIN_PAGE: ReaderPattern = { id: "none", weight: "medium" };

export function parseReaderPattern(saved: string | null): ReaderPattern {
  if (!saved) return PLAIN_PAGE;
  try {
    const value = JSON.parse(saved);
    if (READER_PATTERNS.includes(value?.id) && PATTERN_WEIGHTS.includes(value?.weight)) {
      return { id: value.id, weight: value.weight };
    }
  } catch {
    // A damaged preference must not block reading.
  }
  return PLAIN_PAGE;
}

export function patternOpacity({ id, weight }: ReaderPattern, night: boolean) {
  if (id === "none") return 0;
  const opacity = { light: 0.055, medium: 0.095, strong: 0.15 }[weight];
  return opacity * (night ? 0.72 : 1);
}
