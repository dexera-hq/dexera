"use client";

import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Skeleton, SkeletonBox } from "skullet/react";
import styles from "./loading.module.css";
import { HOLD_MS } from "./policy";

type LoadingProps = {
  /** True until the first content, or its failure, is ready; a refetch keeps what is shown. */
  loading: boolean;
  /** What screen readers hear while it loads, such as "Loading alerts". */
  label: string;
  /**
   * Markup with the content's layout, measured and drawn as the skeleton. Fixed filler words and
   * boxes only: no account data, no amounts, and no component that subscribes or fetches.
   */
  sample: ReactNode;
  /** Its parent sets the height, and the content takes all of it. */
  fill?: boolean;
  className?: string;
  /** The content, or its error or empty state. Only called once nothing is loading. */
  children: () => ReactNode;
};

/**
 * Holds a skeleton back with a timer rather than a CSS delay: data that arrives in time may still
 * take long to render, and a CSS delay would run out meanwhile. `served` is server HTML nothing
 * has hydrated yet, which CSS shows after a second; one it already shows stays.
 */
function useHold(loading: boolean, status: RefObject<HTMLElement | null>) {
  const [hold, setHold] = useState<"served" | "held" | "shown" | "kept">("served");
  useLayoutEffect(() => {
    if (!loading) return;
    const skeleton = status.current?.nextElementSibling?.querySelector("[skullet-loading]");
    if (skeleton && Number(getComputedStyle(skeleton).opacity) > 0.5) {
      setHold("kept");
      return;
    }
    setHold("held");
    const timer = window.setTimeout(() => setHold("shown"), HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [loading, status]);
  return hold;
}

/** Content that has to load: a skeleton until then, held back so a fast response never flashes one. */
export function Loading({ loading, label, sample, fill, className, children }: LoadingProps) {
  const status = useRef<HTMLSpanElement>(null);
  const hold = useHold(loading, status);
  return (
    <>
      <span ref={status} role="status" className={styles.status}>
        {loading ? label : ""}
      </span>
      <Skeleton
        loading={loading}
        remember={false}
        className={[styles.root, styles[hold], fill && styles.fill, className]
          .filter(Boolean)
          .join(" ")}
      >
        {loading ? sample : children()}
      </Skeleton>
    </>
  );
}

/**
 * A skeleton laid over content that must stay mounted and unobserved, such as the live chart or
 * the message log. Its parent is positioned.
 */
export function LoadingOverlay(props: Pick<LoadingProps, "loading" | "label" | "sample">) {
  return (
    <div className={styles.overlay} data-loading={props.loading || undefined}>
      <Loading {...props} fill>
        {() => null}
      </Loading>
    </div>
  );
}

/** One value that has not arrived, inside text: as tall as the text, and as wide as given. */
export function LoadingValue({ width }: { width: CSSProperties["width"] }) {
  return (
    <span className={styles.value} style={{ width }} aria-hidden="true">
      <SkeletonBox className={styles.box} width="100%" height="0.8em" />
    </span>
  );
}

/** Fills a positioned parent of any shape, such as a picture that is still downloading. */
export function LoadingShape() {
  return (
    <span className={styles.shape} aria-hidden="true">
      <SkeletonBox className={styles.box} width="100%" height="100%" radius="inherit" />
    </span>
  );
}

const ROWS = [0, 1, 2];

type RowsProps = {
  /** The real row's grid, so the skeleton has its exact layout. */
  row: string | undefined;
  icon: ReactNode;
  children: ReactNode;
};

/** Three rows of a list, each an icon beside its text. */
export function SampleRows({ row, icon, children }: RowsProps) {
  return ROWS.map((key) => (
    <div key={key} className={row}>
      {icon}
      {children}
    </div>
  ));
}

/** A round picture or logo in a sample. */
export function SampleCircle({ size }: { size: number }) {
  return <span skullet-block="" className={styles.circle} style={{ width: size, height: size }} />;
}
