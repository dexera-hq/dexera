import assert from "node:assert/strict";
import test from "node:test";
import {
  API_LIMITS,
  type ChatRoom,
  type Instrument,
  type MarketPing,
  type RoomMessage,
} from "@dexera/api-client";
import type { Mention } from "../src/components/arc/mention-input/mention-input";
import {
  detectMarketKeywords,
  encodeChannelNames,
  pingChipLabel,
  readableText,
  serializeDraft,
  splitMessageTokens,
} from "../src/features/terminal/pings";
import {
  applyMessage,
  lengthError,
  mentionCandidates,
  mergeMessages,
  messageError,
  RUN_GAP_MS,
  startsRun,
  tidyName,
  typingLabel,
  withoutMessage,
  withoutRoom,
  withReaction,
  withRoom,
} from "../src/features/terminal/rooms";
import { cleanText } from "../src/lib/text";

const message = (id: number, body = `message ${id}`, revision = id): RoomMessage => ({
  id,
  revision,
  author: {
    id: "0b6f3a4e-8f1c-4e2a-9d5b-2c7e1f0a9b3d",
    name: "Trader 0B6F",
    mine: false,
    blocked: false,
  },
  body,
  sent_at_ms: 1_800_000_000_000 + id,
  reactions: [],
  pings: [],
  reported: false,
});

const room = (name: string, visibility: ChatRoom["visibility"] = "public"): ChatRoom => ({
  id: `00000000-0000-4000-8000-${String(name.length).padStart(12, "0")}`,
  name,
  visibility,
  owned: false,
  moderates: false,
  left: false,
});

test("messages merge in id order, each id once at its latest revision", () => {
  const list = [message(1), message(3)];
  const merged = mergeMessages(list, [message(4), message(2), message(3, "edited", 9)]);
  assert.deepEqual(
    merged.map((item) => item.id),
    [1, 2, 3, 4],
  );
  assert.equal(merged[2]?.body, "edited");
  // A late copy of an older revision, such as a slow reply to a send, does not undo a change.
  assert.equal(mergeMessages(merged, [message(3, "stale", 4)])[2]?.body, "edited");
  assert.notEqual(mergeMessages(list, []), list);
});

test("streamed changes update what is shown and skip older messages not loaded", () => {
  const list = [message(5), message(7)];
  assert.equal(applyMessage(list, message(5, "edited", 12))[0]?.body, "edited");
  assert.deepEqual(
    applyMessage(list, message(9)).map((item) => item.id),
    [5, 7, 9],
  );
  // An edit to a message before the oldest loaded waits for its page.
  assert.deepEqual(
    applyMessage(list, message(2, "edited", 13)).map((item) => item.id),
    [5, 7],
  );
  assert.deepEqual(
    withoutMessage(list, 5).map((item) => item.id),
    [7],
  );
});

test("a run of messages by one author shows their name once", () => {
  const from = (id: number, name: string): RoomMessage => ({
    ...message(id),
    author: { id: "0b6f3a4e-8f1c-4e2a-9d5b-2c7e1f0a9b3d", name, mine: false, blocked: false },
  });
  const list = [from(1, "maya"), from(2, "maya"), from(3, "fern"), from(4, "maya")];
  assert.deepEqual(
    list.map((item, index) => startsRun(list[index - 1], item)),
    [true, false, true, true],
  );
  // A reply, or a message long after the last, starts its own run.
  const reply = {
    ...from(5, "maya"),
    reply: {
      id: 3,
      author: {
        id: "0b6f3a4e-8f1c-4e2a-9d5b-2c7e1f0a9b3d",
        name: "fern",
        mine: false,
        blocked: false,
      },
    },
  };
  assert.equal(startsRun(from(4, "maya"), reply), true);
  const later = { ...from(6, "maya"), sent_at_ms: from(4, "maya").sent_at_ms + RUN_GAP_MS + 1 };
  assert.equal(startsRun(from(4, "maya"), later), true);
});

test("@ suggests whoever is typing, then recent authors, each once", () => {
  const from = (id: number, name: string, mine = false): RoomMessage => ({
    ...message(id),
    author: { id: "0b6f3a4e-8f1c-4e2a-9d5b-2c7e1f0a9b3d", name, mine, blocked: false },
  });
  const list = [from(1, "fern"), from(2, "maya"), from(3, "Trader 0B6F"), from(4, "me", true)];
  const people = mentionCandidates([...list, from(5, "fern")], ["kai_9", "maya"]);
  assert.deepEqual(
    people.map((person) => [person.name, person.typing]),
    [
      ["kai_9", true],
      ["maya", true],
      ["fern", false],
    ],
  );
  // Each author is dated by their latest message; the person and generated names are left out.
  assert.equal(people[2]?.lastAt, from(5, "fern").sent_at_ms);
  assert.equal(people[1]?.lastAt, from(2, "maya").sent_at_ms);
});

test("reactions toggle as the API counts them", () => {
  const liked = withReaction(message(1), "like", true);
  assert.deepEqual(liked.reactions, [{ reaction: "like", count: 1, mine: true }]);
  assert.equal(withReaction(liked, "like", true), liked);
  const shared = {
    ...message(1),
    reactions: [{ reaction: "fire" as const, count: 2, mine: false }],
  };
  assert.deepEqual(withReaction(shared, "fire", true).reactions, [
    { reaction: "fire", count: 3, mine: true },
  ]);
  assert.deepEqual(withReaction(liked, "like", false).reactions, []);
});

test("typing names one, two or three people, then several", () => {
  assert.equal(typingLabel([]), "");
  assert.equal(typingLabel(["mira_k"]), "mira_k is typing");
  assert.equal(typingLabel(["mira_k", "fernwood"]), "mira_k and fernwood are typing");
  assert.equal(typingLabel(["a_1", "b_2", "c_3"]), "a_1, b_2 and c_3 are typing");
  assert.equal(typingLabel(["a_1", "b_2", "c_3", "d_4"]), "Several people are typing");
});

test("names are tidied and measured as the API measures them", () => {
  assert.equal(tidyName("  Alpha   desk \n"), "Alpha desk");
  assert.equal(lengthError("ab", 3, 40), "Use 3 to 40 characters.");
  assert.equal(lengthError("abc", 3, 40), undefined);
  // An emoji is one character to the API, though two UTF-16 units.
  assert.equal(lengthError("😀😀😀", 3, 3), undefined);
});

test("sent and edited text is checked as the API checks a message", () => {
  const max = API_LIMITS.room_message_chars;
  assert.equal(messageError(""), "A message can't be empty. Delete it instead.");
  assert.equal(messageError("x".repeat(max)), null);
  assert.equal(messageError("x".repeat(max + 1)), `Keep it to ${max} characters.`);
  // Emoji count once each, as the API counts them, so a full message of them still fits.
  assert.equal(messageError("😀".repeat(max)), null);
  // Text is trimmed as the API stores it, and a lone surrogate, which its parser rejects, replaced.
  assert.equal(cleanText("  gm \n"), "gm");
  assert.equal(cleanText("a\ud800b"), "a\ufffdb");
});

test("a deleted room leaves the list", () => {
  const alpha = room("alpha");
  assert.deepEqual(
    withoutRoom([alpha, room("Zeta")], alpha.id).map((item) => item.name),
    ["Zeta"],
  );
});

test("joined rooms take their place in the list", () => {
  const rooms = [room("Zeta"), room("alpha")];
  const next = withRoom(rooms, room("Secret", "private"));
  assert.deepEqual(
    next.map((item) => item.name),
    ["Secret", "alpha", "Zeta"],
  );
  assert.equal(withRoom(next, room("Secret", "private")).length, 3);
});

test("accounts show their username and picture", async () => {
  const { avatarSrc, displayName } = await import("../src/lib/account");
  assert.equal(displayName({ email: "maya@example.com", username: "Maya_Chen" }), "Maya_Chen");
  // An account made before usernames existed shows its address up to the @, to itself only.
  assert.equal(displayName({ email: "early@example.com" }), "early");
  const avatar = "1b6f3a4e-8f1c-4e2a-9d5b-2c7e1f0a9b3d";
  assert.deepEqual(avatarSrc(avatar), { src: `/api/avatars/${avatar}` });
  assert.deepEqual(avatarSrc(undefined), {});
});

const SAMPLE_INSTRUMENTS: Instrument[] = [
  {
    id: "BTC-USDC",
    base: "BTC",
    name: "Bitcoin",
    quote: "USDC",
    kind: "spot",
    price_decimals: 1,
    venue: "Simulated",
  },
  {
    id: "BTC-PERP",
    base: "BTC",
    name: "Bitcoin",
    quote: "USDC",
    kind: "perpetual",
    price_decimals: 1,
    venue: "Simulated",
  },
  {
    id: "ETH-PERP",
    base: "ETH",
    name: "Ethereum",
    quote: "USDC",
    kind: "perpetual",
    price_decimals: 2,
    venue: "Simulated",
  },
  {
    id: "S-PERP",
    base: "S",
    name: "Sonic",
    quote: "USDC",
    kind: "perpetual",
    price_decimals: 4,
    venue: "Simulated",
  },
  {
    id: "OPEN-PERP",
    base: "OPEN",
    name: "Open",
    quote: "USDC",
    kind: "perpetual",
    price_decimals: 4,
    venue: "Simulated",
  },
];

test("detectMarketKeywords spots crypto keywords, orders perpetuals before spot, and avoids noise", () => {
  const btc = detectMarketKeywords("Btc will improve right?", SAMPLE_INSTRUMENTS);
  assert.equal(btc.length, 1);
  assert.equal(btc[0]?.base, "BTC");
  assert.equal(btc[0]?.start, 0);
  assert.equal(btc[0]?.end, 3);
  assert.deepEqual(
    btc[0]?.markets.map((m) => m.id),
    ["BTC-PERP", "BTC-USDC"],
  );

  // Full asset names match too.
  const byName = detectMarketKeywords("Is ethereum ready to run?", SAMPLE_INSTRUMENTS);
  assert.equal(byName.length, 1);
  assert.equal(byName[0]?.base, "ETH");
  assert.equal("Is ethereum ready to run?".slice(byName[0]?.start, byName[0]?.end), "ethereum");

  // Short tickers and common English words require `$` prefix.
  assert.deepEqual(detectMarketKeywords("s is open today", SAMPLE_INSTRUMENTS), []);
  const explicit = detectMarketKeywords("Check $s and $open", SAMPLE_INSTRUMENTS);
  assert.deepEqual(
    explicit.map((s) => s.base),
    ["S", "OPEN"],
  );

  // Already-pinged canonical tokens, mentions, and URLs are skipped.
  assert.deepEqual(detectMarketKeywords("$BTC-PERP will improve right?", SAMPLE_INSTRUMENTS), []);
  assert.deepEqual(
    detectMarketKeywords("@btc_fan check https://example.com/btc", SAMPLE_INSTRUMENTS),
    [],
  );

  // Dismissed assets stay hidden until cleared.
  assert.deepEqual(
    detectMarketKeywords("Btc will improve right?", SAMPLE_INSTRUMENTS, new Set(["BTC"])),
    [],
  );
});

test("splitMessageTokens parses mentions and resolved market pings together", () => {
  const pings: MarketPing[] = [{ instrument: "BTC-PERP", price: 94250.5, change_24h: 0.024 }];
  const segments = splitMessageTokens(
    "@mira_k $BTC-PERP will improve right? $FAKE-PERP stays text.",
    pings,
  );
  assert.deepEqual(segments, [
    { kind: "mention", text: "@mira_k" },
    { kind: "text", text: " " },
    { kind: "ping", text: "$BTC-PERP", ping: pings[0] },
    { kind: "text", text: " will improve right? $FAKE-PERP stays text." },
  ]);
  assert.equal(pingChipLabel("BTC-PERP", SAMPLE_INSTRUMENTS[1]), "BTC");
  assert.equal(pingChipLabel("BTC-USDC", SAMPLE_INSTRUMENTS[0]), "BTC/USDC");
});

const LOBBY_ID = "11111111-1111-4111-8111-111111111111";
const DESK_ID = "22222222-2222-4222-8222-222222222222";
const TRADING_ID = "33333333-3333-4333-8333-333333333333";
const SECRET_ID = "44444444-4444-4444-8444-444444444444";
const lobby: ChatRoom = { ...room("Lobby"), id: LOBBY_ID };
const desk: ChatRoom = { ...room("Trading desk", "private"), id: DESK_ID };
const trading: ChatRoom = { ...room("Trading"), id: TRADING_ID };
const reachable = [lobby, desk, trading];

test("a chosen channel is stored by id, and one written out in full counts too", () => {
  const text = "See #Trading desk and #lobby, not #Nowhere or a#Lobby";
  const chosen: Mention = {
    kind: "channel",
    id: DESK_ID,
    label: "Trading desk",
    start: 4,
    end: 17,
  };
  assert.equal(
    serializeDraft(text, [chosen], reachable),
    `See <#${DESK_ID}> and <#${LOBBY_ID}>, not #Nowhere or a#Lobby`,
  );
  // People and markets keep the text they show.
  const mixed = "@mira_k $BTC-PERP in #Trading";
  const mentions: Mention[] = [
    { kind: "person", id: "mira_k", label: "mira_k", start: 0, end: 7 },
    { kind: "market", id: "BTC-PERP", label: "BTC-PERP", start: 8, end: 17 },
    { kind: "channel", id: TRADING_ID, label: "Trading", start: 21, end: 29 },
  ];
  assert.equal(serializeDraft(mixed, mentions, reachable), `@mira_k $BTC-PERP in <#${TRADING_ID}>`);
  // The longer name wins when one starts another, and a chosen shorter one stays itself.
  assert.equal(encodeChannelNames("#trading desk now", reachable), `<#${DESK_ID}> now`);
  assert.equal(
    serializeDraft(
      "#Trading desk talk",
      [{ kind: "channel", id: TRADING_ID, label: "Trading", start: 0, end: 8 }],
      reachable,
    ),
    `<#${TRADING_ID}> desk talk`,
  );
});

test("a channel ping names only the rooms its reader can open", () => {
  const body = `Join <#${DESK_ID}> or <#${SECRET_ID}>`;
  const segments = splitMessageTokens(body, [], reachable);
  assert.deepEqual(segments, [
    { kind: "text", text: "Join " },
    { kind: "channel", text: `<#${DESK_ID}>`, id: DESK_ID, room: desk },
    { kind: "text", text: " or " },
    { kind: "channel", text: `<#${SECRET_ID}>`, id: SECRET_ID, room: null },
  ]);
  // Outside the private room, its name never shows.
  const outsider = splitMessageTokens(body, [], [lobby]);
  assert.equal(outsider[1]?.kind === "channel" && outsider[1].room, null);
  assert.equal(readableText(body, [lobby]), "Join #no-access or #no-access");
  assert.equal(readableText(body, reachable), "Join #Trading desk or #no-access");
  // An edit keeps a ping it cannot name as it was, and saving restores the rest.
  const editable = readableText(body, reachable, { hidden: null });
  assert.equal(editable, `Join #Trading desk or <#${SECRET_ID}>`);
  assert.equal(encodeChannelNames(editable, reachable), body);
  // An excerpt cut inside a ping drops the piece.
  assert.equal(readableText(`Join <#${DESK_ID.slice(0, 10)}`, reachable), "Join ");
});
