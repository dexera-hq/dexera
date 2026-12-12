import type {
  Account,
  AccountAvatar,
  AccountId,
  Alert,
  AlertChanges,
  AlertId,
  AlertList,
  AlertNotification,
  AlertRequest,
  AlertSelection,
  ArticleId,
  AssistantEvent,
  AssistantRequest,
  AuditLog,
  AvatarId,
  AvatarType,
  AvatarUpload,
  BlockList,
  CalendarPage,
  CandleSeries,
  CategorySet,
  ChatRoom,
  CotMarket,
  CreateRoomRequest,
  DelistingNotification,
  EconomicEventHistory,
  EmailCodeAccepted,
  EmailCodeRequest,
  ErrorBody,
  ErrorResponse,
  FundingHistory,
  FundingOverview,
  HealthResponse,
  InstrumentId,
  InstrumentList,
  Interval,
  JoinRoomRequest,
  MarketEvent,
  MarketSeasonality,
  MarketSet,
  MentionNotification,
  MessageId,
  MessageRemoval,
  NewsArticle,
  NewsCursor,
  NewsOverview,
  NewsPage,
  Notification,
  NotificationId,
  NotificationKinds,
  NotificationKindsUpdate,
  NotificationList,
  NotificationUpdate,
  OutlookOverview,
  PasswordChangeRequest,
  PasswordResetRequest,
  PasswordSessionRequest,
  PasswordStatus,
  PlatformActionRequest,
  PlatformPerson,
  PortfolioSnapshot,
  PositioningHistory,
  PositioningOverview,
  Reaction,
  RegistrationRequest,
  Report,
  ReportActionRequest,
  ReportDetail,
  ReportId,
  ReportPage,
  ReportRequest,
  RoomActionRequest,
  RoomDirectory,
  RoomEvent,
  RoomId,
  RoomMessage,
  RoomMessageEdit,
  RoomMessagePage,
  RoomMessageRequest,
  RoomPeople,
  RoomPerson,
  SessionCreated,
  SessionRequest,
  SessionResponse,
  SessionToken,
  Staff,
  Username,
  UsernameChange,
  WaitlistRequest,
  Wallet,
  WalletChallenge,
  WalletChallengeRequest,
  WalletId,
  WalletLinkRequest,
  WalletList,
  WalletRename,
  WalletSync,
  WatchlistEvent,
  WatchlistQuotes,
  Watchlists,
} from "./generated/contract";
import { API_ENUMS } from "./generated/contract";
import type { operations, paths } from "./generated/openapi";
import {
  validateAccount,
  validateAccountAvatar,
  validateAccountId,
  validateAlert,
  validateAlertChanges,
  validateAlertId,
  validateAlertList,
  validateAlertNotification,
  validateAlertRequest,
  validateAlertSelection,
  validateArticleId,
  validateAssistantEvent,
  validateAssistantRequest,
  validateAuditLog,
  validateAvatarId,
  validateAvatarUpload,
  validateBlockList,
  validateCalendarPage,
  validateCandleSeries,
  validateCategorySet,
  validateChatRoom,
  validateCreateRoomRequest,
  validateDelistingNotification,
  validateEconomicEventHistory,
  validateEmailCodeAccepted,
  validateEmailCodeRequest,
  validateErrorResponse,
  validateFundingHistory,
  validateFundingOverview,
  validateHealthResponse,
  validateInstrumentId,
  validateInstrumentList,
  validateJoinRoomRequest,
  validateMarketEvent,
  validateMarketSeasonality,
  validateMarketSet,
  validateMentionNotification,
  validateMessageRemoval,
  validateNewsArticle,
  validateNewsCursor,
  validateNewsOverview,
  validateNewsPage,
  validateNotification,
  validateNotificationKinds,
  validateNotificationKindsUpdate,
  validateNotificationList,
  validateNotificationUpdate,
  validateOutlookOverview,
  validatePasswordChangeRequest,
  validatePasswordResetRequest,
  validatePasswordSessionRequest,
  validatePasswordStatus,
  validatePlatformActionRequest,
  validatePlatformPerson,
  validatePortfolioSnapshot,
  validatePositioningHistory,
  validatePositioningOverview,
  validateRegistrationRequest,
  validateReport,
  validateReportActionRequest,
  validateReportDetail,
  validateReportPage,
  validateReportRequest,
  validateRoomActionRequest,
  validateRoomDirectory,
  validateRoomEvent,
  validateRoomId,
  validateRoomMessage,
  validateRoomMessageEdit,
  validateRoomMessagePage,
  validateRoomMessageRequest,
  validateRoomPeople,
  validateRoomPerson,
  validateSessionCreated,
  validateSessionRequest,
  validateSessionResponse,
  validateSessionToken,
  validateStaff,
  validateUsername,
  validateUsernameChange,
  validateWaitlistRequest,
  validateWallet,
  validateWalletChallenge,
  validateWalletChallengeRequest,
  validateWalletId,
  validateWalletLinkRequest,
  validateWalletList,
  validateWalletRename,
  validateWalletSync,
  validateWatchlistEvent,
  validateWatchlists,
} from "./generated/validators.js";

export * from "./generated/contract";

export const isWatchlists: (value: unknown) => value is Watchlists = validateWatchlists;

export const isWatchlistEvent: (value: unknown) => value is WatchlistEvent = validateWatchlistEvent;

export async function getWatchlists(
  transport: ApiTransport,
  token: SessionToken,
  options: RequestOptions = {},
): Promise<ApiResult<Watchlists>> {
  return result(
    await send(transport, "GET", "/v1/watchlists", { ...options, headers: bearer(token) }),
    200 satisfies Status<"get_watchlists">,
    isWatchlists,
    "watchlists",
  );
}

export async function putWatchlists(
  transport: ApiTransport,
  token: SessionToken,
  body: Watchlists,
  options: RequestOptions = {},
): Promise<ApiResult<Watchlists>> {
  return result(
    await send(transport, "PUT", "/v1/watchlists", { ...options, headers: bearer(token), body }),
    200 satisfies Status<"put_watchlists">,
    isWatchlists,
    "watchlists",
  );
}

export type WatchlistStreamQuery = QueryOf<"watchlist_stream">;

/** A saved list's prices; read them with `readEventStream(body, isWatchlistEvent)`. */
export function openWatchlistStream(
  transport: ApiTransport,
  token: SessionToken,
  query: WatchlistStreamQuery,
  options: RequestOptions = {},
): Promise<ApiResult<ReadableStream<Uint8Array>>> {
  return openStream(transport, "GET", "/v1/watchlists/stream", {
    ...options,
    headers: bearer(token),
    query,
  });
}

/** Every candle interval the API accepts, shortest first. */
export const INTERVALS = API_ENUMS.Interval;

/** Every reaction people can add under a chat message, in the order pickers offer them. */
export const REACTIONS = API_ENUMS.Reaction;

/** The values an alert can watch, the conditions it fires on and how often it fires. */
export const ALERT_METRICS = API_ENUMS.AlertMetric;
export const ALERT_CONDITIONS = API_ENUMS.AlertCondition;
export const ALERT_FREQUENCIES = API_ENUMS.AlertFrequency;

/** Dexera's news categories, in the contract's order. */
export const NEWS_CATEGORIES = API_ENUMS.NewsCategory;

/** The API reads the visitor's IP address from this header on every request, for rate limits. */
const CLIENT_HEADER = "x-dexera-client" satisfies keyof NonNullable<
  operations["request_code"]["parameters"]["header"]
>;

/** A status the operation documents. */
type Status<Operation extends keyof operations> = keyof operations[Operation]["responses"] & number;

/**
 * The operation's query parameters as the contract declares them. An optional one may also be
 * `undefined`, which leaves it out of the request.
 */
type QueryOf<
  Operation extends keyof operations,
  Query = NonNullable<operations[Operation]["parameters"]["query"]>,
> = { [Name in keyof Query]: Query[Name] | (undefined extends Query[Name] ? undefined : never) };

/**
 * How requests reach the Rust API: an HTTP origin locally, or a Cloudflare service
 * binding's `fetch` in production. `baseUrl` is then only used to build request URLs.
 */
export type ApiTransport = {
  baseUrl: string;
  /** The visitor's IP address, used only for rate limits. */
  client?: string | undefined;
  fetch?: (input: Request) => Promise<Response>;
};

export type RequestOptions = { signal?: AbortSignal | undefined };

/** The API answered with a documented error. Its message is safe to show to people. */
export type ApiFailure = { ok: false; status: number; error: ErrorBody };
export type ApiResult<T> = { ok: true; status: number; data: T } | ApiFailure;

/** Transport failures and responses that do not match the contract. */
export class ApiUnavailableError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ApiUnavailableError";
  }
}

type Guard<T> = (value: unknown) => value is T;

// Contract guards for values that cross a trust boundary outside this client.
export const isEmailCodeRequest: Guard<EmailCodeRequest> = validateEmailCodeRequest;
export const isWaitlistRequest: Guard<WaitlistRequest> = validateWaitlistRequest;
export const isSessionRequest: Guard<SessionRequest> = validateSessionRequest;
export const isRegistrationRequest: Guard<RegistrationRequest> = validateRegistrationRequest;
export const isPasswordSessionRequest: Guard<PasswordSessionRequest> =
  validatePasswordSessionRequest;
export const isPasswordResetRequest: Guard<PasswordResetRequest> = validatePasswordResetRequest;
export const isSessionResponse: Guard<SessionResponse> = validateSessionResponse;
export const isSessionToken: Guard<SessionToken> = validateSessionToken;
export const isEmailCodeAccepted: Guard<EmailCodeAccepted> = validateEmailCodeAccepted;
export const isErrorResponse: Guard<ErrorResponse> = validateErrorResponse;
export const isInstrumentId: Guard<InstrumentId> = validateInstrumentId;
export const isAssistantRequest: Guard<AssistantRequest> = validateAssistantRequest;
export const isPortfolioSnapshot: Guard<PortfolioSnapshot> = validatePortfolioSnapshot;
export const isArticleId: Guard<ArticleId> = validateArticleId;
export const isNewsArticle: Guard<NewsArticle> = validateNewsArticle;
export const isNewsCursor: Guard<NewsCursor> = validateNewsCursor;
export const isNewsOverview: Guard<NewsOverview> = validateNewsOverview;
export const isNewsPage: Guard<NewsPage> = validateNewsPage;
export const isCategorySet: Guard<CategorySet> = validateCategorySet;
export const isMarketSet: Guard<MarketSet> = validateMarketSet;
export const isPositioningOverview: Guard<PositioningOverview> = validatePositioningOverview;
export const isPositioningHistory: Guard<PositioningHistory> = validatePositioningHistory;
export const isMarketSeasonality: Guard<MarketSeasonality> = validateMarketSeasonality;
export const isFundingOverview: Guard<FundingOverview> = validateFundingOverview;
export const isFundingHistory: Guard<FundingHistory> = validateFundingHistory;
export const isCalendarPage: Guard<CalendarPage> = validateCalendarPage;
export const isEconomicEventHistory: Guard<EconomicEventHistory> = validateEconomicEventHistory;
export const isOutlookOverview: Guard<OutlookOverview> = validateOutlookOverview;
export const isMarketEvent: Guard<MarketEvent> = validateMarketEvent;
export const isAssistantEvent: Guard<AssistantEvent> = validateAssistantEvent;
export const isInstrumentList: Guard<InstrumentList> = validateInstrumentList;
export const isCandleSeries: Guard<CandleSeries> = validateCandleSeries;
export const isHealthResponse: Guard<HealthResponse> = validateHealthResponse;
export const isRoomId: Guard<RoomId> = validateRoomId;
export const isAvatarId: Guard<AvatarId> = validateAvatarId;
export const isAvatarUpload: Guard<AvatarUpload> = validateAvatarUpload;
export const isAccount: Guard<Account> = validateAccount;
export const isUsername: Guard<Username> = validateUsername;
export const isUsernameChange: Guard<UsernameChange> = validateUsernameChange;
export const isPasswordChangeRequest: Guard<PasswordChangeRequest> = validatePasswordChangeRequest;
export const isPasswordStatus: Guard<PasswordStatus> = validatePasswordStatus;
export const isAccountAvatar: Guard<AccountAvatar> = validateAccountAvatar;
export const isCreateRoomRequest: Guard<CreateRoomRequest> = validateCreateRoomRequest;
export const isWallet: Guard<Wallet> = validateWallet;
export const isWalletChallenge: Guard<WalletChallenge> = validateWalletChallenge;
export const isWalletChallengeRequest: Guard<WalletChallengeRequest> =
  validateWalletChallengeRequest;
export const isWalletId: Guard<WalletId> = validateWalletId;
export const isWalletLinkRequest: Guard<WalletLinkRequest> = validateWalletLinkRequest;
export const isWalletList: Guard<WalletList> = validateWalletList;
export const isWalletRename: Guard<WalletRename> = validateWalletRename;
export const isWalletSync: Guard<WalletSync> = validateWalletSync;
export const isAlertId: Guard<AlertId> = validateAlertId;
export const isAlertRequest: Guard<AlertRequest> = validateAlertRequest;
export const isAlertSelection: Guard<AlertSelection> = validateAlertSelection;
export const isAlert: Guard<Alert> = validateAlert;
export const isAlertList: Guard<AlertList> = validateAlertList;
export const isAlertChanges: Guard<AlertChanges> = validateAlertChanges;
export const isNotification: Guard<Notification> = validateNotification;
export const isAlertNotification: Guard<AlertNotification> = validateAlertNotification;
export const isMentionNotification: Guard<MentionNotification> = validateMentionNotification;
export const isDelistingNotification: Guard<DelistingNotification> = validateDelistingNotification;
export const isNotificationList: Guard<NotificationList> = validateNotificationList;
export const isNotificationUpdate: Guard<NotificationUpdate> = validateNotificationUpdate;
export const isNotificationKinds: Guard<NotificationKinds> = validateNotificationKinds;
export const isNotificationKindsUpdate: Guard<NotificationKindsUpdate> =
  validateNotificationKindsUpdate;
export const isJoinRoomRequest: Guard<JoinRoomRequest> = validateJoinRoomRequest;
export const isRoomMessageRequest: Guard<RoomMessageRequest> = validateRoomMessageRequest;
export const isRoomMessageEdit: Guard<RoomMessageEdit> = validateRoomMessageEdit;
export const isRoomDirectory: Guard<RoomDirectory> = validateRoomDirectory;
export const isChatRoom: Guard<ChatRoom> = validateChatRoom;
export const isRoomMessagePage: Guard<RoomMessagePage> = validateRoomMessagePage;
export const isRoomMessage: Guard<RoomMessage> = validateRoomMessage;
export const isRoomEvent: Guard<RoomEvent> = validateRoomEvent;
export const isAccountId: Guard<AccountId> = validateAccountId;
export const isAuditLog: Guard<AuditLog> = validateAuditLog;
export const isBlockList: Guard<BlockList> = validateBlockList;
export const isMessageRemoval: Guard<MessageRemoval> = validateMessageRemoval;
export const isPlatformActionRequest: Guard<PlatformActionRequest> = validatePlatformActionRequest;
export const isPlatformPerson: Guard<PlatformPerson> = validatePlatformPerson;
export const isReport: Guard<Report> = validateReport;
export const isReportActionRequest: Guard<ReportActionRequest> = validateReportActionRequest;
export const isReportDetail: Guard<ReportDetail> = validateReportDetail;
export const isReportPage: Guard<ReportPage> = validateReportPage;
export const isReportRequest: Guard<ReportRequest> = validateReportRequest;
export const isRoomActionRequest: Guard<RoomActionRequest> = validateRoomActionRequest;
export const isRoomPeople: Guard<RoomPeople> = validateRoomPeople;
export const isRoomPerson: Guard<RoomPerson> = validateRoomPerson;
export const isStaff: Guard<Staff> = validateStaff;

/** Whether `value` is one of `values`, such as a member of one of the contract's enums. */
export function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return values.some((member) => member === value);
}

export function isInterval(value: unknown): value is Interval {
  return isOneOf(INTERVALS, value);
}

function parse<T>(guard: Guard<T>, value: unknown, name: string): T {
  if (!guard(value)) throw new ApiUnavailableError(`The API returned an invalid ${name}.`);
  return value;
}

export function parseHealthResponse(value: unknown): HealthResponse {
  return parse(isHealthResponse, value, "health response");
}

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export type Query = Record<string, string | number | boolean | undefined>;

/** `query` as URL search parameters; parameters that are `undefined` are left out. */
export function queryParams(query: Query): URLSearchParams {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined) params.set(name, String(value));
  }
  return params;
}

/**
 * Aborts when `signal` does or after `timeoutMs`, whichever comes first. A null timeout leaves
 * `signal` alone, for requests such as streams that must outlive any fixed bound.
 */
export function withTimeout(
  signal: AbortSignal | undefined,
  timeoutMs: number | null,
): AbortSignal | undefined {
  if (timeoutMs === null) return signal;
  const timeout = AbortSignal.timeout(timeoutMs);
  if (!signal) return timeout;
  const bounded = AbortSignal.any([signal, timeout]);
  timeouts.set(bounded, timeout);
  return bounded;
}

/**
 * Keeps a bounded signal's timeout alive as long as the signal itself. `AbortSignal.any` holds
 * its sources weakly, and Node's timer holds the timeout weakly too, so without a listener a
 * garbage collection would take the timeout and the signal would never abort.
 */
const timeouts = new WeakMap<AbortSignal, AbortSignal>();

/** How long a request may take, body included, unless the caller sets its own bound. */
const REQUEST_TIMEOUT_MS = 10_000;

/** The contract's path with each `{name}` replaced by its encoded parameter. */
export function fillPath(path: keyof paths, params: Record<string, string> = {}): string {
  return path.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = params[name];
    if (value === undefined) throw new Error(`Missing path parameter ${name}.`);
    return encodeURIComponent(value);
  });
}

async function send(
  transport: ApiTransport,
  method: Method,
  path: keyof paths,
  {
    signal,
    timeoutMs = REQUEST_TIMEOUT_MS,
    headers = {},
    body,
    query = {},
    params,
    accept = "application/json",
  }: RequestOptions & {
    timeoutMs?: number | null;
    headers?: Record<string, string>;
    body?: unknown;
    query?: Query;
    /** Values for the path's `{name}` segments. */
    params?: Record<string, string>;
    accept?: string;
  },
): Promise<Response> {
  const url = new URL(fillPath(path, params), transport.baseUrl);
  url.search = queryParams(query).toString();
  const request = new Request(url, {
    method,
    cache: "no-store",
    signal: withTimeout(signal, timeoutMs) ?? null,
    headers: {
      Accept: accept,
      ...(transport.client ? { [CLIENT_HEADER]: transport.client } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  try {
    return await (transport.fetch ?? fetch)(request);
  } catch (error) {
    throw new ApiUnavailableError("The API could not be reached.", { cause: error });
  }
}

const bearer = (token: SessionToken) => ({ Authorization: `Bearer ${token}` });

async function json(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch (error) {
    throw new ApiUnavailableError("The API returned a body that is not JSON.", { cause: error });
  }
}

async function result<T>(
  response: Response,
  expected: number,
  guard: Guard<T>,
  name: string,
): Promise<ApiResult<T>> {
  const body = response.status === 204 ? undefined : await json(response);
  if (response.status === expected) {
    return { ok: true, status: response.status, data: parse(guard, body, name) };
  }
  if (isErrorResponse(body)) {
    return { ok: false, status: response.status, error: body.error };
  }
  throw new ApiUnavailableError(`The API request failed (${response.status}).`);
}

/** `/readyz` also checks configuration and the database; `/healthz` checks liveness only. */
export async function getHealth(
  transport: ApiTransport,
  { path = "/healthz", signal }: RequestOptions & { path?: "/healthz" | "/readyz" } = {},
): Promise<HealthResponse> {
  const response = await send(transport, "GET", path, { signal, timeoutMs: 3_000 });
  if (!response.ok) {
    throw new ApiUnavailableError(`API health request failed (${response.status}).`);
  }
  return parseHealthResponse(await json(response));
}

/**
 * Emails a code to sign in, or to confirm a sign up (with `username`, which is checked first).
 */
export async function requestEmailCode(
  transport: ApiTransport,
  body: EmailCodeRequest,
  options: RequestOptions = {},
): Promise<ApiResult<EmailCodeAccepted>> {
  const response = await send(transport, "POST", "/v1/auth/email-codes", {
    ...options,
    body,
  });
  return result(
    response,
    202 satisfies Status<"request_code">,
    validateEmailCodeAccepted,
    "code response",
  );
}

export async function createSession(
  transport: ApiTransport,
  body: SessionRequest,
  options: RequestOptions = {},
): Promise<ApiResult<SessionCreated>> {
  const response = await send(transport, "POST", "/v1/auth/session", { ...options, body });
  return result(
    response,
    201 satisfies Status<"create_session">,
    validateSessionCreated,
    "session response",
  );
}

/** Signs up: the emailed code proves the address, and the account gets the username and password. */
export async function register(
  transport: ApiTransport,
  body: RegistrationRequest,
  options: RequestOptions = {},
): Promise<ApiResult<SessionCreated>> {
  const response = await send(transport, "POST", "/v1/auth/accounts", { ...options, body });
  return result(
    response,
    201 satisfies Status<"register">,
    validateSessionCreated,
    "session response",
  );
}

/** Signs in with a username or address and a password. */
export async function createPasswordSession(
  transport: ApiTransport,
  body: PasswordSessionRequest,
  options: RequestOptions = {},
): Promise<ApiResult<SessionCreated>> {
  const response = await send(transport, "POST", "/v1/auth/password-session", {
    ...options,
    body,
  });
  return result(
    response,
    201 satisfies Status<"create_password_session">,
    validateSessionCreated,
    "session response",
  );
}

/** Resets a forgotten password with an emailed code: every session ends and a new one starts. */
export async function resetPassword(
  transport: ApiTransport,
  body: PasswordResetRequest,
  options: RequestOptions = {},
): Promise<ApiResult<SessionCreated>> {
  const response = await send(transport, "POST", "/v1/auth/password-reset", { ...options, body });
  return result(
    response,
    201 satisfies Status<"reset_password">,
    validateSessionCreated,
    "session response",
  );
}

export async function getSession(
  transport: ApiTransport,
  token: SessionToken,
  options: RequestOptions = {},
): Promise<ApiResult<SessionResponse>> {
  const response = await send(transport, "GET", "/v1/auth/session", {
    ...options,
    headers: bearer(token),
  });
  return result(
    response,
    200 satisfies Status<"current_session">,
    validateSessionResponse,
    "session response",
  );
}

/** Adds an address to the waitlist. An address that is already listed gets the same answer. */
export async function joinWaitlist(
  transport: ApiTransport,
  body: WaitlistRequest,
  options: RequestOptions = {},
): Promise<ApiResult<undefined>> {
  const response = await send(transport, "POST", "/v1/waitlist", { ...options, body });
  const empty = (value: unknown): value is undefined => value === undefined;
  return result(response, 204 satisfies Status<"join_waitlist">, empty, "waitlist response");
}

export async function deleteSession(
  transport: ApiTransport,
  token: SessionToken,
  options: RequestOptions = {},
): Promise<ApiResult<undefined>> {
  const response = await send(transport, "DELETE", "/v1/auth/session", {
    ...options,
    headers: bearer(token),
  });
  const empty = (value: unknown): value is undefined => value === undefined;
  return result(response, 204 satisfies Status<"delete_session">, empty, "sign out response");
}

export async function getInstruments(
  transport: ApiTransport,
  token: SessionToken,
  options: RequestOptions = {},
): Promise<ApiResult<InstrumentList>> {
  const response = await send(transport, "GET", "/v1/market/instruments", {
    ...options,
    headers: bearer(token),
  });
  return result(
    response,
    200 satisfies Status<"list_instruments">,
    validateInstrumentList,
    "instrument list",
  );
}

export type CandleQuery = QueryOf<"candles">;

export async function getCandles(
  transport: ApiTransport,
  token: SessionToken,
  query: CandleQuery,
  options: RequestOptions = {},
): Promise<ApiResult<CandleSeries>> {
  const response = await send(transport, "GET", "/v1/market/candles", {
    ...options,
    headers: bearer(token),
    query,
  });
  return result(response, 200 satisfies Status<"candles">, validateCandleSeries, "candle series");
}

/** How long a stream may take to start answering; once it does, only `signal` ends it. */
const STREAM_CONNECT_TIMEOUT_MS = 10_000;

/**
 * Opens a server-sent event stream. Resolves with the raw body once the API answers 200 with
 * an event stream; events are validated by `readEventStream` where they are consumed.
 */
async function openStream(
  transport: ApiTransport,
  method: Method,
  path: keyof paths,
  {
    signal,
    ...options
  }: RequestOptions & {
    headers?: Record<string, string>;
    body?: unknown;
    query?: Query;
    params?: Record<string, string>;
  },
): Promise<ApiResult<ReadableStream<Uint8Array>>> {
  const connecting = new AbortController();
  const timer = setTimeout(() => connecting.abort(), STREAM_CONNECT_TIMEOUT_MS);
  let response: Response;
  try {
    response = await send(transport, method, path, {
      ...options,
      accept: "text/event-stream",
      signal: signal ? AbortSignal.any([signal, connecting.signal]) : connecting.signal,
      timeoutMs: null,
    });
  } finally {
    clearTimeout(timer);
  }
  const type = response.headers.get("content-type") ?? "";
  if (response.status === 200 && type.startsWith("text/event-stream") && response.body) {
    return { ok: true, status: 200, data: response.body };
  }
  if (response.status === 200) {
    await response.body?.cancel();
    throw new ApiUnavailableError("The API did not return an event stream.");
  }
  const body = await json(response);
  if (isErrorResponse(body)) return { ok: false, status: response.status, error: body.error };
  throw new ApiUnavailableError(`The API request failed (${response.status}).`);
}

export type StreamQuery = QueryOf<"stream">;

/** Live candle and ticker updates; read them with `readEventStream(body, isMarketEvent)`. */
export function openMarketStream(
  transport: ApiTransport,
  token: SessionToken,
  query: StreamQuery,
  options: RequestOptions = {},
): Promise<ApiResult<ReadableStream<Uint8Array>>> {
  return openStream(transport, "GET", "/v1/market/stream", {
    ...options,
    headers: bearer(token),
    query,
  });
}

/** A streamed assistant reply; read it with `readEventStream(body, isAssistantEvent)`. */
export function requestAssistantReply(
  transport: ApiTransport,
  token: SessionToken,
  body: AssistantRequest,
  options: RequestOptions = {},
): Promise<ApiResult<ReadableStream<Uint8Array>>> {
  return openStream(transport, "POST", "/v1/assistant/replies", {
    ...options,
    headers: bearer(token),
    body,
  });
}

/** Public rooms, private rooms the person is in, and the name they chat as. */
export async function getChatRooms(
  transport: ApiTransport,
  token: SessionToken,
  options: RequestOptions = {},
): Promise<ApiResult<RoomDirectory>> {
  const response = await send(transport, "GET", "/v1/chat/rooms", {
    ...options,
    headers: bearer(token),
  });
  return result(
    response,
    200 satisfies Status<"list_rooms">,
    validateRoomDirectory,
    "room directory",
  );
}

/** Creates a room; a password makes it private. */
export async function createChatRoom(
  transport: ApiTransport,
  token: SessionToken,
  body: CreateRoomRequest,
  options: RequestOptions = {},
): Promise<ApiResult<ChatRoom>> {
  const response = await send(transport, "POST", "/v1/chat/rooms", {
    ...options,
    headers: bearer(token),
    body,
  });
  return result(response, 201 satisfies Status<"create_room">, validateChatRoom, "room");
}

/** Deletes a room the person created, with its members and messages. */
export async function deleteChatRoom(
  transport: ApiTransport,
  token: SessionToken,
  room: RoomId,
  options: RequestOptions = {},
): Promise<ApiResult<undefined>> {
  const response = await send(transport, "DELETE", "/v1/chat/rooms/{room}", {
    ...options,
    headers: bearer(token),
    params: { room },
  });
  const empty = (value: unknown): value is undefined => value === undefined;
  return result(response, 204 satisfies Status<"delete_room">, empty, "room response");
}

/** Joins a room by its name and password. */
export async function joinChatRoom(
  transport: ApiTransport,
  token: SessionToken,
  body: JoinRoomRequest,
  options: RequestOptions = {},
): Promise<ApiResult<ChatRoom>> {
  const response = await send(transport, "POST", "/v1/chat/memberships", {
    ...options,
    headers: bearer(token),
    body,
  });
  return result(response, 200 satisfies Status<"join_room">, validateChatRoom, "room");
}

/** Changes the session's own username. */
export async function changeUsername(
  transport: ApiTransport,
  token: SessionToken,
  body: UsernameChange,
  options: RequestOptions = {},
): Promise<ApiResult<Account>> {
  const response = await send(transport, "PUT", "/v1/account/username", {
    ...options,
    headers: bearer(token),
    body,
  });
  return result(
    response,
    200 satisfies Status<"change_username">,
    validateAccount,
    "account response",
  );
}

/** Whether the session's account has a password. */
export async function getPasswordStatus(
  transport: ApiTransport,
  token: SessionToken,
  options: RequestOptions = {},
): Promise<ApiResult<PasswordStatus>> {
  const response = await send(transport, "GET", "/v1/account/password", {
    ...options,
    headers: bearer(token),
  });
  return result(
    response,
    200 satisfies Status<"password_status">,
    validatePasswordStatus,
    "password status",
  );
}

/** Emails the session's own address a code that proves a password change. */
export async function requestPasswordCode(
  transport: ApiTransport,
  token: SessionToken,
  options: RequestOptions = {},
): Promise<ApiResult<EmailCodeAccepted>> {
  const response = await send(transport, "POST", "/v1/account/password/email-code", {
    ...options,
    headers: bearer(token),
  });
  return result(
    response,
    202 satisfies Status<"request_password_code">,
    validateEmailCodeAccepted,
    "code response",
  );
}

/**
 * Sets or changes the session's password. Every session of the account ends, and the response
 * carries the one that replaces them.
 */
export async function changePassword(
  transport: ApiTransport,
  token: SessionToken,
  body: PasswordChangeRequest,
  options: RequestOptions = {},
): Promise<ApiResult<SessionCreated>> {
  const response = await send(transport, "PUT", "/v1/account/password", {
    ...options,
    headers: bearer(token),
    body,
  });
  return result(
    response,
    200 satisfies Status<"change_password">,
    validateSessionCreated,
    "session response",
  );
}

/** Sets the account's profile picture; the API checks its type and size. */
export async function uploadAvatar(
  transport: ApiTransport,
  token: SessionToken,
  body: AvatarUpload,
  options: RequestOptions = {},
): Promise<ApiResult<AccountAvatar>> {
  const response = await send(transport, "PUT", "/v1/account/avatar", {
    ...options,
    headers: bearer(token),
    body,
  });
  return result(
    response,
    200 satisfies Status<"upload_avatar">,
    validateAccountAvatar,
    "picture response",
  );
}

export async function deleteAvatar(
  transport: ApiTransport,
  token: SessionToken,
  options: RequestOptions = {},
): Promise<ApiResult<undefined>> {
  const response = await send(transport, "DELETE", "/v1/account/avatar", {
    ...options,
    headers: bearer(token),
  });
  const empty = (value: unknown): value is undefined => value === undefined;
  return result(response, 204 satisfies Status<"delete_avatar">, empty, "picture response");
}

/** Every image type the API accepts and serves pictures as. */
export const AVATAR_TYPES = API_ENUMS.AvatarType;

/** A profile picture's bytes and type, and the headers to serve it with. */
export type AvatarImage = { type: AvatarType; bytes: ArrayBuffer; headers: Headers };

/** Passed on with a picture or logo: caching, and the guards that keep it an image. */
const IMAGE_HEADERS = ["cache-control", "content-security-policy", "x-content-type-options"];

/** A profile picture. Anything but one of `AVATAR_TYPES` breaks the contract. */
export async function getAvatar(
  transport: ApiTransport,
  token: SessionToken,
  avatar: AvatarId,
  options: RequestOptions = {},
): Promise<ApiResult<AvatarImage>> {
  const response = await send(transport, "GET", "/v1/avatars/{avatar}", {
    ...options,
    headers: bearer(token),
    params: { avatar },
    accept: AVATAR_TYPES.join(", "),
  });
  if (response.status === (200 satisfies Status<"get_avatar">)) {
    const type = AVATAR_TYPES.find((item) => item === response.headers.get("content-type"));
    if (!type) {
      await response.body?.cancel();
      throw new ApiUnavailableError("The API returned a picture of an unknown type.");
    }
    const headers = new Headers();
    for (const name of IMAGE_HEADERS) {
      const value = response.headers.get(name);
      if (value) headers.set(name, value);
    }
    return { ok: true, status: 200, data: { type, bytes: await response.arrayBuffer(), headers } };
  }
  return result(response, 200, (_: unknown): _ is AvatarImage => false, "picture");
}

/** A market's logo: SVG text the API rebuilt, and the headers to serve it with. */
export type MarketLogoImage = { svg: string; headers: Headers };

/** A market's logo. Anything but SVG breaks the contract. */
export async function getMarketLogo(
  transport: ApiTransport,
  token: SessionToken,
  instrument: InstrumentId,
  options: RequestOptions = {},
): Promise<ApiResult<MarketLogoImage>> {
  const type = "image/svg+xml";
  const response = await send(transport, "GET", "/v1/market/logos/{instrument}", {
    ...options,
    headers: bearer(token),
    params: { instrument },
    accept: type,
  });
  if (response.status === (200 satisfies Status<"get_logo">)) {
    if (response.headers.get("content-type") !== type) {
      await response.body?.cancel();
      throw new ApiUnavailableError("The API returned a logo of an unknown type.");
    }
    const headers = new Headers();
    for (const name of IMAGE_HEADERS) {
      const value = response.headers.get(name);
      if (value) headers.set(name, value);
    }
    return { ok: true, status: 200, data: { svg: await response.text(), headers } };
  }
  return result(response, 200, (_: unknown): _ is MarketLogoImage => false, "logo");
}

export type RoomMessagesQuery = QueryOf<"room_messages">;

/** A page of the room's messages, oldest first. */
export async function getRoomMessages(
  transport: ApiTransport,
  token: SessionToken,
  room: RoomId,
  query: RoomMessagesQuery,
  options: RequestOptions = {},
): Promise<ApiResult<RoomMessagePage>> {
  const response = await send(transport, "GET", "/v1/chat/rooms/{room}/messages", {
    ...options,
    headers: bearer(token),
    params: { room },
    query,
  });
  return result(
    response,
    200 satisfies Status<"room_messages">,
    validateRoomMessagePage,
    "message page",
  );
}

export async function postRoomMessage(
  transport: ApiTransport,
  token: SessionToken,
  room: RoomId,
  body: RoomMessageRequest,
  options: RequestOptions = {},
): Promise<ApiResult<RoomMessage>> {
  const response = await send(transport, "POST", "/v1/chat/rooms/{room}/messages", {
    ...options,
    headers: bearer(token),
    params: { room },
    body,
  });
  return result(response, 201 satisfies Status<"post_message">, validateRoomMessage, "message");
}

/** Replaces the text of a message the person wrote. */
export async function editRoomMessage(
  transport: ApiTransport,
  token: SessionToken,
  room: RoomId,
  message: MessageId,
  body: RoomMessageEdit,
  options: RequestOptions = {},
): Promise<ApiResult<RoomMessage>> {
  const response = await send(transport, "PATCH", "/v1/chat/rooms/{room}/messages/{message}", {
    ...options,
    headers: bearer(token),
    params: { room, message: String(message) },
    body,
  });
  return result(response, 200 satisfies Status<"edit_message">, validateRoomMessage, "message");
}

/** Deletes a message the person wrote. */
export async function deleteRoomMessage(
  transport: ApiTransport,
  token: SessionToken,
  room: RoomId,
  message: MessageId,
  options: RequestOptions = {},
): Promise<ApiResult<undefined>> {
  const response = await send(transport, "DELETE", "/v1/chat/rooms/{room}/messages/{message}", {
    ...options,
    headers: bearer(token),
    params: { room, message: String(message) },
  });
  const empty = (value: unknown): value is undefined => value === undefined;
  return result(response, 204 satisfies Status<"delete_message">, empty, "message response");
}

/** Adds (`on`) or removes the person's reaction, and returns the message as they now see it. */
export async function setRoomReaction(
  transport: ApiTransport,
  token: SessionToken,
  room: RoomId,
  message: MessageId,
  reaction: Reaction,
  on: boolean,
  options: RequestOptions = {},
): Promise<ApiResult<RoomMessage>> {
  const response = await send(
    transport,
    on ? "PUT" : "DELETE",
    "/v1/chat/rooms/{room}/messages/{message}/reactions/{reaction}",
    {
      ...options,
      headers: bearer(token),
      params: { room, message: String(message), reaction },
    },
  );
  const ok = on
    ? (200 satisfies Status<"add_reaction">)
    : (200 satisfies Status<"remove_reaction">);
  return result(response, ok, validateRoomMessage, "message");
}

/** Shows the person typing in the room for `API_LIMITS.room_typing_seconds` (`on`), or stops. */
export async function setRoomTyping(
  transport: ApiTransport,
  token: SessionToken,
  room: RoomId,
  on: boolean,
  options: RequestOptions = {},
): Promise<ApiResult<undefined>> {
  const response = await send(transport, on ? "PUT" : "DELETE", "/v1/chat/rooms/{room}/typing", {
    ...options,
    headers: bearer(token),
    params: { room },
  });
  const empty = (value: unknown): value is undefined => value === undefined;
  const ok = on ? (204 satisfies Status<"start_typing">) : (204 satisfies Status<"stop_typing">);
  return result(response, ok, empty, "typing response");
}

export type RoomStreamQuery = QueryOf<"room_stream">;

/** A room's new messages; read them with `readEventStream(body, isRoomEvent)`. */
export function openRoomStream(
  transport: ApiTransport,
  token: SessionToken,
  room: RoomId,
  query: RoomStreamQuery,
  options: RequestOptions = {},
): Promise<ApiResult<ReadableStream<Uint8Array>>> {
  return openStream(transport, "GET", "/v1/chat/rooms/{room}/stream", {
    ...options,
    headers: bearer(token),
    params: { room },
    query,
  });
}

const nothing = (value: unknown): value is undefined => value === undefined;

/** A signed-in request, and its answer once `guard` accepts it. */
async function call<T>(
  transport: ApiTransport,
  token: SessionToken,
  [method, path, expected]: readonly [Method, keyof paths, number],
  guard: Guard<T>,
  {
    params,
    query,
    body,
    ...options
  }: RequestOptions & { params?: Record<string, string>; query?: Query; body?: unknown } = {},
): Promise<ApiResult<T>> {
  const response = await send(transport, method, path, {
    ...options,
    headers: bearer(token),
    ...(params ? { params } : {}),
    ...(query ? { query } : {}),
    ...(body === undefined ? {} : { body }),
  });
  return result(response, expected, guard, `answer to ${method} ${path}`);
}

/** Leaves the room. An owner gives it away or deletes it first. */
export const leaveChatRoom = (
  transport: ApiTransport,
  token: SessionToken,
  room: RoomId,
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    ["DELETE", "/v1/chat/rooms/{room}/membership", 204 satisfies Status<"leave_room">],
    nothing,
    { ...options, params: { room } },
  );

/** Comes back to a public room the person left. */
export const returnToChatRoom = (
  transport: ApiTransport,
  token: SessionToken,
  room: RoomId,
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    ["PUT", "/v1/chat/rooms/{room}/membership", 200 satisfies Status<"return_to_room">],
    validateChatRoom as Guard<ChatRoom>,
    { ...options, params: { room } },
  );

/** The room's people, and what the person may do to each. */
export const getRoomPeople = (
  transport: ApiTransport,
  token: SessionToken,
  room: RoomId,
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    ["GET", "/v1/chat/rooms/{room}/people", 200 satisfies Status<"room_people">],
    isRoomPeople,
    { ...options, params: { room } },
  );

export const getRoomPerson = (
  transport: ApiTransport,
  token: SessionToken,
  room: RoomId,
  person: AccountId,
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    ["GET", "/v1/chat/rooms/{room}/people/{person}", 200 satisfies Status<"room_person">],
    isRoomPerson,
    { ...options, params: { room, person } },
  );

/** Times someone out, removes or bans them, lets them back in, or changes what they are there. */
export const actInRoom = (
  transport: ApiTransport,
  token: SessionToken,
  room: RoomId,
  person: AccountId,
  body: RoomActionRequest,
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    ["POST", "/v1/chat/rooms/{room}/people/{person}/actions", 200 satisfies Status<"act_in_room">],
    isRoomPerson,
    { ...options, params: { room, person }, body },
  );

/** Deletes someone else's message, as someone who moderates the room. */
export const removeRoomMessage = (
  transport: ApiTransport,
  token: SessionToken,
  room: RoomId,
  message: MessageId,
  body: MessageRemoval,
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    [
      "POST",
      "/v1/chat/rooms/{room}/messages/{message}/removal",
      204 satisfies Status<"remove_message">,
    ],
    nothing,
    { ...options, params: { room, message: String(message) }, body },
  );

/** What was done in the room, newest first. */
export const getRoomAudit = (
  transport: ApiTransport,
  token: SessionToken,
  room: RoomId,
  query: QueryOf<"room_audit">,
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    ["GET", "/v1/chat/rooms/{room}/audit", 200 satisfies Status<"room_audit">],
    isAuditLog,
    { ...options, params: { room }, query },
  );

/** Open reports of messages in the room, for those who moderate it. */
export const getRoomReports = (
  transport: ApiTransport,
  token: SessionToken,
  room: RoomId,
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    ["GET", "/v1/chat/rooms/{room}/reports", 200 satisfies Status<"room_reports">],
    isReportPage,
    { ...options, params: { room } },
  );

/** Reports a message, a person or a room to Dexera. */
export const fileReport = (
  transport: ApiTransport,
  token: SessionToken,
  body: ReportRequest,
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    ["POST", "/v1/chat/reports", 204 satisfies Status<"file_report">],
    nothing,
    { ...options, body },
  );

/** The people the person blocked. */
export const getBlocks = (
  transport: ApiTransport,
  token: SessionToken,
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    ["GET", "/v1/chat/blocks", 200 satisfies Status<"list_blocks">],
    isBlockList,
    options,
  );

/** Blocks someone (`on`), or no longer. */
export const setBlocked = (
  transport: ApiTransport,
  token: SessionToken,
  person: AccountId,
  on: boolean,
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    [
      on ? "PUT" : "DELETE",
      "/v1/chat/blocks/{person}",
      on ? (204 satisfies Status<"block">) : (204 satisfies Status<"unblock">),
    ],
    nothing,
    { ...options, params: { person } },
  );

/** Everyone with a platform role. */
export const getStaff = (
  transport: ApiTransport,
  token: SessionToken,
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    ["GET", "/v1/moderation/staff", 200 satisfies Status<"list_staff">],
    isStaff,
    options,
  );

/** One person by their exact username, for staff. */
export const findPerson = (
  transport: ApiTransport,
  token: SessionToken,
  query: QueryOf<"find_person">,
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    ["GET", "/v1/moderation/people", 200 satisfies Status<"find_person">],
    isPlatformPerson,
    { ...options, query },
  );

/** Suspends someone from chat, ends that, or gives them a platform role. */
export const actOnPlatform = (
  transport: ApiTransport,
  token: SessionToken,
  person: AccountId,
  body: PlatformActionRequest,
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    ["POST", "/v1/moderation/people/{person}/actions", 200 satisfies Status<"act_on_platform">],
    isPlatformPerson,
    { ...options, params: { person }, body },
  );

/** What staff did, and what was done in public rooms, newest first. */
export const getPlatformAudit = (
  transport: ApiTransport,
  token: SessionToken,
  query: QueryOf<"platform_audit">,
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    ["GET", "/v1/moderation/audit", 200 satisfies Status<"platform_audit">],
    isAuditLog,
    { ...options, query },
  );

/** The staff's queue of reports, newest first. */
export const getReports = (
  transport: ApiTransport,
  token: SessionToken,
  { closed, before }: { closed: boolean; before?: ReportId | undefined },
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    ["GET", "/v1/moderation/reports", 200 satisfies Status<"list_reports">],
    isReportPage,
    { ...options, query: { closed: closed ? "true" : undefined, before } },
  );

/** One report, for staff. Opening it is recorded. */
export const getReport = (
  transport: ApiTransport,
  token: SessionToken,
  report: ReportId,
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    ["GET", "/v1/moderation/reports/{report}", 200 satisfies Status<"get_report">],
    isReportDetail,
    { ...options, params: { report: String(report) } },
  );

/** Closes a report, reopens it, or deletes the message it is about. */
export const actOnReport = (
  transport: ApiTransport,
  token: SessionToken,
  report: ReportId,
  body: ReportActionRequest,
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    ["POST", "/v1/moderation/reports/{report}/actions", 200 satisfies Status<"act_on_report">],
    isReport,
    { ...options, params: { report: String(report) }, body },
  );

/** The person's alerts, newest first. */
export async function getAlerts(
  transport: ApiTransport,
  token: SessionToken,
  options: RequestOptions = {},
): Promise<ApiResult<AlertList>> {
  const response = await send(transport, "GET", "/v1/alerts", {
    ...options,
    headers: bearer(token),
  });
  return result(response, 200 satisfies Status<"list_alerts">, validateAlertList, "alert list");
}

/** Creates an alert, armed from the side of its level the value is on now. */
export async function createAlert(
  transport: ApiTransport,
  token: SessionToken,
  body: AlertRequest,
  options: RequestOptions = {},
): Promise<ApiResult<Alert>> {
  const response = await send(transport, "POST", "/v1/alerts", {
    ...options,
    headers: bearer(token),
    body,
  });
  return result(response, 201 satisfies Status<"create_alert">, validateAlert, "alert");
}

/** Replaces an alert's definition and arms it again. */
export async function editAlert(
  transport: ApiTransport,
  token: SessionToken,
  alert: AlertId,
  body: AlertRequest,
  options: RequestOptions = {},
): Promise<ApiResult<Alert>> {
  const response = await send(transport, "PUT", "/v1/alerts/{alert}", {
    ...options,
    headers: bearer(token),
    params: { alert },
    body,
  });
  return result(response, 200 satisfies Status<"edit_alert">, validateAlert, "alert");
}

/** Restarts a triggered or expired alert; one whose expiration passed is refused. */
export async function restartAlert(
  transport: ApiTransport,
  token: SessionToken,
  alert: AlertId,
  options: RequestOptions = {},
): Promise<ApiResult<Alert>> {
  const response = await send(transport, "POST", "/v1/alerts/{alert}/restart", {
    ...options,
    headers: bearer(token),
    params: { alert },
  });
  return result(response, 200 satisfies Status<"restart_alert">, validateAlert, "alert");
}

/**
 * Restarts the listed alerts that triggered or expired, in one write; those whose expiration
 * passed stay. Returns every listed alert of the person's as it now stands, newest first.
 */
export async function restartAlerts(
  transport: ApiTransport,
  token: SessionToken,
  body: AlertSelection,
  options: RequestOptions = {},
): Promise<ApiResult<AlertList>> {
  const response = await send(transport, "POST", "/v1/alerts/restart", {
    ...options,
    headers: bearer(token),
    body,
  });
  return result(response, 200 satisfies Status<"restart_alerts">, validateAlertList, "alert list");
}

export async function deleteAlert(
  transport: ApiTransport,
  token: SessionToken,
  alert: AlertId,
  options: RequestOptions = {},
): Promise<ApiResult<undefined>> {
  const response = await send(transport, "DELETE", "/v1/alerts/{alert}", {
    ...options,
    headers: bearer(token),
    params: { alert },
  });
  const empty = (value: unknown): value is undefined => value === undefined;
  return result(response, 204 satisfies Status<"delete_alert">, empty, "alert response");
}

/** Deletes the listed alerts of the person's at once; their notifications stay. */
export async function deleteAlerts(
  transport: ApiTransport,
  token: SessionToken,
  body: AlertSelection,
  options: RequestOptions = {},
): Promise<ApiResult<undefined>> {
  const response = await send(transport, "POST", "/v1/alerts/delete", {
    ...options,
    headers: bearer(token),
    body,
  });
  const empty = (value: unknown): value is undefined => value === undefined;
  return result(response, 204 satisfies Status<"delete_alerts">, empty, "alert response");
}

export type AlertChangesQuery = QueryOf<"alert_changes">;

/** What changed for the person since the version given: one row's read when nothing did. */
export const getAlertChanges = (
  transport: ApiTransport,
  token: SessionToken,
  query: AlertChangesQuery,
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    ["GET", "/v1/alerts/changes", 200 satisfies Status<"alert_changes">],
    isAlertChanges,
    { ...options, query },
  );

/** The newest notifications of every kind and the number unread of each. */
export async function getNotifications(
  transport: ApiTransport,
  token: SessionToken,
  options: RequestOptions = {},
): Promise<ApiResult<NotificationList>> {
  const response = await send(transport, "GET", "/v1/notifications", {
    ...options,
    headers: bearer(token),
  });
  return result(
    response,
    200 satisfies Status<"list_notifications">,
    validateNotificationList,
    "notification list",
  );
}

/** Marks one notification read or unread. */
export async function markNotification(
  transport: ApiTransport,
  token: SessionToken,
  notification: NotificationId,
  body: NotificationUpdate,
  options: RequestOptions = {},
): Promise<ApiResult<undefined>> {
  const response = await send(transport, "PATCH", "/v1/notifications/{notification}", {
    ...options,
    headers: bearer(token),
    params: { notification: String(notification) },
    body,
  });
  const empty = (value: unknown): value is undefined => value === undefined;
  return result(
    response,
    204 satisfies Status<"mark_notification">,
    empty,
    "notification response",
  );
}

/** Marks every notification of the listed kinds read or unread; other kinds stay as they are. */
export async function markNotifications(
  transport: ApiTransport,
  token: SessionToken,
  body: NotificationKindsUpdate,
  options: RequestOptions = {},
): Promise<ApiResult<undefined>> {
  const response = await send(transport, "PATCH", "/v1/notifications", {
    ...options,
    headers: bearer(token),
    body,
  });
  const empty = (value: unknown): value is undefined => value === undefined;
  return result(
    response,
    204 satisfies Status<"mark_notifications">,
    empty,
    "notification response",
  );
}

/** Deletes one notification. */
export async function deleteNotification(
  transport: ApiTransport,
  token: SessionToken,
  notification: NotificationId,
  options: RequestOptions = {},
): Promise<ApiResult<undefined>> {
  const response = await send(transport, "DELETE", "/v1/notifications/{notification}", {
    ...options,
    headers: bearer(token),
    params: { notification: String(notification) },
  });
  const empty = (value: unknown): value is undefined => value === undefined;
  return result(
    response,
    204 satisfies Status<"delete_notification">,
    empty,
    "notification response",
  );
}

/** Deletes the read notifications of the listed kinds; other kinds stay as they are. */
export async function clearNotifications(
  transport: ApiTransport,
  token: SessionToken,
  body: NotificationKinds,
  options: RequestOptions = {},
): Promise<ApiResult<undefined>> {
  const response = await send(transport, "POST", "/v1/notifications/clear", {
    ...options,
    headers: bearer(token),
    body,
  });
  const empty = (value: unknown): value is undefined => value === undefined;
  return result(
    response,
    204 satisfies Status<"clear_notifications">,
    empty,
    "notification response",
  );
}

/**
 * Parses a server-sent event stream and yields each `data:` payload that satisfies `guard`.
 * A payload that is not JSON or breaks the contract ends the stream with ApiUnavailableError.
 */
export async function* readEventStream<T>(
  stream: ReadableStream<Uint8Array>,
  guard: Guard<T>,
): AsyncGenerator<T, void, undefined> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let data: string[] = [];
  let finished = false;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        finished = true;
        return;
      }
      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.search(/\r\n|\r|\n/);
      while (newline !== -1) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + (buffer.startsWith("\r\n", newline) ? 2 : 1));
        if (line === "") {
          if (data.length > 0) yield parseEvent(data.join("\n"), guard);
          data = [];
        } else if (line.startsWith("data:")) {
          data.push(line.slice(line.startsWith("data: ") ? 6 : 5));
        }
        // Comments, `retry:`, `event:` and `id:` lines carry nothing this client uses.
        newline = buffer.search(/\r\n|\r|\n/);
      }
    }
  } finally {
    // Ends the connection only when the consumer stops early or an event was invalid.
    if (!finished) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

function parseEvent<T>(text: string, guard: Guard<T>): T {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new ApiUnavailableError("The API sent an event that is not JSON.", { cause: error });
  }
  return parse(guard, value, "event");
}

export type PortfolioQuery = QueryOf<"portfolio_snapshot">;

/** A complete, calculated snapshot for the authenticated account. */
export const getPortfolio = (
  transport: ApiTransport,
  token: SessionToken,
  query: PortfolioQuery,
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    ["GET", "/v1/portfolio", 200 satisfies Status<"portfolio_snapshot">],
    isPortfolioSnapshot,
    { ...options, query },
  );

export type NewsQuery = QueryOf<"list_articles">;
export type NewsOverviewQuery = QueryOf<"overview">;

/** Stored news stories, newest first; `next` continues the page. */
export const getNewsArticles = (
  transport: ApiTransport,
  token: SessionToken,
  query: NewsQuery,
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    ["GET", "/v1/intelligence/articles", 200 satisfies Status<"list_articles">],
    isNewsPage,
    { ...options, query },
  );

/** One stored story with Dexera's reading of it. */
export const getNewsArticle = (
  transport: ApiTransport,
  token: SessionToken,
  article: ArticleId,
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    ["GET", "/v1/intelligence/articles/{article}", 200 satisfies Status<"get_article">],
    isNewsArticle,
    { ...options, params: { article } },
  );

/** Stories per tracked market and category over a span of at most a day, an hour a bucket. */
export const getNewsOverview = (
  transport: ApiTransport,
  token: SessionToken,
  query: NewsOverviewQuery,
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    ["GET", "/v1/intelligence/overview", 200 satisfies Status<"overview">],
    isNewsOverview,
    { ...options, query },
  );

export type CalendarQuery = QueryOf<"calendar">;

export type PositioningQuery = QueryOf<"positioning">;

/** Every followed futures market's latest week of positioning, now or as of a past moment. */
export const getPositioning = (
  transport: ApiTransport,
  token: SessionToken,
  query: PositioningQuery = {},
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    ["GET", "/v1/intelligence/positioning", 200 satisfies Status<"positioning">],
    isPositioningOverview,
    { ...options, query },
  );

/** One futures market's stored weeks, every trader group, now or as of a past moment. */
export const getPositioningHistory = (
  transport: ApiTransport,
  token: SessionToken,
  market: CotMarket,
  query: PositioningQuery = {},
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    ["GET", "/v1/intelligence/positioning/{market}", 200 satisfies Status<"positioning_history">],
    isPositioningHistory,
    { ...options, params: { market }, query },
  );

/** One tracked market's seasonality, volatility and range. */
export const getSeasonality = (
  transport: ApiTransport,
  token: SessionToken,
  instrument: InstrumentId,
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    ["GET", "/v1/intelligence/seasonality/{instrument}", 200 satisfies Status<"seasonality">],
    isMarketSeasonality,
    { ...options, params: { instrument } },
  );

/** Every tracked market's funding read so far: its latest rate against its history. */
export const getFunding = (
  transport: ApiTransport,
  token: SessionToken,
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    ["GET", "/v1/intelligence/funding", 200 satisfies Status<"funding">],
    isFundingOverview,
    options,
  );

/** One tracked market's hourly funding over the last 90 days, with its summary. */
export const getFundingHistory = (
  transport: ApiTransport,
  token: SessionToken,
  instrument: InstrumentId,
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    ["GET", "/v1/intelligence/funding/{instrument}", 200 satisfies Status<"funding_history">],
    isFundingHistory,
    { ...options, params: { instrument } },
  );

/** Scheduled events over a span of at most a quarter. */
export const getCalendar = (
  transport: ApiTransport,
  token: SessionToken,
  query: CalendarQuery,
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    ["GET", "/v1/intelligence/calendar", 200 satisfies Status<"calendar">],
    isCalendarPage,
    { ...options, query },
  );

/** Historical and upcoming prints for one economic calendar series. */
export const getCalendarEventHistory = (
  transport: ApiTransport,
  token: SessionToken,
  eventId: string,
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    [
      "GET",
      "/v1/intelligence/calendar/events/{event_id}",
      200 satisfies Status<"calendar_event_history">,
    ],
    isEconomicEventHistory,
    { ...options, params: { event_id: eventId } },
  );

/** Every tracked market's outlook: news, positioning, seasonality, volatility and events. */
export const getOutlook = (
  transport: ApiTransport,
  token: SessionToken,
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    ["GET", "/v1/intelligence/outlook", 200 satisfies Status<"outlook">],
    isOutlookOverview,
    options,
  );

/** The wallets linked to the person's account. */
export const getWallets = (
  transport: ApiTransport,
  token: SessionToken,
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    ["GET", "/v1/wallets", 200 satisfies Status<"list_wallets">],
    isWalletList,
    options,
  );

/** Asks for the message a wallet signs to prove its address. */
export const createWalletChallenge = (
  transport: ApiTransport,
  token: SessionToken,
  body: WalletChallengeRequest,
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    ["POST", "/v1/wallets/challenges", 201 satisfies Status<"create_wallet_challenge">],
    isWalletChallenge,
    { ...options, body },
  );

/** Links the wallet that signed the message. It never signs anyone in. */
export const linkWallet = (
  transport: ApiTransport,
  token: SessionToken,
  body: WalletLinkRequest,
  options: RequestOptions = {},
) =>
  call(transport, token, ["POST", "/v1/wallets", 201 satisfies Status<"link_wallet">], isWallet, {
    ...options,
    body,
  });

export const renameWallet = (
  transport: ApiTransport,
  token: SessionToken,
  wallet: WalletId,
  body: WalletRename,
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    ["PATCH", "/v1/wallets/{wallet}", 204 satisfies Status<"rename_wallet">],
    nothing,
    { ...options, params: { wallet }, body },
  );

/** Disconnects a wallet and deletes what was stored for it. */
export const unlinkWallet = (
  transport: ApiTransport,
  token: SessionToken,
  wallet: WalletId,
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    ["DELETE", "/v1/wallets/{wallet}", 204 satisfies Status<"unlink_wallet">],
    nothing,
    { ...options, params: { wallet } },
  );

/** Reads one step of a wallet's records from the venue. Safe to repeat. */
export const syncWallet = (
  transport: ApiTransport,
  token: SessionToken,
  wallet: WalletId,
  options: RequestOptions = {},
) =>
  call(
    transport,
    token,
    ["POST", "/v1/wallets/{wallet}/sync", 200 satisfies Status<"sync_wallet">],
    isWalletSync,
    { ...options, params: { wallet } },
  );
