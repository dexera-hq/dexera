/** How long a wait may last before its skeleton shows. `loading.module.css` holds it as long. */
export const HOLD_MS = 150;

type Landing = { waited: number; input: boolean };

/** Content that beat the skeleton, or that lands mid-gesture, shows at once; the rest crossfades. */
export function reveal({ waited, input }: Landing): { order: "together"; duration: number } {
  return { order: "together", duration: input || waited < HOLD_MS ? 0 : 160 };
}
