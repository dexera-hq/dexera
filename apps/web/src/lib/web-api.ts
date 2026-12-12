import {
  type AccountId,
  type AlertId,
  type ArticleId,
  type AvatarId,
  type CotMarket,
  type EmailCodeAccepted,
  type InstrumentId,
  isEmailCodeAccepted,
  isSessionResponse,
  type MessageId,
  type NotificationId,
  type Reaction,
  type ReportId,
  RoomId,
  type SessionResponse,
  type WalletId,
} from "@dexera/api-client";

/**
 * The web application's own API routes (`app/api/**`), shared by their handlers and the
 * browser. Errors use the Rust API's `ErrorResponse` shape so one guard reads both.
 */
export const WEB_API = {
  /** GET/PUT: the account's bounded `Watchlists` document. */
  watchlists: "/api/watchlists",
  /** GET `?list`: an event stream of `WatchlistEvent`, the saved list's prices. */
  watchlistStream: "/api/watchlists/stream",
  /** POST `WaitlistRequest`: 204, whether or not the address was already listed. */
  waitlist: "/api/waitlist",
  /** POST `EmailCodeRequest`: `EmailCodeAccepted` with 202. */
  authCode: "/api/auth/code",
  /** POST `SessionRequest` (sign in with a code): `SignedIn`. DELETE signs out. */
  authSession: "/api/auth/session",
  /** POST `RegistrationRequest` (sign up): `SignedIn`. */
  authRegistration: "/api/auth/registration",
  /** POST `PasswordSessionRequest`: `SignedIn`. */
  authPassword: "/api/auth/password",
  /** POST `PasswordResetRequest` (forgotten password): `SignedIn`, every other session ended. */
  authReset: "/api/auth/reset",
  /** PUT `UsernameChange`: `Account`. */
  accountUsername: "/api/account/username",
  /** PUT `PasswordChangeRequest`: `SignedIn`, its session replacing every other of the account. */
  accountPassword: "/api/account/password",
  /** POST: `CodeSent` with 202, a code to the account's own address. */
  accountPasswordCode: "/api/account/password/code",
  /** PUT `AvatarUpload`: `AccountAvatar`. DELETE: 204. */
  accountAvatar: "/api/account/avatar",
  /** GET: the picture's image (PNG, JPEG or WebP). Never changes, so it caches for good. */
  avatarImage: (avatar: AvatarId) => `/api/avatars/${avatar}` as const,
  health: "/api/health",
  portfolio: "/api/portfolio",
  /** GET `NewsQuery`: `NewsPage`, newest first. */
  newsArticles: "/api/intelligence/articles",
  /** GET: `NewsArticle`. */
  newsArticle: (article: ArticleId) => `/api/intelligence/articles/${article}` as const,
  /** GET `NewsOverviewQuery`: `NewsOverview`. */
  newsOverview: "/api/intelligence/overview",
  /** GET: `PositioningOverview`. */
  positioning: "/api/intelligence/positioning",
  /** GET: `PositioningHistory`. */
  positioningHistory: (market: CotMarket) => `/api/intelligence/positioning/${market}` as const,
  /** GET: `MarketStats`. */
  seasonality: (instrument: InstrumentId) => `/api/intelligence/seasonality/${instrument}` as const,
  /** GET: `FundingOverview`. */
  funding: "/api/intelligence/funding",
  /** GET: `FundingHistory`. */
  fundingHistory: (instrument: InstrumentId) => `/api/intelligence/funding/${instrument}` as const,
  /** GET `CalendarQuery`: `CalendarPage`. */
  calendar: "/api/intelligence/calendar",
  /** GET: `EconomicEventHistory`, past and upcoming prints for one economic series. */
  calendarEventHistory: (eventId: string) =>
    `/api/intelligence/calendar/events/${encodeURIComponent(eventId)}` as const,
  /** GET: `OutlookOverview`. */
  outlook: "/api/intelligence/outlook",
  /** GET: `InstrumentList`. */
  marketInstruments: "/api/market/instruments",
  /** GET: the market's logo (SVG), for markets `MarketLogo` carries none for. Cached for a day. */
  marketLogo: (instrument: InstrumentId) => `/api/market/logos/${instrument}` as const,
  /** GET `?instrument&interval[&limit][&before_ms]`: `CandleSeries`. */
  marketCandles: "/api/market/candles",
  /** GET `?instrument&interval`: an event stream of `MarketEvent`. */
  marketStream: "/api/market/stream",
  /** POST `AssistantRequest` with the session cookie: an event stream of `AssistantEvent`. */
  assistant: "/api/assistant",
  /** GET: `RoomDirectory`. POST `CreateRoomRequest`: `ChatRoom` with 201. */
  chatRooms: "/api/chat/rooms",
  /** DELETE: 204, for a room the person created. */
  chatRoom: (room: RoomId) => `/api/chat/rooms/${room}` as const,
  /** POST `JoinRoomRequest`: `ChatRoom`. */
  chatMemberships: "/api/chat/memberships",
  /** GET `?before`: `RoomMessagePage`. POST `RoomMessageRequest`: `RoomMessage` with 201. */
  chatMessages: (room: RoomId) => `/api/chat/rooms/${room}/messages` as const,
  /** PATCH `RoomMessageEdit`: `RoomMessage`. DELETE: 204. For the person's own message. */
  chatMessage: (room: RoomId, message: MessageId) =>
    `/api/chat/rooms/${room}/messages/${message}` as const,
  /** PUT adds the person's reaction, DELETE removes it: `RoomMessage`. */
  chatReaction: (room: RoomId, message: MessageId, reaction: Reaction) =>
    `/api/chat/rooms/${room}/messages/${message}/reactions/${reaction}` as const,
  /** PUT shows the person typing for a few seconds, DELETE stops: 204. */
  chatTyping: (room: RoomId) => `/api/chat/rooms/${room}/typing` as const,
  /** GET `?after` (a revision): an event stream of `RoomEvent`. */
  chatStream: (room: RoomId) => `/api/chat/rooms/${room}/stream` as const,
  /** PUT comes back to a public room: `ChatRoom`. DELETE leaves the room: 204. */
  chatMembership: (room: RoomId) => `/api/chat/rooms/${room}/membership` as const,
  /** GET: `RoomPeople`. */
  chatPeople: (room: RoomId) => `/api/chat/rooms/${room}/people` as const,
  /** GET: `RoomPerson`. POST `RoomActionRequest`: `RoomPerson`, as they then stand. */
  chatPerson: (room: RoomId, person: AccountId) =>
    `/api/chat/rooms/${room}/people/${person}` as const,
  /** POST `MessageRemoval`: 204, for someone else's message. */
  chatRemoval: (room: RoomId, message: MessageId) =>
    `/api/chat/rooms/${room}/messages/${message}/removal` as const,
  /** GET `?before`: `AuditLog`. */
  chatAudit: (room: RoomId) => `/api/chat/rooms/${room}/audit` as const,
  /** GET: `ReportPage`. */
  chatRoomReports: (room: RoomId) => `/api/chat/rooms/${room}/reports` as const,
  /** POST `ReportRequest`: 204. */
  chatReports: "/api/chat/reports",
  /** GET: `BlockList`. */
  chatBlocks: "/api/chat/blocks",
  /** PUT blocks, DELETE unblocks: 204. */
  chatBlock: (person: AccountId) => `/api/chat/blocks/${person}` as const,
  /** GET: `Staff`. Staff only, like everything under `/api/moderation`. */
  moderationStaff: "/api/moderation/staff",
  /** GET `?username`: `PlatformPerson`. */
  moderationPeople: "/api/moderation/people",
  /** POST `PlatformActionRequest`: `PlatformPerson`, as they then stand. */
  moderationPerson: (person: AccountId) => `/api/moderation/people/${person}` as const,
  /** GET `?before`: `AuditLog`. */
  moderationAudit: "/api/moderation/audit",
  /** GET `?closed&before`: `ReportPage`. */
  moderationReports: "/api/moderation/reports",
  /** GET: `ReportDetail`. POST `ReportActionRequest`: `Report`, as it then is. */
  moderationReport: (report: ReportId) => `/api/moderation/reports/${report}` as const,
  /** GET: `AlertList`. POST `AlertRequest`: `Alert` with 201. */
  alerts: "/api/alerts",
  /** POST `AlertSelection`: `AlertList`, every listed alert after the stopped ones restart. */
  alertsRestart: "/api/alerts/restart",
  /** POST `AlertSelection`: 204, the listed alerts deleted. */
  alertsDelete: "/api/alerts/delete",
  /** PUT `AlertRequest`: `Alert` (edited and armed). DELETE: 204. */
  alert: (alert: AlertId) => `/api/alerts/${alert}` as const,
  /** POST: `Alert`, restarted. */
  alertRestart: (alert: AlertId) => `/api/alerts/${alert}/restart` as const,
  /** GET `?after&version` (a notification id and the last version, each left out for none):
   *  `AlertChanges`. */
  alertChanges: "/api/alerts/changes",
  /** GET: `NotificationList`. PATCH `NotificationKindsUpdate` marks those kinds: 204. */
  notifications: "/api/notifications",
  /** POST `NotificationKinds`: 204, the read ones of those kinds deleted. */
  notificationsClear: "/api/notifications/clear",
  /** PATCH `NotificationUpdate`: 204. DELETE: 204. */
  notification: (notification: NotificationId) => `/api/notifications/${notification}` as const,
  /** GET: `WalletList`. POST `WalletLinkRequest`: `Wallet` with 201. */
  wallets: "/api/wallets",
  /** POST `WalletChallengeRequest`: `WalletChallenge` with 201. */
  walletChallenges: "/api/wallets/challenges",
  /** PATCH `WalletRename`: 204. DELETE: 204, with what was stored for it. */
  wallet: (wallet: WalletId) => `/api/wallets/${wallet}` as const,
  /** POST: `WalletSync`, after reading one step from the venue. */
  walletSync: (wallet: WalletId) => `/api/wallets/${wallet}/sync` as const,
} as const;

/** `POST /api/auth/code` succeeded with 202. */
export type CodeSent = EmailCodeAccepted;
export const isCodeSent = isEmailCodeAccepted;

/** A sign up or sign in succeeded with 200. The token stays in the HttpOnly cookie. */
export type SignedIn = { session: SessionResponse; account_created: boolean };

export function isSignedIn(value: unknown): value is SignedIn {
  if (typeof value !== "object" || value === null) return false;
  const { session, account_created } = value as Partial<Record<keyof SignedIn, unknown>>;
  return typeof account_created === "boolean" && isSessionResponse(session);
}
