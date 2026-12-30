// Speech input is decoded at 16 kHz. A low-frequency engine or wind noise
// floor can dominate a recording. Measure before filtering so clean speech
// takes the original, bit-for-bit path. Never filter the playback buffer.
const sampleRate = 16000;

function biquad(samples: Float32Array, hz: number, q: number, high: boolean) {
  const angle = (2 * Math.PI * hz) / sampleRate;
  const cos = Math.cos(angle);
  const alpha = Math.sin(angle) / (2 * q);
  const sign = high ? -1 : 1;
  const b = (1 - sign * cos) / (2 * (1 + alpha));
  const a1 = (-2 * cos) / (1 + alpha);
  const a2 = (1 - alpha) / (1 + alpha);
  let x1 = 0,
    x2 = 0,
    y1 = 0,
    y2 = 0,
    energy = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i]!;
    const y = b * (x + 2 * sign * x1 + x2) - a1 * y1 - a2 * y2;
    if (high) samples[i] = y;
    else energy += y * y;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
  }
  return energy;
}

export function reduceRumble(samples: Float32Array, totalEnergy: number) {
  if (samples.length < sampleRate / 4 || totalEnergy < samples.length * 1e-8) return;
  const bass = biquad(samples, 84, Math.SQRT1_2, false);
  if (bass < totalEnergy * 0.12) return;
  // Two second-order sections form a fourth-order Butterworth high pass.
  biquad(samples, 105, 0.5411961, true);
  biquad(samples, 105, 1.306563, true);
}
