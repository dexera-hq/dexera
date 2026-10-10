// Text people type, as the API counts and stores it.

/** How many characters the API counts in `value`: code points, not UTF-16 units. */
export function charCount(value: string): number {
  return Array.from(value).length;
}

/** Text as the API stores it: trimmed, with any lone surrogate (which its JSON parser rejects)
 *  replaced. */
export function cleanText(text: string): string {
  return text.toWellFormed().trim();
}

/** "Keep it to 200 characters." when `text` is longer than `max`; otherwise null. */
export function overLimit(text: string, max: number): string | null {
  return charCount(text) > max ? `Keep it to ${max} characters.` : null;
}
