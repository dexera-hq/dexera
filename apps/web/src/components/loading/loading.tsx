"use client";

import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Skeleton, SkeletonBox } from "skullet/react";
import styles from "./loading.module.css";
import { FADE_MS, HOLD_MS } from "./policy";
import { SkeletonLeft } from "./use-arrival";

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
  const left = useRef(Number.NEGATIVE_INFINITY);
  useLayoutEffect(() => {
    if (!loading) return;
    const skeleton = status.current?.nextElementSibling?.querySelector("[skullet-loading]");
    let visible = skeleton ? Number(getComputedStyle(skeleton).opacity) > 0.5 : false;
    setHold(visible ? "kept" : "held");
    const timer = visible
      ? undefined
      : window.setTimeout(() => {
          visible = true;
          setHold("shown");
        }, HOLD_MS);
    return () => {
      window.clearTimeout(timer);
      if (visible) left.current = performance.now();
    };
  }, [loading, status]);
  return { hold, left };
}

/** Content that has to load: a skeleton until then, held back so a fast response never flashes one. */
export function Loading({ loading, label, sample, fill, className, children }: LoadingProps) {
  const status = useRef<HTMLSpanElement>(null);
  const { hold, left } = useHold(loading, status);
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
        {loading ? (
          sample
        ) : (
          <SkeletonLeft.Provider value={left}>{children()}</SkeletonLeft.Provider>
        )}
      </Skeleton>
    </>
  );
}

/** A skeleton's accessible name and its shape. */
export type LoadingSampleProps = Pick<LoadingProps, "label" | "sample">;

/** Only the skeleton, for a wait that is not this content's own: a tab before the reader's day is
 *  known, or a story the list beside it is still loading. */
export function LoadingSample({ label, sample }: LoadingSampleProps) {
  return (
    <Loading loading label={label} sample={sample}>
      {() => null}
    </Loading>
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

type ShapeProps = {
  /**
   * How it shows: after the hold, or for a picture whose wait `useArrival` follows, at once
   * ("late"), or already there where a skeleton was ("continued"). "out" fades it from what it
   * is, then tells `onGone`.
   */
  show?: "held" | "late" | "continued" | "out";
  /** Pass the same function every time. */
  onGone?: () => void;
};

/** Fills a positioned parent of any shape, such as a picture that is still downloading. */
export function LoadingShape({ show = "held", onGone }: ShapeProps) {
  useEffect(() => {
    if (show !== "out" || !onGone) return;
    // Not an event: a transition that never began, or that is out of sight, does not end.
    const timer = window.setTimeout(onGone, FADE_MS);
    return () => window.clearTimeout(timer);
  }, [show, onGone]);
  return (
    <span className={styles.shape} data-show={show} aria-hidden="true">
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
