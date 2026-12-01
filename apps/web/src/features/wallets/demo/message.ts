/** What a sign-in message (EIP-4361) says, for showing it. What is signed is always the whole text. */
export type Message = {
  site: string;
  username: string | null;
  network: string;
  minutes: number | null;
};

const NETWORKS: Record<string, string> = { "1": "Ethereum", "42161": "Arbitrum" };

/** Null when the text is anything else, which is then shown as it is. */
export function readMessage(text: string): Message | null {
  const site = /^(\S+) wants you to sign in with your Ethereum account:\n/.exec(text)?.[1];
  const field = (name: string) => new RegExp(`^${name}: (.+)$`, "m").exec(text)?.[1] ?? "";
  if (!site || !text.includes("- urn:dexera:link-wallet:read-only")) return null;
  const chain = field("Chain ID");
  const lasts = Date.parse(field("Expiration Time")) - Date.parse(field("Issued At"));
  return {
    site: site.replace(/^https?:\/\//, ""),
    username: /Link this wallet to the Dexera account (\S+),/.exec(text)?.[1] ?? null,
    network: NETWORKS[chain] ?? `Chain ${chain}`,
    minutes: Number.isFinite(lasts) && lasts > 0 ? Math.round(lasts / 60_000) : null,
  };
}
