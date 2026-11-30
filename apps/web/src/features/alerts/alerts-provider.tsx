"use client";

import {
  type Alert,
  type AlertId,
  type AlertRequest,
  type Instrument,
  type InstrumentId,
  isInstrumentList,
  type Notification,
  type NotificationId,
  type NotificationKind,
  type NotificationList,
} from "@dexera/api-client";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ToastStack,
  ToastStackProvider,
  useToastStack,
} from "@/components/arc/toast-stack/toast-stack";
import { MarketLogo } from "@/components/market-logo/market-logo";
import { leaveIfSignedOut } from "@/lib/login";
import { EMPTY_CATALOG, findMarket, isDelisted, type MarketCatalog } from "@/lib/market-format";
import { recordOf } from "@/lib/records";
import { reconnectDelay, sleep } from "@/lib/sleep";
import {
  type Controls,
  delivery,
  isFocused,
  NOTIFICATION_KINDS,
  rememberControls,
} from "@/lib/ui-preferences";
import { WEB_API } from "@/lib/web-api";
import { failureMessage, isRefused, requestFailure, retryAfter, webJson } from "@/lib/web-client";
import { alertSnapshot, newestAlert } from "./alert-state";
import {
  alertEvents,
  clearNotifications,
  createAlert,
  deleteAlert,
  deleteAlerts,
  deleteNotification,
  editAlert,
  fetchAlerts,
  fetchNotifications,
  markNotification,
  markNotifications,
  restartAlert,
  restartAlerts,
} from "./api";
import { playChime } from "./chime";
import styles from "./control-center.module.css";
import { delistingDetail, delistingTitle, mentionTitle, notificationTitle } from "./format";

/** The longest a browser timer waits. */
const MAX_TIMER_MS = 2 ** 31 - 1;
const NO_UNREAD = recordOf(NOTIFICATION_KINDS, () => 0);

export type Connection = "connecting" | "live" | "reconnecting";

/** Where the shell shows the account the panels open beside: the sidebar, or the phone top bar. */
export type Placement = "sidebar" | "topbar";

/** A panel the account menu opens, and beside which account. */
export type OpenPanel = { panel: "notifications" | "controls"; placement: Placement };

type AlertsContext = {
  /** The person's alerts, newest first; null until they load. */
  alerts: readonly Alert[] | null;
  /** Why the alerts could not load, while they cannot. */
  problem: string | null;
  connection: Connection;
  /** Newest first, of the kinds the person receives. */
  notifications: readonly Notification[];
  /** Whether the notifications have loaded; until then an empty list says nothing. */
  notificationsLoaded: boolean;
  /** Unread notifications of the kinds the person receives. */
  unread: number;
  /** What the badges show: the unread count, or 0 while a Focus session hides them. */
  badge: number;
  /** The listed markets, for names and price precision; empty until the catalog loads. */
  instruments: readonly Instrument[];
  /** A listed or delisted market, for naming alerts and notifications. */
  instrument: (id: InstrumentId) => Instrument | undefined;
  /** Whether the market is no longer listed: its alerts cannot trigger until it returns. */
  isDelisted: (id: InstrumentId) => boolean;
  create: (request: AlertRequest) => Promise<Alert>;
  edit: (alert: AlertId, request: AlertRequest) => Promise<Alert>;
  restart: (alert: AlertId) => Promise<Alert>;
  remove: (alert: AlertId) => Promise<void>;
  /** Restarts these alerts at once; running ones and ones whose expiration passed stay as they are. */
  restartAll: (alerts: AlertId[]) => Promise<void>;
  removeAll: (alerts: AlertId[]) => Promise<void>;
  markRead: (notification: NotificationId, read: boolean) => void;
  dismiss: (notification: NotificationId) => void;
  /** Marks every notification of the kinds the person receives read; others stay as they are. */
  markAllRead: () => void;
  /** Deletes the read notifications of the kinds the person receives. */
  clearRead: () => void;
  /** The panel open beside the account, if any; the shell renders one account per placement. */
  openPanel: OpenPanel | null;
  setOpenPanel: (panel: OpenPanel | null) => void;
  controls: Controls;
  /** Whether a Focus session runs now; turns false the moment it ends. */
  focused: boolean;
  setControls: (update: (current: Controls) => Controls) => void;
};

const Context = createContext<AlertsContext | null>(null);

/** The person's alerts and notifications, and how they are told; inside `AlertsProvider`. */
export function useAlerts(): AlertsContext {
  const context = useContext(Context);
  if (!context) throw new Error("Render alerts inside <AlertsProvider>.");
  return context;
}

/**
 * Keeps the person's alerts and notifications (alert triggers and chat mentions) current from
 * the alert stream (which also evaluates their alerts) on every dashboard page, and tells them
 * when one arrives with a toast and the chime, as the control center allows: kinds turned off
 * show nowhere, a pause holds toasts and the chime, a Focus session hides everything down to the
 * badges until it ends, and Streaming keeps private details out of toasts and blurs those marked
 * `data-sensitive` on the page.
 */
export function AlertsProvider({
  initialControls,
  children,
}: {
  /** From the controls cookie, so the first render matches the browser. */
  initialControls: Controls;
  children: ReactNode;
}) {
  return (
    <ToastStackProvider duration={6000}>
      <AlertsRuntime initialControls={initialControls}>{children}</AlertsRuntime>
      <ToastStack label="Notifications" />
    </ToastStackProvider>
  );
}

function AlertsRuntime({
  initialControls,
  children,
}: {
  initialControls: Controls;
  children: ReactNode;
}) {
  const { toast } = useToastStack();
  const [alerts, setAlerts] = useState<readonly Alert[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [connection, setConnection] = useState<Connection>("connecting");
  const [notifications, setNotifications] = useState<readonly Notification[]>([]);
  const [notificationsLoaded, setNotificationsLoaded] = useState(false);
  /** Unread notifications of each kind older than the loaded page. */
  const [unreadBeyond, setUnreadBeyond] = useState(NO_UNREAD);
  const [catalog, setCatalog] = useState<MarketCatalog>(EMPTY_CATALOG);
  const [openPanel, setOpenPanel] = useState<OpenPanel | null>(null);
  const [controls, setControlsState] = useState(initialControls);

  // The stream reads these when a notification arrives, without restarting.
  const latest = useRef({ controls, catalog });
  latest.current = { controls, catalog };

  const instruments = catalog.instruments;
  const instrument = useCallback((id: InstrumentId) => findMarket(catalog, id), [catalog]);
  const marketDelisted = useCallback((id: InstrumentId) => isDelisted(catalog, id), [catalog]);

  const setControls = useCallback((update: (current: Controls) => Controls) => {
    setControlsState((current) => {
      const next = update(current);
      rememberControls(next);
      return next;
    });
  }, []);

  const announce = useCallback(
    (notification: Notification) => {
      const { controls, catalog } = latest.current;
      const how = delivery(controls, notification.kind, Date.now());
      if (how.chime) playChime(controls.volume);
      if (!how.toast) return;
      let title: string;
      let description: string | undefined;
      let icon: ReactNode;
      if (notification.kind === "alert") {
        const market = findMarket(catalog, notification.instrument);
        icon = <MarketLogo market={notification.instrument} />;
        title = notificationTitle(notification, market);
        // The person's own message, if any; while streaming, nothing under the title.
        description = controls.streaming ? undefined : (notification.message ?? undefined);
      } else if (notification.kind === "delisting") {
        const market = findMarket(catalog, notification.instrument);
        icon = <MarketLogo market={notification.instrument} />;
        title = delistingTitle(notification);
        // Which alert it holds back: the alert's definition, which streaming keeps private.
        description = controls.streaming ? undefined : delistingDetail(notification, market);
      } else {
        // While streaming, neither the room nor what was said.
        title = controls.streaming
          ? `${notification.author.name} mentioned you`
          : mentionTitle(notification);
        description = controls.streaming ? undefined : notification.excerpt;
      }
      toast({
        id: `notification-${notification.id}`,
        type: "info",
        title,
        ...(description ? { description } : {}),
        ...(icon ? { icon } : {}),
      });
    },
    [toast],
  );

  const showNotifications = useCallback((page: NotificationList) => {
    setNotifications(page.notifications);
    setNotificationsLoaded(true);
    setUnreadBeyond(
      recordOf(NOTIFICATION_KINDS, (kind) =>
        Math.max(
          0,
          page.unread[kind] -
            page.notifications.filter((item) => item.kind === kind && !item.read).length,
        ),
      ),
    );
  }, []);

  // Alerts, notifications and the catalog load at once; the stream then keeps them current
  // from the newest notification, reconnecting with jittered backoff.
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const run = async () => {
      let loaded = false;
      // The newest notification sent so far, once there is one.
      let cursor: NotificationId | undefined;
      let failures = 0;
      // Names and precision only; without the catalog, alerts read with their ids.
      void webJson(WEB_API.marketInstruments, isInstrumentList, { signal })
        .then(setCatalog)
        .catch(() => undefined);
      while (!signal.aborted) {
        let wait = 0;
        try {
          if (!loaded) {
            const [list, page] = await Promise.all([
              fetchAlerts(signal),
              fetchNotifications(signal),
            ]);
            setAlerts(list.alerts);
            showNotifications(page);
            setProblem(null);
            cursor = page.notifications[0]?.id;
            loaded = true;
          }
          setConnection(failures === 0 ? "connecting" : "reconnecting");
          let received = false;
          for await (const event of alertEvents(cursor, signal)) {
            received = true;
            failures = 0;
            setConnection("live");
            setProblem(null);
            if (event.type === "alerts") {
              setAlerts((current) => alertSnapshot(current, event.alerts));
            } else if (event.type === "notification") {
              const notification = event.notification;
              cursor = Math.max(cursor ?? notification.id, notification.id);
              setNotifications((current) =>
                current.some((item) => item.id === notification.id)
                  ? current
                  : [notification, ...current],
              );
              announce(notification);
            } else if (event.type === "error") {
              throw requestFailure(event.error, 503);
            }
          }
          // A stream that ends without a single event is failing, not finishing.
          if (!received) failures += 1;
        } catch (error) {
          if (signal.aborted) return;
          if (leaveIfSignedOut(error)) return;
          // Without market data the stream is refused but the list may still load; say why.
          setProblem(failureMessage(error, "Alerts are unavailable right now. Try again later."));
          if (isRefused(error) && !loaded) return;
          failures += 1;
          wait = retryAfter(error);
        }
        if (signal.aborted) return;
        setConnection("reconnecting");
        // A stream that ended normally (its time limit) reconnects after half a second.
        await sleep(reconnectDelay(failures, 500, wait), signal);
      }
    };
    void run();
    return () => controller.abort();
  }, [announce, showNotifications]);

  const upsert = useCallback((alert: Alert) => {
    setAlerts((current) => {
      const list = current ?? [];
      return list.some((item) => item.id === alert.id)
        ? list.map((item) => (item.id === alert.id ? newestAlert(item, alert) : item))
        : [alert, ...list];
    });
    return alert;
  }, []);

  const create = useCallback(
    async (request: AlertRequest) => upsert(await createAlert(request)),
    [upsert],
  );
  const edit = useCallback(
    async (alert: AlertId, request: AlertRequest) => upsert(await editAlert(alert, request)),
    [upsert],
  );
  const restart = useCallback(
    async (alert: AlertId) => upsert(await restartAlert(alert)),
    [upsert],
  );
  const restartAll = useCallback(async (ids: AlertId[]) => {
    const { alerts: restarted } = await restartAlerts(ids);
    const byId = new Map(restarted.map((alert) => [alert.id, alert]));
    setAlerts(
      (current) => current?.map((item) => newestAlert(item, byId.get(item.id) ?? item)) ?? current,
    );
  }, []);
  const removeAll = useCallback(async (ids: AlertId[]) => {
    await deleteAlerts(ids);
    const gone = new Set(ids);
    setAlerts((current) => current?.filter((item) => !gone.has(item.id)) ?? current);
  }, []);
  const remove = useCallback(async (alert: AlertId) => {
    try {
      await deleteAlert(alert);
    } catch (error) {
      // Gone already, from another tab: the outcome the person asked for.
      if (!(isRefused(error) && error.status === 404)) throw error;
    }
    setAlerts((current) => current?.filter((item) => item.id !== alert) ?? current);
  }, []);

  // Notification changes show at once. A failure says so once, however many fail together, and the
  // list goes back to what is stored.
  const unsaved = useRef(false);
  const save = useCallback(
    async (change: Promise<void>) => {
      try {
        await change;
      } catch (error) {
        if (leaveIfSignedOut(error) || unsaved.current) return;
        unsaved.current = true;
        toast({
          id: "notifications-unsaved",
          type: "error",
          title: failureMessage(error, "Your notifications weren't updated."),
        });
        try {
          showNotifications(await fetchNotifications());
        } catch {
          // The list loads again with the page.
        } finally {
          unsaved.current = false;
        }
      }
    },
    [toast, showNotifications],
  );
  const markRead = useCallback(
    (notification: NotificationId, read: boolean) => {
      setNotifications((current) =>
        current.map((item) => (item.id === notification ? { ...item, read } : item)),
      );
      void save(markNotification(notification, read));
    },
    [save],
  );
  const dismiss = useCallback(
    (notification: NotificationId) => {
      setNotifications((current) => current.filter((item) => item.id !== notification));
      void save(deleteNotification(notification));
    },
    [save],
  );
  // Acting on all touches only the kinds the person receives: ones turned off keep their state.
  const receivedKinds = useMemo<NotificationKind[]>(
    () => NOTIFICATION_KINDS.filter((kind) => controls.kinds[kind]),
    [controls.kinds],
  );
  const markAllRead = useCallback(() => {
    if (receivedKinds.length === 0) return;
    const of = (item: Notification) => receivedKinds.includes(item.kind);
    setNotifications((current) =>
      current.map((item) => (of(item) ? { ...item, read: true } : item)),
    );
    setUnreadBeyond((current) =>
      recordOf(NOTIFICATION_KINDS, (kind) => (receivedKinds.includes(kind) ? 0 : current[kind])),
    );
    void save(markNotifications(receivedKinds, true));
  }, [receivedKinds, save]);
  const clearRead = useCallback(() => {
    if (receivedKinds.length === 0) return;
    setNotifications((current) =>
      current.filter((item) => !(item.read && receivedKinds.includes(item.kind))),
    );
    void save(clearNotifications(receivedKinds));
  }, [receivedKinds, save]);

  // Focus ends on time, so the badges come back the moment it does.
  const [, setFocusEnded] = useState(0);
  const until = controls.focus?.until;
  useEffect(() => {
    if (until === undefined || until <= Date.now()) return;
    const timer = window.setTimeout(
      () => setFocusEnded(Date.now()),
      Math.min(MAX_TIMER_MS, until - Date.now() + 50),
    );
    return () => window.clearTimeout(timer);
  }, [until]);
  const focused = isFocused(controls, Date.now());

  // Streaming marks the whole document, so content in portals (menus, popovers) blurs too.
  useEffect(() => {
    const root = document.documentElement;
    if (controls.streaming) root.dataset.streaming = "";
    else delete root.dataset.streaming;
    return () => {
      delete root.dataset.streaming;
    };
  }, [controls.streaming]);

  const received = useMemo(
    () => notifications.filter((item) => controls.kinds[item.kind]),
    [notifications, controls.kinds],
  );
  const unread =
    received.filter((item) => !item.read).length +
    NOTIFICATION_KINDS.reduce(
      (sum, kind) => sum + (controls.kinds[kind] ? unreadBeyond[kind] : 0),
      0,
    );
  const badge = focused ? 0 : unread;

  const value = useMemo<AlertsContext>(
    () => ({
      alerts,
      problem,
      connection,
      notifications: received,
      // Alerts and notifications load together.
      notificationsLoaded,
      unread,
      badge,
      instruments,
      instrument,
      isDelisted: marketDelisted,
      create,
      edit,
      restart,
      remove,
      restartAll,
      removeAll,
      markRead,
      dismiss,
      markAllRead,
      clearRead,
      openPanel,
      setOpenPanel,
      controls,
      focused,
      setControls,
    }),
    [
      alerts,
      problem,
      connection,
      received,
      unread,
      badge,
      instruments,
      instrument,
      marketDelisted,
      create,
      edit,
      restart,
      remove,
      restartAll,
      removeAll,
      markRead,
      dismiss,
      markAllRead,
      clearRead,
      openPanel,
      controls,
      focused,
      setControls,
    ],
  );

  return (
    <Context.Provider value={value}>
      {/* Rendered on the server too, so nothing private shows before the document is marked. */}
      <div className={styles.contents} data-streaming={controls.streaming || undefined}>
        {children}
      </div>
    </Context.Provider>
  );
}
