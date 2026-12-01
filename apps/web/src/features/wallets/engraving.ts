/**
 * The engraving on a wallet's card: level lines bent by ripples, drawn from a text. The text is
 * what the card already shows of the address, so the drawing tells nothing more.
 */

export const WIDTH = 320;
export const HEIGHT = 200;
const LINES = 30;
const STEP = 8;
/** How far past the card the lines run, so no end shows. */
const BLEED = 16;
const RIPPLES = 3;
/** A ripple's numbers: where it is, how tall, how tight and how wide. */
const RIPPLE = 5;

/** The inks a card is drawn in, from the chart's line colors. */
export const INKS = 5;

/** How bent the lines are, the pointer's place and strength, then each ripple. */
export type Shape = number[];
export const POINTER = 1;
const FIRST = 4;

/**
 * Numbers from 0 to 1, the same ones for the same text (FNV-1a, then mulberry32). Letter case is
 * ignored: a wallet may write an address in small letters, and Dexera writes its checksum.
 */
export function numbers(seed: string): () => number {
  let state = 0x811c9dc5;
  for (const letter of seed.toLowerCase()) {
    state = Math.imul(state ^ letter.charCodeAt(0), 0x01000193);
  }
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** The ink of `seed`, from 1. */
export const inkOf = (seed: string): number => 1 + Math.floor(numbers(seed)() * INKS);

/** The lines `seed` is engraved as, flat while `bent` is 0. */
export function shapeOf(seed: string, bent: number): Shape {
  const next = numbers(seed);
  next(); // The ink's.
  const shape: Shape = [bent, WIDTH / 2, HEIGHT / 2, 0];
  for (let ripple = 0; ripple < RIPPLES; ripple += 1) {
    shape.push(
      WIDTH * ((ripple + next()) / RIPPLES),
      HEIGHT * next(),
      7 + next() * 9,
      0.05 + next() * 0.07,
      45 + next() * 55,
    );
  }
  return shape;
}

/** The lines as one SVG path. `phase` sets them moving. */
export function drawn(shape: Shape, phase = 0): string {
  const at = (index: number) => shape[index] ?? 0;
  const bent = at(0);
  const lift = (x: number, y: number) => {
    let sum = 0;
    for (let start = FIRST; start < shape.length; start += RIPPLE) {
      const far = Math.hypot(x - at(start), y - at(start + 1));
      const fade = Math.exp(-((far / at(start + 4)) ** 2) / 2);
      sum += at(start + 2) * fade * Math.cos(far * at(start + 3) - phase);
    }
    const near = Math.hypot(x - at(POINTER), y - at(POINTER + 1));
    return sum * bent + at(POINTER + 2) * 12 * Math.exp(-((near / 38) ** 2) / 2);
  };
  let path = "";
  for (let line = 0; line < LINES; line += 1) {
    const level = -BLEED + ((HEIGHT + 2 * BLEED) * line) / (LINES - 1);
    let height = level - lift(-STEP, level);
    path += `M${-STEP} ${height.toFixed(1)}`;
    // Each point pulls the line to it and the curve passes halfway between, so no corner shows.
    for (let x = 0; x <= WIDTH + STEP; x += STEP) {
      const next = level - lift(x, level);
      path += `Q${x - STEP} ${height.toFixed(1)} ${x - STEP / 2} ${((height + next) / 2).toFixed(1)}`;
      height = next;
    }
  }
  return path;
}

/** A pen stroke to stand for a signature. It is drawn from `seed` and signs nothing. */
export function stroke(seed: string): string {
  const next = numbers(`${seed} pen`);
  const loops = 4 + next() * 2;
  const lean = next() * 2 * Math.PI;
  const wobble = 1.5 + next() * 2;
  const POINTS = 120;
  let path = "";
  for (let point = 0; point <= POINTS; point += 1) {
    const along = point / POINTS;
    const turn = along * loops * 2 * Math.PI;
    // A tall first letter, then smaller ones, trailing off along the line.
    const tall = 15 * (1 - along) ** 1.2 + 3 * Math.sin(along * wobble * Math.PI) ** 2;
    const x = 12 + along * 98 - (9 - 5 * along) * Math.sin(turn);
    const y = 22 + along * 6 - tall * Math.cos(turn + lean * along * 0.3);
    path += `${point === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
  }
  return path;
}
