/** How long a wait may last before its skeleton shows. `loading.module.css` holds it as long. */
export const HOLD_MS = 150;

/** The crossfade from a skeleton to what it stood for, in CSS too. */
export const FADE_MS = 160;

type Landing = { waited: number; input: boolean };

/** Content that beat the skeleton, or that lands mid-gesture, shows at once; the rest crossfades. */
export function reveal({ waited, input }: Landing): { order: "together"; duration: number } {
  return { order: "together", duration: input || waited < HOLD_MS ? 0 : FADE_MS };
}

/** A picture asked for this long ago is not coming: longer than our server waits for a venue. */
export const ARRIVAL_LIMIT_MS = 10_000;

/** Content a skeleton just gave way to: its pictures' skeletons follow on, without a hold. */
export const CONTINUE_MS = 500;
