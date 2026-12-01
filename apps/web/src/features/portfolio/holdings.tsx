"use client";

import { SortableDataTable } from "@/components/arc/sortable-data-table/sortable-data-table";
import { coverage, type Wallets } from "./coverage";
import { money, type PortfolioView } from "./model";
import styles from "./portfolio.module.css";

/** Spot balances, and what all the figures rest on. */
export function Holdings({ wallets, view }: { wallets: Wallets; view: PortfolioView }) {
  return (
    <div className={styles.holdings}>
      <section aria-labelledby="balances-heading" className={styles.section}>
        <div className={styles.sectionHeader}>
          <h2 id="balances-heading">
            Spot balances <span className={styles.count}>{wallets.balances.length}</span>
          </h2>
          <p className={styles.caption}>Current snapshot</p>
        </div>
        {wallets.balances.length ? (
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
        ) : (
          <p className={styles.caption}>No spot balances</p>
        )}
      </section>
      <section aria-labelledby="coverage-heading" className={styles.section}>
        <div className={styles.sectionHeader}>
          <h2 id="coverage-heading">What this covers</h2>
        </div>
        <ul className={styles.coverage} data-covered={wallets.covered}>
          {coverage(wallets, view).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}
