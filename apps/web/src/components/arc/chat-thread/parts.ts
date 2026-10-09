// Dexera: the composer's text as parts, tokens in place. Not part of Arc (see UI-SOURCES.md).

/** A run of text, or a token by id, in the order they appear. */
export type ChatPart<Id extends string = string> = string | { token: Id };

/** Drops the whitespace around the message, as a trimmed textarea value would. */
export function trimParts<Id extends string>(parts: readonly ChatPart<Id>[]): ChatPart<Id>[] {
  const trimmed = [...parts];
  const first = trimmed[0];
  if (typeof first === "string") trimmed[0] = first.trimStart();
  const last = trimmed.at(-1);
  if (typeof last === "string") trimmed[trimmed.length - 1] = last.trimEnd();
  return trimmed.filter((part) => part !== "");
}

/** The parts as plain text, each token spelled by `label`. */
export function partsText<Id extends string>(
  parts: readonly ChatPart<Id>[],
  label: (id: Id) => string,
): string {
  return parts.map((part) => (typeof part === "string" ? part : label(part.token))).join("");
}

/** The tokens among the parts, each once, in the order they appear. */
export function partTokens<Id extends string>(parts: readonly ChatPart<Id>[]): Id[] {
  return [...new Set(parts.flatMap((part) => (typeof part === "string" ? [] : [part.token])))];
}

/**
 * The parts cut to `max` characters, each token counted as its `label`, the way `partsText`
 * spells them. Counts code points, as the API does. A token that no longer fits is dropped
 * with everything after it.
 */
export function clipParts<Id extends string>(
  parts: readonly ChatPart<Id>[],
  max: number,
  label: (id: Id) => string,
): ChatPart<Id>[] {
  const clipped: ChatPart<Id>[] = [];
  let room = max;
  for (const part of parts) {
    const chars = Array.from(typeof part === "string" ? part : label(part.token));
    if (chars.length > room) {
      if (typeof part === "string" && room > 0) clipped.push(chars.slice(0, room).join(""));
      break;
    }
    clipped.push(part);
    room -= chars.length;
  }
  return clipped;
}
