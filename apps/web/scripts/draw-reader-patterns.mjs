// Regenerate the original transparent tiles shared by Vite and Metro.
// CHROMIUM_PATH=/usr/bin/chromium node apps/web/scripts/draw-reader-patterns.mjs
import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";

const output = new URL("../../../packages/bible/assets/reader/", import.meta.url);
mkdirSync(output, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage();
  const tiles = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    const size = 240;
    canvas.width = canvas.height = size;
    const c = canvas.getContext("2d");

    c.lineCap = "round";
    const tiles = {};
    let seed = 215;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

    function tile(id, color, draw) {
      c.clearRect(0, 0, size, size);
      c.fillStyle = c.strokeStyle = color;
      // Draw neighbouring copies too, so cropped stems continue at the opposite edge.
      const start = seed;
      for (let x = -size; x <= size; x += size) {
        for (let y = -size; y <= size; y += size) {
          seed = start;
          c.save();
          c.translate(x, y);
          draw();
          c.restore();
        }
      }
      // Limit the ink to 16 coverage levels. These low-opacity masks ship offline.
      const pixels = c.getImageData(0, 0, size, size);
      const rgb = color
        .slice(1)
        .match(/../g)
        .map((part) => parseInt(part, 16));
      for (let i = 0; i < pixels.data.length; i += 4) {
        pixels.data[i + 3] = Math.round(pixels.data[i + 3] / 17) * 17;
        pixels.data.set(rgb, i);
      }
      c.putImageData(pixels, 0, 0);
      tiles[id] = canvas.toDataURL().split(",")[1];
    }
    function line(d, width = 1, alpha = 1) {
      c.globalAlpha = alpha;
      c.lineWidth = width;
      c.stroke(new Path2D(d));
    }
    function shape(d, alpha = 1) {
      c.globalAlpha = alpha;
      c.fill(new Path2D(d));
    }
    function dot(x, y, r, alpha = 1) {
      c.globalAlpha = alpha;
      c.beginPath();
      c.arc(x, y, r, 0, Math.PI * 2);
      c.fill();
    }
    function place(x, y, angle, scale, draw) {
      c.save();
      c.translate(x, y);
      c.rotate(angle);
      c.scale(scale, scale);
      draw();
      c.restore();
    }
    tile("olive", "#305a42", () => {
      function sprig() {
        line("M0 0 Q-7 -33 4 -72", 1.5);
        for (let i = 0; i < 5; i++) {
          const side = i % 2 ? -1 : 1;
          place(i === 4 ? 1 : -2, -10 - 12 * i, side * (1.1 - i * 0.11), 1, () => {
            shape("M0 0 Q-11 -19 1 -36 Q10 -18 0 0", i % 2 ? 0.67 : 0.96);
            line("M0 0 Q-1 -14 1 -30", 0.8);
          });
        }
        place(4, -70, 0.23, 0.84, () => shape("M0 0 Q-10 -17 2 -32 Q10 -19 0 0", 0.78));
        line("M-2 -27 Q-16 -30 -20 -38");
        place(-22, -41, -0.65, 1, () => shape("M0 8 C-9 8 -8 -9 0 -9 C8 -9 9 8 0 8"));
      }
      place(17, 95, 0.54, 0.96, sprig);
      place(184, 75, -0.61, 0.78, sprig);
      place(106, 225, -0.33, 1.05, sprig);
      place(202, 205, 0.68, 0.72, sprig);
    });
    tile("wheat", "#83501d", () => {
      function ear() {
        line("M0 5 Q3 -30 0 -76", 1.4);
        shape("M1 -9 Q-13 -19 -21 -48 Q-17 -24 1 -3", 0.68);
        for (let i = 0; i < 5; i++)
          for (const side of [-1, 1]) {
            place(0.8, -29 - i * 9 + side * 1.4, side * 0.58, 1, () => {
              shape("M0 0 Q-7 -8 0 -17 Q8 -7 0 0", 0.94 - i * 0.06);
              line("M0 -12 L-1 -27", 0.8);
            });
          }
        shape("M0 -72 Q-6 -80 0 -92 Q6 -80 0 -72");
        line("M0 -85 L0 -103", 0.8);
      }
      for (const [x, y] of [
        [30, 106],
        [150, 226],
      ]) {
        place(x, y, -0.41, 0.85, ear);
        place(x + 6, y + 6, 0.26, 1.05, ear);
        place(x + 75, y - 6, 0.56, 0.64, ear);
      }
    });
    tile("water", "#17616e", () => {
      for (let row = 0; row < 6; row++) {
        for (let i = 0; i < 4; i++) {
          const y = row * 40 + i * 4;
          const k = row % 2 ? 15 : -15;
          line(
            `M0 ${y} c40 ${k} 80 ${k} 120 0 s80 ${-k} 120 0`,
            i === 0 ? 1.6 : 1,
            0.96 - i * 0.16,
          );
        }
      }
    });
    tile("stars", "#40477c", () => {
      for (let i = 0; i < 82; i++)
        dot(random() * size, random() * size, 0.48 + random() * 1.3, 0.42 + random() * 0.56);
      for (const [x, y, r] of [
        [21, 53, 1],
        [87, 18, 0.65],
        [209, 83, 0.83],
        [55, 174, 0.78],
        [155, 183, 1.15],
        [193, 227, 0.56],
        [120, 103, 0.58],
      ]) {
        place(x, y, 0, r, () => shape("M0 -11 Q1 -1 7 0 Q1 1 0 11 Q-1 1 -7 0 Q-1 -1 0 -11"));
      }
      line("M21 53 L52 67 L87 18 M120 103 L158 119 L209 83 M155 183 L175 191 L193 227", 0.85, 0.62);
      for (const [x, y] of [
        [52, 67],
        [158, 119],
        [175, 191],
      ])
        dot(x, y, 2.2);
    });
    tile("linen", "#624e37", () => {
      for (let a = 0; a < 2; a++) {
        c.rotate((a * Math.PI) / 2);
        if (a) c.translate(0, -size);
        for (let i = 0; i < size; i += 3) {
          const y = i + random();
          line(`M0 ${y} h240`, 0.5 + random(), 0.18 + random() * 0.47);
          for (let j = 0; j < 6; j++)
            line(
              `M${random() * size} ${y} h${random() * 27}`,
              1 + random(),
              0.18 + random() * 0.48,
            );
        }
      }
    });
    return tiles;
  });
  for (const [id, data] of Object.entries(tiles)) {
    writeFileSync(new URL(id + ".png", output), Buffer.from(data, "base64"));
  }
} finally {
  await browser.close();
}
