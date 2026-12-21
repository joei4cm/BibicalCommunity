// Nested Text spans have no independent native layout. Count the same
// UTF-16 units on both sides, ignoring whitespace lost at soft line wraps.
export function verseOffset(
  verses: { verse: number; verseEnd?: number; text: string }[],
  target: number,
  lines: readonly { text: string; y: number }[],
  label: (verse: number, end?: number) => string,
) {
  const index = verses.findIndex((v) => v.verse <= target && target <= (v.verseEnd ?? v.verse));
  if (index < 0) return null;
  const length = (text: string) => text.replace(/\s/g, "").length;
  let offset = 0;
  for (const v of verses.slice(0, index)) offset += length(label(v.verse, v.verseEnd) + v.text);
  for (const line of lines) {
    offset -= length(line.text);
    if (offset < 0) return line.y;
  }
  return null;
}
