// One set of curves for the web wordmark, launcher artwork and splash screens.
import { readFileSync } from "node:fs";
import sharp from "sharp";

const mark = JSON.parse(
  readFileSync(new URL("../../web/src/components/galilee.json", import.meta.url)),
);
export const background = "#105653";

// The OS supplies the outer mask on iOS and adaptive Android launchers.
export function svg({ scale = 0.72, radius = 0, transparent = false, mono = false } = {}) {
  const inset = (100 - scale * 100) / 2;
  const field = transparent
    ? ""
    : `
  <defs>
    <linearGradient id="lake" x2=".45" y2="1">
      <stop stop-color="#208781"/>
      <stop offset="1" stop-color="#083c43"/>
    </linearGradient>
  </defs>
  <rect width="100" height="100" rx="${radius}" fill="url(#lake)"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" role="img" aria-label="加利利">${field}
  <g transform="translate(${inset} ${inset + 1}) scale(${scale})" fill="#fffdf2">
    <path fill="${mono ? "#fff" : "#ffcf73"}" d="${mark.star}"/>
    <path d="${mark.sail}"/>
    <path fill="${mono ? "#fff" : "#91e1ce"}" d="${mark.jib}"/>
    <path d="${mark.book}"/>
  </g>
</svg>
`;
}

export function icon(size, options) {
  const image = sharp(Buffer.from(svg(options)), { density: 900 }).resize(size);
  // App Store icons must have no alpha channel, even if every pixel is opaque.
  if (!options?.transparent && !options?.radius) image.removeAlpha();
  return image.png().toBuffer();
}
