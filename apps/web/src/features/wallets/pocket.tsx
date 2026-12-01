"use client";

import { RefreshIcon, SmartPhone01Icon } from "@hugeicons/core-free-icons";
import { motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import { Icon } from "@/components/icon/icon";
import { Action, CopyAction, Dock, useCopy } from "./dock";
import styles from "./pocket.module.css";
import type { Connector } from "./provider";
import { WalletCard } from "./wallet-card";

export const WALLET_APP = "Wallet app";

/** The wallets to choose from, as cards in a pocket. Pressing one takes it out. */
export function Pocket({
  connectors,
  logo,
  onChoose,
  onApp,
}: {
  connectors: readonly Connector[];
  logo: (connector: Connector) => ReactNode;
  onChoose: (connector: Connector) => void;
  onApp: () => void;
}) {
  const reduced = useReducedMotion();
  const cards = [
    ...connectors.map((connector) => ({
      id: connector.id,
      name: connector.name,
      logo: logo(connector),
      choose: () => onChoose(connector),
    })),
    {
      id: "walletconnect",
      name: WALLET_APP,
      logo: (
        <span className={styles.phone}>
          <Icon icon={SmartPhone01Icon} size={20} />
        </span>
      ),
      choose: onApp,
    },
  ];
  return (
    <div className={styles.pocket}>
      <ul className={styles.cards} aria-label="Wallets">
        {cards.map((card, index) => (
          <motion.li
            key={card.id}
            className={styles.card}
            initial={reduced ? false : { opacity: 0, y: 48 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{
              ...motionTokens.spring.smooth,
              delay: reduced ? 0 : Math.min(index, 6) * motionTokens.stagger.item,
            }}
          >
            <div className={styles.lift}>
              <WalletCard
                seed={card.name}
                inked={100}
                top={
                  <span className={styles.name}>
                    {card.logo}
                    <span>{card.name}</span>
                  </span>
                }
              />
              <button
                type="button"
                className={styles.choose}
                aria-label={card.name}
                onClick={card.choose}
              />
            </div>
          </motion.li>
        ))}
      </ul>
      <p className={styles.lip}>Can't trade, move funds or see your keys.</p>
    </div>
  );
}

/** Nothing announced itself: look again, or open the page in a wallet app. */
export function NoneFound({ looked, onLook }: { looked: boolean; onLook: () => void }) {
  const copy = useCopy(() => window.location.href);
  return (
    <div className={styles.none}>
      <p>No wallet found in this browser</p>
      <Dock>
        <Action label="Look again" icon={RefreshIcon} onPress={onLook} />
        <CopyAction label="Copy link" state={copy} />
      </Dock>
      <span role="status" className={styles.hidden}>
        {looked ? "Still no wallet found" : ""}
      </span>
    </div>
  );
}
