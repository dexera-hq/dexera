import { dayLabel, fullDate, money, type PortfolioView, signedMoney, type Wallets } from "./model";

/** Whether everything was read and agrees. */
export const isComplete = (wallets: Wallets) =>
  wallets.covered &&
  wallets.unread === 0 &&
  wallets.partialTrades === 0 &&
  !wallets.differenceCents &&
  !wallets.positionDifferences &&
  wallets.vaultsCents !== null &&
  wallets.subAccounts === 0;

/** What the figures rest on, in sentences: what was read, what was not, and what does not agree. */
export function coverage({ wallets, start }: Pick<PortfolioView, "wallets" | "start">): string[] {
  const lines: string[] = [];
  const plural = (count: number, one: string, many: string) =>
    `${count} ${count === 1 ? one : many}`;
  const since = wallets.tradesFromMs === null ? null : fullDate(wallets.tradesFromMs);
  lines.push(
    wallets.covered
      ? `Every trade, fee, funding payment and transfer since ${dayLabel(start.date)} was read.`
      : `This period is not wholly known${since ? `: trades can be read from ${since}` : ""}. Totals that need the rest are not shown. Equity and P&L are Hyperliquid's own.`,
  );
  if (wallets.unread > 0)
    lines.push(
      `${plural(wallets.unread, "wallet was", "wallets were")} not read yet and ${wallets.unread === 1 ? "is" : "are"} in no figure.`,
    );
  if (wallets.partialTrades > 0)
    lines.push(
      `${plural(wallets.partialTrades, "trade has", "trades have")} no known result and ${wallets.partialTrades === 1 ? "counts" : "count"} in no statistic.`,
    );
  if (wallets.differenceCents !== null)
    lines.push(
      wallets.differenceCents === 0
        ? "The transfers read agree with Hyperliquid's equity and P&L."
        : `Hyperliquid's equity moved ${signedMoney(wallets.differenceCents)} more than its P&L and the transfers read.`,
    );
  if (wallets.positionDifferences)
    lines.push(
      `${plural(wallets.positionDifferences, "position differs", "positions differ")} from what the trades add up to. The table shows Hyperliquid's.`,
    );
  if (wallets.vaultsCents)
    lines.push(
      `Equity includes ${money(wallets.vaultsCents)} in vaults. Vault trades are not shown.`,
    );
  else if (wallets.vaultsCents === null) lines.push("What is in vaults is unknown.");
  if (wallets.subAccounts === null) lines.push("Sub-accounts are not included.");
  else if (wallets.subAccounts > 0)
    lines.push(
      `${plural(wallets.subAccounts, "sub-account is", "sub-accounts are")} not included.`,
    );
  lines.push("Staked HYPE, borrowing, outcome markets and HyperEVM are not included.");
  return lines;
}
