"use client";

import type { Wallet } from "@dexera/api-client";
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons";
import { useEffect, useState } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { CooldownNotice } from "@/components/cooldown/cooldown";
import { Loading } from "@/components/loading/loading";
import type { useOpened } from "@/lib/use-opened";
import { Accounts, Linked, Scan, StepCard, Waiting, WalletIcon } from "./connect-steps";
import { Action, Dock } from "./dock";
import { Glide } from "./glide";
import { NoneFound, Pocket } from "./pocket";
import { isWalletApp } from "./provider";
import { setStage } from "./stage";
import { type Step, useConnect } from "./use-connect";
import type { Wallets } from "./use-wallets";
import styles from "./wallets.module.css";

/** What the dialog is for: a new wallet, or proving one again. */
export type Connecting = { again?: Wallet };

const TITLES: Record<Step["at"], string> = {
  choose: "Connect a wallet",
  opening: "Connect a wallet",
  account: "Prove it's yours",
  signing: "Prove it's yours",
  checking: "Prove it's yours",
  linked: "Wallet connected",
};

/** Connects a wallet step by step: choose one, allow its address, sign, read its history. */
export function ConnectDialog({
  opened,
  wallets,
  onClose,
}: {
  opened: ReturnType<typeof useOpened<Connecting>>["opened"];
  wallets: Wallets;
  onClose: () => void;
}) {
  const [at, setAt] = useState<Step["at"]>("choose");
  return (
    <Dialog open={opened?.open ?? false} onOpenChange={(open) => !open && onClose()}>
      <DialogContent title={TITLES[at]} aria-describedby={undefined}>
        <Glide>
          <Steps
            key={opened?.key}
            again={opened?.shown.again}
            wallets={wallets}
            onStep={setAt}
            onClose={onClose}
          />
        </Glide>
      </DialogContent>
    </Dialog>
  );
}

function Steps({
  again,
  wallets,
  onStep,
  onClose,
}: {
  again: Wallet | undefined;
  wallets: Wallets;
  onStep: (at: Step["at"]) => void;
  onClose: () => void;
}) {
  const connect = useConnect(wallets, again);
  const { step } = connect;
  useEffect(() => onStep(step.at), [step.at, onStep]);
  const scanning = step.at === "opening" && isWalletApp(step.connector);

  const problem = (
    <>
      {connect.failure && (
        <Alert tone="warning" title={connect.failure.title}>
          {connect.failure.hint}
        </Alert>
      )}
      <CooldownNotice cooldown={connect.limit.cooldown} ended={connect.limit.ended} />
    </>
  );

  const content = () => {
    switch (step.at) {
      case "choose":
        return (
          <div className={styles.steps}>
            {problem}
            {connect.connectors === null ? (
              <Loading
                loading
                label="Looking for wallets"
                sample={<div skullet-block="" className={styles.sampleCard} />}
              >
                {() => null}
              </Loading>
            ) : (
              // Outside the skeleton, whose reveal would hold back the flying logo.
              <Pocket
                connectors={connect.connectors}
                logo={(connector) => <WalletIcon connector={connector} />}
                onChoose={(connector) => void connect.open(connector)}
                onApp={connect.openApp}
              />
            )}
            {connect.connectors?.length === 0 && (
              <NoneFound looked={connect.looked} onLook={connect.look} />
            )}
          </div>
        );
      case "opening":
        if (scanning) return <Scan code={connect.code} onBack={connect.back} />;
        return (
          <Waiting
            title={`Open ${step.connector.name}`}
            hint="Let this site see your address."
            onBack={connect.back}
          />
        );
      case "account":
        return (
          <div className={styles.steps}>
            {problem}
            <Accounts
              accounts={step.accounts}
              address={step.address}
              wallets={wallets}
              onPick={(address) => connect.pick(step, address)}
            />
            <Dock>
              <Action label="Back" icon={ArrowLeft01Icon} onPress={connect.back} />
            </Dock>
          </div>
        );
      case "signing":
        return (
          <Waiting
            title={`Sign in ${step.connector.name}`}
            link={connect.appLink()}
            onBack={connect.back}
          />
        );
      case "checking":
        return (
          <div role="status" className={styles.held}>
            <span className={styles.hidden}>Checking the signature</span>
          </div>
        );
      case "linked":
        return (
          <Linked
            key={step.wallet.id}
            wallet={step.wallet}
            wallets={wallets}
            next={connect.nextOf(step.accounts, step.wallet.address)}
            onNext={(address) => connect.prove(step, address)}
            onClose={onClose}
          />
        );
    }
  };

  return (
    <div className={`${styles.steps} ${styles.flow}`}>
      {/* In the pocket, or turned over to a wallet app's code, there is no card apart. */}
      {step.at !== "choose" && !scanning && (
        <StepCard
          step={step}
          again={again}
          wallets={wallets}
          troubled={connect.failure !== null}
          onSign={
            step.at === "account" && connect.limit.cooldown === null
              ? () => void connect.sign(step)
              : undefined
          }
        />
      )}
      {/* A wallet that lives in this page asks here, in place of being waited for. */}
      {(step.at === "opening" || step.at === "signing") && (
        <div ref={setStage} className={styles.stage} />
      )}
      {content()}
    </div>
  );
}
