export const DEVOTION_STEPS = ["pause", "read", "reflect", "pray", "act"] as const;

export type DevotionStep = (typeof DEVOTION_STEPS)[number];

export interface DevotionProgress {
  step: DevotionStep;
  index: number;
  total: number;
  done: boolean;
}

export function devotionProgress(
  step: DevotionStep,
  steps: readonly DevotionStep[] = DEVOTION_STEPS,
): DevotionProgress {
  const index = steps.indexOf(step);
  return {
    step,
    index: Math.max(0, index),
    total: steps.length,
    done: index === steps.length - 1,
  };
}

/** Advance to the next devotion step, or return null when already on the last. */
export function nextStep(
  current: DevotionStep,
  steps: readonly DevotionStep[] = DEVOTION_STEPS,
): DevotionStep | null {
  const i = steps.indexOf(current);
  if (i < 0 || i >= steps.length - 1) return null;
  return steps[i + 1] ?? null;
}
