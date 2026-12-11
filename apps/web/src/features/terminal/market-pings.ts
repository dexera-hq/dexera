import {
  API_LIMITS,
  type Instrument,
  type InstrumentId,
  type MarketPing,
} from "@dexera/api-client";

/** A crypto keyword spotted in the composer draft, with the listed markets it can ping. */
export interface MarketSuggestion {
  /** Base asset symbol in uppercase (e.g. `"BTC"`), used to dismiss suggestions for this asset. */
  base: string;
  /** Character offsets of the matched keyword in the draft (`"Btc"`, `"bitcoin"`, `"$eth"`). */
  start: number;
  end: number;
  /** Listed markets for this asset, perpetual first, then spot. */
  markets: readonly Instrument[];
}

/** One piece of a rendered chat message body: plain text, a `@username` mention, or a market ping. */
export type MessageSegment =
  | { kind: "text"; text: string }
  | { kind: "mention"; text: string }
  | { kind: "ping"; text: string; ping: MarketPing };

/** Maximum distinct unpinged assets surfaced in the composer prompt bar at once. */
const MAX_SUGGESTIONS = 2;

/**
 * Common English words that may coincide with listed ticker symbols or asset names.
 * They never trigger a bare-word prompt, though an explicit `$WORD` cashtag still prompts.
 */
const COMMON_WORDS = new Set([
  "act",
  "add",
  "age",
  "ago",
  "aid",
  "aim",
  "air",
  "all",
  "and",
  "any",
  "app",
  "are",
  "arm",
  "art",
  "ask",
  "baby",
  "back",
  "bad",
  "bag",
  "ban",
  "bank",
  "bar",
  "bay",
  "bear",
  "bed",
  "best",
  "bet",
  "big",
  "bio",
  "bit",
  "bond",
  "box",
  "boy",
  "bull",
  "burn",
  "bus",
  "buy",
  "cake",
  "can",
  "cap",
  "car",
  "card",
  "cash",
  "cat",
  "coin",
  "cop",
  "cow",
  "cry",
  "cup",
  "cut",
  "dad",
  "day",
  "did",
  "dog",
  "down",
  "drop",
  "due",
  "dump",
  "ear",
  "eat",
  "egg",
  "end",
  "era",
  "eye",
  "fan",
  "far",
  "farm",
  "fast",
  "fat",
  "fed",
  "fee",
  "few",
  "fig",
  "fin",
  "fit",
  "fix",
  "flow",
  "fly",
  "fog",
  "for",
  "fox",
  "fun",
  "fund",
  "gap",
  "gas",
  "gem",
  "get",
  "god",
  "gold",
  "good",
  "got",
  "gun",
  "gym",
  "had",
  "ham",
  "has",
  "hat",
  "hen",
  "her",
  "here",
  "hey",
  "hid",
  "high",
  "him",
  "hip",
  "his",
  "hit",
  "hold",
  "home",
  "hop",
  "hot",
  "hour",
  "how",
  "hub",
  "hug",
  "hut",
  "ice",
  "ill",
  "ink",
  "inn",
  "ion",
  "its",
  "jam",
  "jar",
  "jaw",
  "jet",
  "job",
  "joy",
  "just",
  "key",
  "kid",
  "kit",
  "lab",
  "lad",
  "lap",
  "last",
  "law",
  "lay",
  "led",
  "leg",
  "let",
  "lid",
  "lie",
  "like",
  "line",
  "lip",
  "lit",
  "lock",
  "log",
  "long",
  "lot",
  "low",
  "mad",
  "make",
  "man",
  "map",
  "mat",
  "may",
  "meme",
  "men",
  "met",
  "mid",
  "mint",
  "mix",
  "mob",
  "mod",
  "mom",
  "moon",
  "mop",
  "more",
  "most",
  "move",
  "much",
  "mud",
  "mug",
  "must",
  "nap",
  "need",
  "net",
  "new",
  "next",
  "nil",
  "nod",
  "nor",
  "not",
  "note",
  "now",
  "nut",
  "oak",
  "oar",
  "oat",
  "odd",
  "off",
  "oil",
  "old",
  "one",
  "only",
  "open",
  "opt",
  "orb",
  "ore",
  "our",
  "out",
  "over",
  "owe",
  "owl",
  "own",
  "pad",
  "pal",
  "pan",
  "part",
  "pat",
  "paw",
  "pay",
  "pea",
  "peg",
  "pen",
  "per",
  "perp",
  "pet",
  "pie",
  "pig",
  "pin",
  "pit",
  "plan",
  "play",
  "plus",
  "pod",
  "pool",
  "poor",
  "pop",
  "post",
  "pot",
  "pro",
  "pub",
  "pull",
  "pump",
  "pun",
  "pup",
  "push",
  "put",
  "rag",
  "ram",
  "ran",
  "rap",
  "rat",
  "raw",
  "ray",
  "read",
  "real",
  "red",
  "rest",
  "rib",
  "rich",
  "rid",
  "rig",
  "rim",
  "rip",
  "rise",
  "risk",
  "rob",
  "rod",
  "rot",
  "row",
  "rub",
  "rug",
  "rule",
  "rum",
  "run",
  "rut",
  "rye",
  "sad",
  "safe",
  "same",
  "sap",
  "sat",
  "save",
  "saw",
  "say",
  "sea",
  "sec",
  "see",
  "sell",
  "send",
  "set",
  "sew",
  "she",
  "short",
  "show",
  "shy",
  "side",
  "sign",
  "sin",
  "sip",
  "sir",
  "sit",
  "six",
  "size",
  "ski",
  "sky",
  "sob",
  "sod",
  "some",
  "son",
  "soon",
  "sow",
  "soy",
  "spa",
  "spot",
  "spy",
  "stay",
  "step",
  "stop",
  "sub",
  "such",
  "sum",
  "sun",
  "sup",
  "sure",
  "swap",
  "tab",
  "tag",
  "take",
  "talk",
  "tan",
  "tap",
  "tar",
  "tax",
  "tea",
  "tell",
  "ten",
  "term",
  "test",
  "text",
  "than",
  "that",
  "the",
  "them",
  "then",
  "they",
  "this",
  "tie",
  "time",
  "tin",
  "tip",
  "toe",
  "told",
  "too",
  "took",
  "top",
  "true",
  "try",
  "turn",
  "two",
  "type",
  "unit",
  "use",
  "used",
  "user",
  "van",
  "very",
  "view",
  "vote",
  "wait",
  "walk",
  "want",
  "war",
  "was",
  "wash",
  "way",
  "web",
  "week",
  "well",
  "went",
  "were",
  "wet",
  "what",
  "when",
  "who",
  "will",
  "win",
  "with",
  "word",
  "work",
  "wrap",
  "year",
  "yes",
  "yet",
  "you",
  "your",
  "zero",
]);

const CANONICAL_PING_ID = /^[A-Z0-9]{1,10}-[A-Z0-9]{2,10}$/;
const URL_SPAN = /https?:\/\/\S+/gi;
const WORD_CHAR = /[\p{L}\p{N}_]/u;

function isWordChar(char: string | undefined): boolean {
  return char !== undefined && WORD_CHAR.test(char);
}

/** Finds ranges of URLs so keywords inside links are never prompted. */
function urlRanges(text: string): [number, number][] {
  const ranges: [number, number][] = [];
  for (const match of text.matchAll(URL_SPAN)) {
    if (match.index !== undefined) ranges.push([match.index, match.index + match[0].length]);
  }
  return ranges;
}

function insideAny(index: number, ranges: readonly [number, number][]): boolean {
  return ranges.some(([start, end]) => index >= start && index < end);
}

/** Markets grouped by base symbol, perpetual first and spot second. */
function indexMarkets(instruments: readonly Instrument[]) {
  const byBase = new Map<string, Instrument[]>();
  const byIdLower = new Map<string, Instrument>();
  const nameToBase = new Map<string, string>();
  for (const instrument of instruments) {
    const base = instrument.base.toUpperCase();
    const list = byBase.get(base) ?? [];
    list.push(instrument);
    byBase.set(base, list);
    byIdLower.set(instrument.id.toLowerCase(), instrument);
    const nameKey = instrument.name.trim().toLowerCase();
    if (nameKey.length >= 4 && !nameKey.includes(" ") && !nameToBase.has(nameKey)) {
      nameToBase.set(nameKey, base);
    }
  }
  for (const list of byBase.values()) {
    list.sort((a, b) => Number(a.kind === "spot") - Number(b.kind === "spot"));
  }
  return { byBase, byIdLower, nameToBase };
}

/**
 * Finds unpinged crypto keywords in `text` (such as `"Btc"` in `"Btc will improve right?"`,
 * `"bitcoin"`, or `"$eth"`) and returns up to two matching suggestions, each carrying its listed
 * markets (perpetual first, then spot).
 *
 * Canonical `$<INSTRUMENT_ID>` tokens already present count toward `API_LIMITS.room_message_pings`
 * and are never re-suggested; assets in `dismissed` are skipped.
 */
export function detectMarketKeywords(
  text: string,
  instruments: readonly Instrument[],
  dismissed?: ReadonlySet<string>,
): MarketSuggestion[] {
  if (!text.trim() || instruments.length === 0) return [];
  const { byBase, byIdLower, nameToBase } = indexMarkets(instruments);
  const urls = urlRanges(text);

  // First pass: collect canonical `$INSTRUMENT-ID` tokens already pinged in the draft.
  const pingedIds = new Set<string>();
  const pingedRanges: [number, number][] = [];
  const tokenPattern = /(\$)?([A-Za-z0-9]+(?:-[A-Za-z0-9]+)?)/g;
  const rawMatches: {
    start: number;
    end: number;
    hasDollar: boolean;
    word: string;
  }[] = [];

  for (const match of text.matchAll(tokenPattern)) {
    const start = match.index;
    if (start === undefined) continue;
    const raw = match[0];
    const end = start + raw.length;
    if (insideAny(start, urls)) continue;
    const hasDollar = match[1] === "$";
    const word = match[2] ?? "";
    const before = text[start - 1];
    const after = text[end];

    if (hasDollar) {
      if (isWordChar(before) || before === "$") continue;
      if (isWordChar(after) || after === "-") continue;
      if (CANONICAL_PING_ID.test(word) && byIdLower.has(word.toLowerCase())) {
        pingedIds.add(word);
        pingedRanges.push([start, end]);
        continue;
      }
      rawMatches.push({ start, end, hasDollar: true, word });
    } else {
      // Skip tokens preceded by `@`, `$`, `/`, `.`, `-`, or a word character.
      if (
        isWordChar(before) ||
        before === "@" ||
        before === "$" ||
        before === "/" ||
        before === "." ||
        before === "-"
      ) {
        continue;
      }
      if (isWordChar(after) || after === "-") continue;
      if (word.includes("-")) continue;
      rawMatches.push({ start, end, hasDollar: false, word });
    }
  }

  if (pingedIds.size >= API_LIMITS.room_message_pings) return [];

  const matched = new Map<string, MarketSuggestion>();
  for (const candidate of rawMatches) {
    if (insideAny(candidate.start, pingedRanges)) continue;
    const lower = candidate.word.toLowerCase();
    const upper = candidate.word.toUpperCase();

    if (candidate.hasDollar) {
      // `$btc-perp` (lowercase or mixed case) -> suggest that market first, then siblings.
      const exact = byIdLower.get(lower);
      if (exact) {
        const base = exact.base.toUpperCase();
        if (dismissed?.has(base)) continue;
        const siblings = byBase.get(base) ?? [exact];
        const ordered = [exact, ...siblings.filter((item) => item.id !== exact.id)];
        matched.delete(base);
        matched.set(base, {
          base,
          start: candidate.start,
          end: candidate.end,
          markets: ordered,
        });
        continue;
      }
      const base = byBase.has(upper) ? upper : nameToBase.get(lower);
      if (!base || dismissed?.has(base)) continue;
      const markets = byBase.get(base);
      if (!markets?.length) continue;
      matched.delete(base);
      matched.set(base, { base, start: candidate.start, end: candidate.end, markets });
    } else {
      let base: string | undefined;
      if (candidate.word.length >= 3 && !COMMON_WORDS.has(lower) && byBase.has(upper)) {
        base = upper;
      } else if (candidate.word.length >= 4 && !COMMON_WORDS.has(lower)) {
        base = nameToBase.get(lower);
      }
      if (!base || dismissed?.has(base)) continue;
      const markets = byBase.get(base);
      if (!markets?.length) continue;
      // Keep the most recent occurrence of an asset so typing updates it naturally.
      matched.delete(base);
      matched.set(base, { base, start: candidate.start, end: candidate.end, markets });
    }
  }

  const suggestions = [...matched.values()];
  return suggestions.slice(-MAX_SUGGESTIONS);
}

/**
 * Splits a message body into plain text, `@username` mentions, and `$INSTRUMENT_ID` market pings
 * (only when the id is present in `pings`). Never interprets HTML.
 */
export function splitMessageTokens(text: string, pings: readonly MarketPing[]): MessageSegment[] {
  const byInstrument = new Map<InstrumentId, MarketPing>(
    pings.map((ping) => [ping.instrument, ping]),
  );
  const pattern = /(@[A-Za-z0-9_]{3,20}|\$[A-Z0-9]{1,10}-[A-Z0-9]{2,10})/g;
  const segments: MessageSegment[] = [];
  let cursor = 0;

  for (const match of text.matchAll(pattern)) {
    const start = match.index;
    if (start === undefined) continue;
    const token = match[0];
    const end = start + token.length;
    const before = text[start - 1];
    const after = text[end];

    if (token.startsWith("@")) {
      if (isWordChar(before) || isWordChar(after)) continue;
      if (start > cursor) segments.push({ kind: "text", text: text.slice(cursor, start) });
      segments.push({ kind: "mention", text: token });
      cursor = end;
    } else {
      if (isWordChar(before) || before === "$" || isWordChar(after) || after === "-") continue;
      const id = token.slice(1);
      const ping = byInstrument.get(id);
      if (!ping) continue;
      if (start > cursor) segments.push({ kind: "text", text: text.slice(cursor, start) });
      segments.push({ kind: "ping", text: token, ping });
      cursor = end;
    }
  }

  if (cursor < text.length) {
    segments.push({ kind: "text", text: text.slice(cursor) });
  }
  return segments;
}

/** Compact label inside an inline message chip: `"BTC"` for a perpetual, `"BTC/USDC"` for spot. */
export function pingChipLabel(id: InstrumentId, instrument?: Instrument): string {
  if (instrument) {
    return instrument.kind === "perpetual"
      ? instrument.base
      : `${instrument.base}/${instrument.quote}`;
  }
  const [base = id, quote] = id.split("-");
  return quote && quote !== "PERP" ? `${base}/${quote}` : base;
}

/** Compact label on a composer prompt button: `"BTC perp"` or `"BTC/USDC"`. */
export function pingPromptLabel(instrument: Instrument): string {
  return instrument.kind === "perpetual"
    ? `${instrument.base} perp`
    : `${instrument.base}/${instrument.quote}`;
}
