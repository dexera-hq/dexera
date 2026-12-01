"use client";

import { SortableDataTable } from "@/components/arc/sortable-data-table/sortable-data-table";
import { coverage, type Wallets } from "./coverage";
import { money, type PortfolioView } from "./model";
import styles from "./portfolio.module.css";

/** Spot balances. */
export function Balances({ wallets }: { wallets: Wallets }) {
  return (
    <section aria-labelledby="balances-heading" className={styles.section}>
      <div className={styles.sectionHeader}>
        <h2 id="balances-heading">
          Spot balances <span className={styles.count}>{wallets.balances.length}</span>
        </h2>
      </div>
      <SortableDataTable
        rows={wallets.balances}
        rowKey="token"
        caption="Spot balances"
        itemName={{ one: "balance", other: "balances" }}
        columns={[
          { key: "token", label: "Token" },
          {
            key: "total",
            label: "Amount",
            render: (_, row) => <span data-sensitive="">{row.total}</span>,
          },
          {
            key: "valueCents",
            label: "Value",
            render: (_, row) => (
              <span data-sensitive="">
                {row.valueCents === null ? "No dollar price" : money(row.valueCents)}
              </span>
            ),
          },
        ]}
      />
    </section>
  );
}

/** What all the figures rest on: folded away when nothing is amiss, open when something is. */
export function Coverage({ wallets, view }: { wallets: Wallets; view: PortfolioView }) {
  const complete =
    wallets.covered &&
    wallets.unread === 0 &&
    wallets.partialTrades === 0 &&
    !wallets.differenceCents &&
    !wallets.positionDifferences &&
    wallets.vaultsCents !== null &&
    wallets.subAccounts === 0;
  return (
    <section aria-labelledby="coverage-heading" className={styles.section}>
      <details className={styles.covers} open={!complete}>
        <summary>
          <h2 id="coverage-heading">What this covers</h2>
          <span className={styles.caption}>{complete ? "All trades read" : "Has gaps"}</span>
        </summary>
        <ul className={styles.coverage} data-covered={wallets.covered}>
          {coverage(wallets, view).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </details>
    </section>
  );
}
