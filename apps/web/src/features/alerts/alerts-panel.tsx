"use client";

import {
  type Alert,
  type AlertId,
  type AlertRequest,
  type Instrument,
  type InstrumentId,
  isOneOf,
} from "@dexera/api-client";
import {
  Add01Icon,
  BellIcon,
  Copy01Icon,
  Delete02Icon,
  MoreHorizontalIcon,
  PencilEdit02Icon,
  Recycle03Icon,
} from "@hugeicons/core-free-icons";
import { AnimatePresence, motion, type Transition, useReducedMotion } from "motion/react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert as Callout } from "@/components/arc/alert/alert";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { type DropdownItem, DropdownMenu } from "@/components/arc/dropdown-menu/dropdown-menu";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { HoverCard } from "@/components/arc/hover-card/hover-card";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import { ScrollArea } from "@/components/arc/scroll-area/scroll-area";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { Tooltip } from "@/components/arc/tooltip/tooltip";
import { Icon } from "@/components/icon/icon";
import { Loading, SampleCircle, SampleRows } from "@/components/loading/loading";
import { MarketLogo } from "@/components/market-logo/market-logo";
import { DeleteButton } from "@/components/rare/delete-button/delete-button";
import { goToLogin } from "@/lib/login";
import { marketBase, marketTitle } from "@/lib/market-format";
import { DAY_MS, formatMoment, relativeTime } from "@/lib/time";
import { failureMessage, isSignedOut } from "@/lib/web-client";
import { AlertDialog, type AlertForm } from "./alert-dialog";
import styles from "./alerts.module.css";
import { useAlerts } from "./alerts-provider";
import { conditionText, FREQUENCY_LABELS, formatValue, isLapsed, METRIC_LABELS } from "./format";
import { useNow } from "./use-now";

const VIEWS = ["running", "triggered"] as const;
type View = (typeof VIEWS)[number];

/**
 * The Alerts tool: running alerts and the ones that triggered or expired, in two views, with
 * create, edit, copy, restart and delete, one at a time or all of a view's from its menu. New
 * alerts start on the chart's market at its price.
 */
/** Why a new alert can't be set on the chart's market. */
const DELISTED_HELP = "This market is delisted, so it has no live prices to alert on.";
/** Why an alert on a delisted market can't be restarted, edited or copied: each needs a live price. */
const DELISTED_ROW_HELP = "Its market is delisted, so it has no live price to start from.";

export function AlertsPanel({
  instrument: chartInstrument,
  currentPrice,
}: {
  /** The market on the chart, which new alerts start on. */
  instrument: InstrumentId;
  /** The chart's latest price, read when a new alert opens. */
  currentPrice: () => number | undefined;
}) {
  const {
    alerts,
    problem,
    connection,
    instruments,
    instrument,
    create,
    edit,
    restart,
    remove,
    restartAll,
    removeAll,
    isDelisted,
  } = useAlerts();
  // A delisted market has no live prices, so an alert on it could never trigger.
  const chartDelisted = isDelisted(chartInstrument);
  const [view, setView] = useState<View>("running");
  const [form, setForm] = useState<AlertForm | null>(null);
  const [failures, setFailures] = useState<Partial<Record<AlertId, string>>>({});
  const [deleting, setDeleting] = useState<Deletion | null>(null);
  const [bulkFailure, setBulkFailure] = useState<string | null>(null);
  const now = useNow();

  const running = useMemo(
    () => (alerts ?? []).filter((alert) => alert.status === "active"),
    [alerts],
  );
  const stopped = useMemo(
    () =>
      (alerts ?? [])
        .filter((alert) => alert.status !== "active")
        .sort(
          (a, b) => (b.last_triggered_at ?? b.updated_at) - (a.last_triggered_at ?? a.updated_at),
        ),
    [alerts],
  );
  const shown = view === "running" ? running : stopped;
  const empty = alerts !== null && shown.length === 0;

  const openNew = useCallback(
    () => setForm({ kind: "create", instrument: chartInstrument, price: currentPrice() }),
    [chartInstrument, currentPrice],
  );

  const fail = (id: AlertId, error: unknown) => {
    if (isSignedOut(error)) return goToLogin();
    setFailures((current) => ({ ...current, [id]: failureMessage(error) }));
  };
  const clearFailure = (id: AlertId) =>
    setFailures((current) => {
      const { [id]: _, ...rest } = current;
      return rest;
    });

  const actions: RowActions = {
    edit: (alert) => setForm({ kind: "edit", alert }),
    copy: (alert) => setForm({ kind: "copy", alert }),
    restart: async (alert) => {
      clearFailure(alert.id);
      if (isLapsed(alert, Date.now())) {
        setForm({ kind: "edit", alert, reason: "expired" });
        return;
      }
      try {
        await restart(alert.id);
      } catch (error) {
        fail(alert.id, error);
      }
    },
    remove: async (alert) => {
      clearFailure(alert.id);
      try {
        await remove(alert.id);
      } catch (error) {
        fail(alert.id, error);
      }
    },
  };

  const submit = async (opened: AlertForm, request: AlertRequest) => {
    if (opened.kind === "edit") {
      clearFailure(opened.alert.id);
      await edit(opened.alert.id, request);
    } else {
      await create(request);
    }
    // A saved edit restarts the alert, so either way it is found under Running.
    setView("running");
  };

  // The API skips alerts on delisted markets, so they don't count toward Restart all.
  const restartable = stopped.filter(
    (alert) => !isLapsed(alert, now) && !isDelisted(alert.instrument),
  );
  const expired = stopped.filter((alert) => isLapsed(alert, now));
  const restartShown = async () => {
    setBulkFailure(null);
    try {
      await restartAll(restartable.map((alert) => alert.id));
    } catch (error) {
      if (isSignedOut(error)) return goToLogin();
      setBulkFailure(failureMessage(error));
    }
  };
  // Delete expired only when it differs from Delete all.
  const someExpired = expired.length > 0 && expired.length < stopped.length;
  const bulk: DropdownItem[] =
    view === "running"
      ? [
          {
            label: "Delete all",
            icon: <Icon icon={Delete02Icon} />,
            destructive: true,
            onSelect: () => setDeleting({ view, alerts: running }),
          },
        ]
      : [
          {
            label: "Restart all",
            icon: <Icon icon={Recycle03Icon} />,
            disabled: restartable.length === 0,
            onSelect: () => void restartShown(),
          },
          ...(someExpired
            ? [
                {
                  label: "Delete expired",
                  icon: <Icon icon={Delete02Icon} />,
                  destructive: true,
                  separatorBefore: true,
                  onSelect: () => setDeleting({ view: "expired" as const, alerts: expired }),
                },
              ]
            : []),
          {
            label: "Delete all",
            icon: <Icon icon={Delete02Icon} />,
            destructive: true,
            separatorBefore: !someExpired,
            onSelect: () => setDeleting({ view, alerts: stopped }),
          },
        ];

  const segments: { value: View; label: string; accessory: ReactNode }[] = [
    { value: "running", label: "Running", accessory: alerts && <Count value={running.length} /> },
    {
      value: "triggered",
      label: "Triggered",
      accessory: alerts && <Count value={stopped.length} />,
    },
  ];

  return (
    <div className={styles.panel}>
      <div className={styles.toolbar}>
        <SegmentedControl
          label="Alerts"
          options={segments}
          value={view}
          onValueChange={(next) => {
            if (!isOneOf(VIEWS, next)) return;
            setBulkFailure(null);
            setView(next);
          }}
        />
        <div className={styles.toolbarActions}>
          <Tooltip content={chartDelisted ? DELISTED_HELP : "New alert"} side="bottom">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className={styles.toolbarButton}
              aria-label="New alert"
              disabled={chartDelisted}
              focusableWhenDisabled
              onClick={openNew}
            >
              <Icon icon={Add01Icon} />
            </Button>
          </Tooltip>
          <DropdownMenu
            label="More actions"
            align="end"
            disabled={shown.length === 0}
            items={bulk}
            trigger={
              <Tooltip content="More actions" side="bottom">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className={styles.toolbarButton}
                  aria-label="More actions"
                >
                  <Icon icon={MoreHorizontalIcon} />
                </Button>
              </Tooltip>
            }
          />
        </div>
      </div>

      {problem && alerts === null && (
        <div className={styles.notice}>
          <Callout tone="danger" title={problem} />
        </div>
      )}
      {bulkFailure && (
        <div className={styles.notice}>
          <Callout tone="danger" title={bulkFailure} />
        </div>
      )}

      {/* The list and the empty state cross-fade, so a view's last rows leaving, or its first
          arriving, never snaps. The empty state morphs its own copy between views. */}
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.div
          key={empty ? "empty" : "list"}
          className={styles.content}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{
            duration: motionTokens.duration.fast,
            ease: [...motionTokens.ease.standard],
          }}
        >
          {empty ? (
            // Like Chat's, an empty view fills the panel with its message centered.
            view === "running" ? (
              <EmptyState
                className={styles.empty}
                icon={<Icon icon={BellIcon} />}
                title="No running alerts"
                description="Get told when a market crosses a level, once or every time."
                action={
                  chartDelisted ? (
                    <Tooltip content={DELISTED_HELP} side="bottom">
                      <Button type="button" size="sm" disabled focusableWhenDisabled>
                        New alert
                      </Button>
                    </Tooltip>
                  ) : (
                    <Button type="button" size="sm" onClick={openNew}>
                      New alert
                    </Button>
                  )
                }
              />
            ) : (
              <EmptyState
                className={styles.empty}
                icon={<Icon icon={Recycle03Icon} />}
                title="Nothing triggered yet"
                description="Alerts that fire once or expire wait here, ready to restart."
              />
            )
          ) : (
            <ScrollArea className={styles.list} focusable={false}>
              <Loading
                loading={alerts === null && problem === null}
                label="Loading alerts"
                sample={<AlertsSample />}
              >
                {() =>
                  alerts !== null && (
                    // Keyed by view: switching views swaps the list at once, and its rows rise in.
                    <Rows
                      key={view}
                      label={view === "running" ? "Running alerts" : "Triggered alerts"}
                      alerts={shown}
                    >
                      {(alert, opening) => (
                        <AlertRow
                          key={alert.id}
                          alert={alert}
                          opening={opening}
                          market={instrument(alert.instrument)}
                          now={now}
                          failure={failures[alert.id]}
                          actions={actions}
                          delisted={isDelisted(alert.instrument)}
                        />
                      )}
                    </Rows>
                  )
                }
              </Loading>
            </ScrollArea>
          )}
        </motion.div>
      </AnimatePresence>

      {connection === "reconnecting" && alerts !== null && (
        <footer className={styles.footer}>
          <Badge tone="warning" size="sm">
            {problem ?? "Reconnecting"}
          </Badge>
        </footer>
      )}

      <AlertDialog
        form={form}
        instruments={instruments}
        onClose={() => setForm(null)}
        onSubmit={submit}
      />
      <DeleteAllDialog
        deletion={deleting}
        onClose={() => setDeleting(null)}
        onConfirm={async (ids) => {
          setBulkFailure(null);
          await removeAll(ids);
        }}
      />
    </div>
  );
}

/** Which alerts a Delete all asks about: the view's when it was chosen, or its expired ones. */
type Deletion = { view: View | "expired"; alerts: Alert[] };

/** Confirms deleting several alerts at once. It deletes the ones it names, even if more arrive. */
function DeleteAllDialog({
  deletion,
  onClose,
  onConfirm,
}: {
  deletion: Deletion | null;
  onClose: () => void;
  onConfirm: (alerts: AlertId[]) => Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // Kept while the dialog leaves, so its copy does not change on the way out.
  const shown = useRef(deletion);
  if (deletion) shown.current = deletion;
  const current = shown.current;
  const count = current?.alerts.length ?? 0;
  const noun = count === 1 ? "alert" : "alerts";
  const kind = current?.view ?? "";
  const close = () => {
    setFailure(null);
    onClose();
  };

  const confirm = async () => {
    if (!current) return;
    setPending(true);
    setFailure(null);
    try {
      await onConfirm(current.alerts.map((alert) => alert.id));
      close();
    } catch (error) {
      if (isSignedOut(error)) return goToLogin();
      setFailure(failureMessage(error));
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog open={deletion !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent
        title={count === 1 ? `Delete the ${kind} alert?` : `Delete all ${count} ${kind} alerts?`}
        aria-describedby={undefined}
        className={styles.confirm}
      >
        <div className={styles.form}>
          {failure && <Callout tone="danger" title={failure} />}
          <div className={styles.formActions}>
            <Button type="button" variant="ghost" size="sm" onClick={close}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="danger"
              size="sm"
              loading={pending}
              onClick={() => void confirm()}
            >
              Delete {count} {noun}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * A view's list. Rows there when it opens rise in one after another; rows that arrive or leave
 * later open or close their space, so the rows around them slide instead of jumping.
 */
function Rows({
  label,
  alerts,
  children,
}: {
  label: string;
  alerts: Alert[];
  children: (alert: Alert, opening: number | null) => ReactNode;
}) {
  const opening = useRef<Map<AlertId, number> | null>(null);
  opening.current ??= new Map(alerts.map((alert, index) => [alert.id, index]));
  useEffect(() => {
    opening.current = new Map();
  }, []);
  return (
    <ul className={styles.rows} aria-label={label}>
      <AnimatePresence>
        {alerts.map((alert) => children(alert, opening.current?.get(alert.id) ?? null))}
      </AnimatePresence>
    </ul>
  );
}

function Count({ value }: { value: number }) {
  return (
    <span className={styles.count} aria-label={`${value}`}>
      {value}
    </span>
  );
}

/** Rows as alerts have them, without their actions. */
function AlertsSample() {
  return (
    <div className={styles.rows}>
      <SampleRows row={styles.row} icon={<SampleCircle size={28} />}>
        <div className={styles.rowMain}>
          <div className={styles.rowTitle}>
            <span className={styles.market}>Filler market</span>
          </div>
          <div className={styles.condition}>Filler for a condition</div>
          <div className={styles.status}>Status</div>
        </div>
      </SampleRows>
    </div>
  );
}

type RowActions = {
  edit: (alert: Alert) => void;
  copy: (alert: Alert) => void;
  restart: (alert: Alert) => Promise<void>;
  remove: (alert: Alert) => Promise<void>;
};

/** An active alert whose expiration is closer than this says it expires soon. */
const SOON = DAY_MS;

/** A row's state under its condition: Active, when it expires soon, or Expired. Triggered rows
 *  say nothing, since their view does. */
function RowStatus({ alert, now }: { alert: Alert; now: number }) {
  if (alert.status === "triggered") return null;
  if (alert.status === "expired") {
    return (
      <div className={styles.status} data-tone="expired">
        Expired
      </div>
    );
  }
  const expires = alert.expires_at;
  return (
    <div className={styles.status}>
      <span data-tone="active">Active</span>
      {expires != null && expires - now < SOON && (
        <>
          {/* The separator stays muted; only the warning takes the color. */}
          {" · "}
          <span data-tone="soon">
            {"Expiring "}
            <Tooltip content={`Expires ${relativeTime(expires, now)}, ${formatMoment(expires)}`}>
              <span className={styles.soon} tabIndex={0}>
                soon
              </span>
            </Tooltip>
          </span>
        </>
      )}
    </div>
  );
}

const STATUS_LABELS = {
  active: "Active",
  triggered: "Triggered",
  expired: "Expired",
} as const satisfies Record<Alert["status"], string>;

/** Everything about an alert, in the card its row opens on hover. */
function AlertDetails({ alert, market }: { alert: Alert; market: Instrument | undefined }) {
  const { isDelisted } = useAlerts();
  const facts: [string, string][] = [
    ["Frequency", FREQUENCY_LABELS[alert.frequency]],
    [
      alert.status === "expired" ? "Expired" : "Expires",
      alert.expires_at == null ? "Never" : formatMoment(alert.expires_at),
    ],
    ["Created", formatMoment(alert.created_at)],
  ];
  if (alert.last_triggered_at != null) {
    facts.push(["Last triggered", formatMoment(alert.last_triggered_at)]);
  }
  if (alert.last_value != null) {
    facts.push(["Triggered at", formatValue(alert.metric, alert.last_value, market)]);
  }
  if (alert.frequency === "every_time" && alert.trigger_count > 0) {
    facts.push([
      "Triggered",
      alert.trigger_count === 1 ? "Once" : `${alert.trigger_count.toLocaleString()} times`,
    ]);
  }
  return (
    <div className={styles.details}>
      <p className={styles.detailsLine}>
        {alert.instrument} · <span data-tone={alert.status}>{STATUS_LABELS[alert.status]}</span>
        {isDelisted(alert.instrument) && " · Market delisted"}
      </p>
      {alert.message && (
        <p className={styles.detailsMessage} data-sensitive>
          {alert.message}
        </p>
      )}
      <dl className={styles.facts}>
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** The most rows that wait their turn to rise in, so a long list never takes long to appear. */
const STAGGERED = 8;

function AlertRow({
  alert,
  opening,
  market,
  now,
  failure,
  actions,
  delisted,
}: {
  alert: Alert;
  /** Its place when the list opened, or null if it arrived later. */
  opening: number | null;
  market: Instrument | undefined;
  now: number;
  failure: string | undefined;
  actions: RowActions;
  /** Its market is delisted: restarting, editing and copying are off, deleting stays. */
  delisted: boolean;
}) {
  const reduced = useReducedMotion();
  const [restarting, setRestarting] = useState(false);
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );
  const title = marketTitle(alert.instrument, market);
  const stopped = alert.status !== "active";
  const restartRow = async () => {
    setRestarting(true);
    await actions.restart(alert);
    if (mounted.current) setRestarting(false);
  };
  const delay =
    opening === null || reduced ? 0 : Math.min(opening, STAGGERED) * motionTokens.stagger.item;
  const fade: Transition = {
    duration: motionTokens.duration.standard,
    ease: [...motionTokens.ease.enter],
    delay,
  };

  return (
    // The item clips while its height opens or closes; the row inside keeps its padding.
    <motion.li
      className={styles.item}
      initial={
        reduced
          ? { opacity: 0 }
          : opening === null
            ? { opacity: 0, height: 0 }
            : { opacity: 0, y: 8 }
      }
      animate={{ opacity: 1, y: 0, height: "auto" }}
      exit={
        reduced
          ? { opacity: 0, transition: { duration: motionTokens.duration.fast } }
          : {
              opacity: 0,
              height: 0,
              transition: {
                height: motionTokens.spring.smooth,
                opacity: {
                  duration: motionTokens.duration.fast,
                  ease: [...motionTokens.ease.standard],
                },
              },
            }
      }
      transition={{ height: motionTokens.spring.smooth, opacity: fade, y: fade }}
    >
      <HoverCard
        side="left"
        content={<AlertDetails alert={alert} market={market} />}
        className={styles.detailsCard}
      >
        <div className={styles.row} data-status={alert.status}>
          <MarketLogo base={marketBase(alert.instrument, market)} />
          <div className={styles.rowMain}>
            <div className={styles.rowTitle}>
              <span className={styles.market}>{title}</span>
              {alert.metric !== "price" && (
                <span className={styles.metric}>{METRIC_LABELS[alert.metric]}</span>
              )}
            </div>
            <div className={styles.condition}>{conditionText(alert, market)}</div>
            <RowStatus alert={alert} now={now} />
            {alert.message && (
              <div className={styles.message} data-sensitive>
                {alert.message}
              </div>
            )}
            {failure && (
              <div className={styles.rowError} role="alert">
                {failure}
              </div>
            )}
          </div>
          {/* The slot keeps the actions' resting width, so the delete button's confirmation opens
              over the text instead of squeezing it onto another line. */}
          <div className={styles.rowActionsSlot} style={{ "--actions": stopped ? 4 : 3 }}>
            <div className={styles.rowActions}>
              {stopped && (
                <Tooltip content={delisted ? DELISTED_ROW_HELP : "Restart"} side="bottom">
                  <button
                    type="button"
                    className={styles.iconButton}
                    aria-label={`Restart alert on ${title}`}
                    aria-busy={restarting || undefined}
                    aria-disabled={delisted || undefined}
                    disabled={restarting}
                    onClick={delisted ? undefined : () => void restartRow()}
                  >
                    <Icon icon={Recycle03Icon} />
                  </button>
                </Tooltip>
              )}
              <Tooltip content={delisted ? DELISTED_ROW_HELP : "Edit"} side="bottom">
                <button
                  type="button"
                  className={styles.iconButton}
                  aria-label={`Edit alert on ${title}`}
                  aria-disabled={delisted || undefined}
                  onClick={delisted ? undefined : () => actions.edit(alert)}
                >
                  <Icon icon={PencilEdit02Icon} />
                </button>
              </Tooltip>
              <Tooltip content={delisted ? DELISTED_ROW_HELP : "Copy"} side="bottom">
                <button
                  type="button"
                  className={styles.iconButton}
                  aria-label={`Copy alert on ${title}`}
                  aria-disabled={delisted || undefined}
                  onClick={delisted ? undefined : () => actions.copy(alert)}
                >
                  <Icon icon={Copy01Icon} />
                </button>
              </Tooltip>
              <DeleteButton
                size="sm"
                variant="ghost"
                label={`Delete alert on ${title}`}
                confirmLabel="Delete alert"
                onConfirm={() => void actions.remove(alert)}
              />
            </div>
          </div>
        </div>
      </HoverCard>
    </motion.li>
  );
}
