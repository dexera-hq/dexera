# Product context

Owner: Dexera maintainers | Reviewed: 2026-11-28

## Intended product

Dexera combines crypto market analysis, real DEX trading, portfolio statistics, manual/code
backtests, a strategy marketplace and contextual AI. V1 targets responsive web, including phone
use, with spot and perpetual markets. Native mobile is later.

The private beta is intended to include real market/limit/stop-loss/take-profit orders,
wallet-linked strategies running with the app closed, and explicitly enabled autonomous AI.
These are future product requirements, not capabilities of this repository scaffold.

Charts include drawings, essential indicators and synchronized watchlists. Portfolio records
combine connected wallets/DEXs with CSV and manual entries. Required initial statistics are
P&L, win rate, equity evolution and drawdown; defaults for including simulations remain open.

Backtests use one-minute historical candles with fees, perpetual funding and estimated
slippage. [Manual market replay](manual-market-replay.md) is available from the terminal and closed portfolio trades. Coded strategies remain planned.
Strategy/result publication is free and immediate, with author-selected visible/copiable or
use-only code. Paid strategy sales and creator subscriptions are later.

Manual trading and charts are free in the product plan. 24/7 strategy automation and AI chat
are subscription features. Trial credits, pricing, beta dates and cohort size are undecided.

AI analysis must cite evidence and does not produce buy/sell signals in V1. User-directed order
execution has per-order permission or explicitly enabled bounded autonomy. Amount/loss caps
and stop controls apply to both AI modes and automated strategies. The implementation must
keep these controls independent from model output and strategy code.

## What this task decides

The owner's request on 2026-10-01 selects **Rust** for backend work and **Next.js**, **Motion**
and **beUI** for the frontend (Arc later replaced beUI; see below). It supersedes the older “stack open” wording in Notion for these
choices. The repository establishes a runnable foundation and development feedback loops.
The initial scaffold shipped without product features. The dated decisions below describe subsequent additions.

The owner's request on 2026-10-09 adds the first dashboard item, the trading terminal: a chart
(at first TradingView Lightweight Charts; since 2026-10-11 Dexera's own canvas chart with drawings and indicators, [ADR 0010](../decisions/0010-own-chart.md)) and a tabbed tool panel whose
first tab is the AI chat. The backend answers with mock data for now, and the frontend is wired
to it. See ADRs [0006](../decisions/0006-mock-providers.md) and
[0007](../decisions/0007-interim-chart-library.md). Hyperliquid market data followed on
2026-11-28 ([ADR 0011](../decisions/0011-hyperliquid-market-data.md)); news and model providers,
orders and wallets are still not implemented.

The owner's request on 2026-10-08 adds: hosting on Cloudflare with automatic deployment from
`main`; Arc as the main UI library with neutral surfaces, meaningful data colors and free Hugeicons; a waitlist
landing page that does not store sign-ups yet; and email code sign in and sign up sent through
Resend from `send.usedexera.com`. See ADRs [0003](../decisions/0003-cloudflare-hosting.md),
[0004](../decisions/0004-ui-library.md) and [0005](../decisions/0005-email-code-auth.md).

The owner's requests on 2026-10-10 add chat rooms between people beside Era, sign up with a
unique username and a password, sign in with an email code or a username or address and
password, and profile pictures stored in R2; a settings page changes names and
pictures ([ADR 0014](../decisions/0014-account-settings.md)). On 2026-11-29 the owner turned passwords off for now, because the free plan's CPU limit
does not fit a hash ([ADR 0012](../decisions/0012-passwords-off-on-free-plan.md)). Workers Paid
lifted that limit on 2026-12-09 ([ADR 0022](../decisions/0022-workers-paid.md)), and the owner turned
passwords back on the same day; accounts made meanwhile set one in settings with an emailed code
([ADR 0024](../decisions/0024-passwords-back-on.md)). See [ADR 0008](../decisions/0008-usernames-and-passwords.md),
[ADR 0009](../decisions/0009-r2-profile-pictures.md) and
[the plan](../plans/completed/usernames-passwords-pictures.md).

The owner's request on 2026-10-11 adds a read-only Portfolio demonstration: coherent fictional
records, equity and drawdown, realized/unrealized P&L, open positions, filtered history and
trade details. [Portfolio conventions](portfolio.md) define its scope and calculations.
The owner's request of 2026-12-01 replaces it with people's own wallets, read-only, on Hyperliquid
([ADR 0018](../decisions/0018-read-only-wallets.md)). Local development has a demo wallet to connect
instead of a demo portfolio. Other imports and DEXs remain future work.

The owner's request on 2026-10-10 also adds Alerts beside Era and Chat: alerts on a market's
price, 24 hour change or volume (crossing, crossing up or down, greater or less than a level),
firing once or every time, with or without an expiration and with a custom message; Running and
Triggered views with create, edit, copy, restart and delete, one at a time or all at once; toasts, a notification center beside
the account (alert triggers and chat mentions) and a control center (Focus sessions, the kinds
received, Streaming and the alert volume). Alerts are evaluated on the server every minute, with or
without a Dexera tab open, a price alert against the high and low of the minutes since it was
last checked
([ADR 0023](../decisions/0023-alerts-every-minute.md)); an open tab hears of a trigger within about
15 seconds of that minute's run. See [the plan](../plans/completed/alerts.md).

The owner's request on 2026-11-28 adds account-persisted watchlists to the terminal: Favorites,
named lists, adding/removing markets, prices and 24-hour changes, and selecting a market in
the chart. Limits are 10 lists including Favorites and 50 markets each. These lists notify
or organize nothing automatically and grant no execution authority. See the
[watchlists plan](../plans/completed/watchlists.md).

## Sources read on 2026-10-01

| Notion page                                                                                     | Use                                            |
| ----------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| [Overview](https://app.notion.com/p/3ab4f197ad5d8008bbb6e0da6d376860)                           | Product vision and V1                          |
| [Product](https://app.notion.com/p/3ab4f197ad5d8047bf52f0389c1eee68)                            | Confirmed requirements versus open ideas       |
| [Engineering](https://app.notion.com/p/3ab4f197ad5d80c5b1eed3c1ad3c5021)                        | Constraints and domain ownership               |
| [Architecture & Stack](https://app.notion.com/p/3ab4f197ad5d81e988a0e471ed874207)               | Small system and provider boundaries           |
| [APIs & Domain Contracts](https://app.notion.com/p/3ab4f197ad5d810da8b1e13e242be511)            | Validation, versioning and ownership           |
| [Market Data & Replay](https://app.notion.com/p/3ab4f197ad5d815287fbf9cf328ccc7a)               | Data provenance and reproducibility            |
| [Testing & Quality](https://app.notion.com/p/3ab4f197ad5d81c19b94f9ddc8bce523)                  | Required future correctness/failure coverage   |
| [Security, Reliability & Operations](https://app.notion.com/p/3ab4f197ad5d81eebe26e5e91c0e14d6) | Signing, isolation, recovery and release gates |
| [Intelligence & AI Safety](https://app.notion.com/p/3ab4f197ad5d8139b440dc688598942a)           | Private context and execution boundaries       |
| [Environments, CI/CD & GitHub](https://app.notion.com/p/3ab4f197ad5d81459fa2e73e92b2f9af)       | Reproducible builds and isolated environments  |

Notion pages were marked unverified by Notion; their content supplies the project's requirements,
not evidence of technical feasibility. Source pages were read without editing them.
See [open decisions](../decisions/open.md) before adding infrastructure or product contracts.
