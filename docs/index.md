# Documentation map

Owner: Dexera maintainers | Reviewed: 2026-12-12

## Product and decisions

- [Product context and Notion sources](product/context.md)
- [Portfolio and calculation conventions](product/portfolio.md)
- [Manual market replay](product/manual-market-replay.md)
- [Foundation stack](decisions/0001-foundation.md)
- [API contracts](decisions/0002-api-contracts.md)
- [Cloudflare hosting](decisions/0003-cloudflare-hosting.md)
- [Arc as the primary UI library](decisions/0004-ui-library.md)
- [Email code sign in](decisions/0005-email-code-auth.md)
- [Mock providers inside the API](decisions/0006-mock-providers.md)
- [Lightweight Charts as the interim chart renderer](decisions/0007-interim-chart-library.md) (superseded)
- [Usernames and password sign in](decisions/0008-usernames-and-passwords.md)
- [R2 for profile pictures](decisions/0009-r2-profile-pictures.md)
- [Dexera's own canvas chart](decisions/0010-own-chart.md)
- [Hyperliquid as the market data provider](decisions/0011-hyperliquid-market-data.md)
- [Passwords off on the Workers free plan](decisions/0012-passwords-off-on-free-plan.md) (superseded)
- [Skullet for loading states](decisions/0013-skullet-loading.md)
- [Changing usernames](decisions/0014-account-settings.md)
- [Market logos](decisions/0015-market-logos.md)
- [Rate limits by default](decisions/0016-rate-limits.md)
- [Roles and moderation in chat](decisions/0017-chat-moderation.md)
- [Read-only wallets and real portfolio data](decisions/0018-read-only-wallets.md)
- [News ingestion and later intelligence sources](decisions/0019-news-ingestion.md)
- [Market context sources: positioning, seasonality, the calendar and an outlook](decisions/0020-market-context-sources.md)
- [Rare UI where it is preferred over Arc](decisions/0021-rare-ui.md)
- [Workers Paid, within what it includes](decisions/0022-workers-paid.md)
- [Alerts evaluated every minute, with or without a tab](decisions/0023-alerts-every-minute.md)
- [Passwords back on, and setting one in settings](decisions/0024-passwords-back-on.md)
- [Session redirects and stale cookies](decisions/0025-session-redirects.md)
- [Hyperliquid egress Dexera owns (proposed)](decisions/0026-hyperliquid-egress.md)
- [Intelligence's overview layout, per browser for now](decisions/0027-intelligence-layout.md)
- [Economic calendar in Intelligence](decisions/0028-economic-calendar.md)
- [Models through OpenRouter, each in a defined role](decisions/0029-ai-through-openrouter.md)
- [Open decisions](decisions/open.md)

## Engineering

- [Architecture](../ARCHITECTURE.md)
- [Development and verification](engineering/workflow.md)
- [Frontend and UI](engineering/frontend.md)
- [Backend and contracts](engineering/backend.md)
- [Deployment to Cloudflare](engineering/deployment.md)
- [Moderation: operating it](engineering/moderation.md)
- [Security and release boundaries](engineering/security.md)
- [Quality status](engineering/quality.md)
- [Maintenance and documentation review](engineering/maintenance.md)
- [UI sources: Arc and Hugeicons](../apps/web/UI-SOURCES.md)
- [Skullet, built from source](../vendor/skullet/README.md)
- [Arc agent skill](../.claude/skills/arc/SKILL.md)

## Execution plans

- [Completed: Change the replay chart interval](plans/completed/replay-intervals.md)

- [Completed: Continue a replay from the result](plans/completed/replay-next-trade.md)

- [Completed: Replay playback](plans/completed/replay-playback.md)

- [Completed: Replay entry and interaction](plans/completed/replay-interaction.md)

- [Completed: Manual market replay](plans/completed/manual-market-replay.md)

- [Completed: Watchlist UI review](plans/completed/watchlist-ui-review.md)

- [Completed: Account watchlists](plans/completed/watchlists.md)

- [Completed: Portfolio daily workflow](plans/completed/portfolio-workflow.md)

- [Completed: Portfolio open exposure sunburst](plans/completed/portfolio-exposure.md)

- [Completed: Rust portfolio provider](plans/completed/portfolio-rust.md)

- [Completed: Portfolio chart presentation](plans/completed/portfolio-chart-presentation.md)

- [Completed: Portfolio equity change](plans/completed/portfolio-equity-change.md)

- [Completed: Portfolio asset small multiples](plans/completed/portfolio-small-multiples.md)

- [Plan guide and template](plans/README.md)
- [Completed: Portfolio analytics](plans/completed/portfolio-analytics.md)
- [Completed: Portfolio demo V1](plans/completed/portfolio-demo.md)
- [Completed: Cloudflare, landing page and sign in](plans/completed/cloudflare-landing-auth.md)
- [Completed: Trading terminal](plans/completed/trading-terminal.md)
- [Completed: User settings](plans/completed/user-settings.md)
- [Completed: Chat rooms between people](plans/completed/chat-rooms.md)
- [Completed: Chat moderation](plans/completed/chat-moderation.md)
- [Completed: Usernames, passwords and pictures in R2](plans/completed/usernames-passwords-pictures.md)
- [Completed: Alerts, notifications and the control center](plans/completed/alerts.md)
- [Completed: Dexera's own chart](plans/completed/own-chart.md)
- [Completed: Stream and ingester reads](plans/completed/stream-reads.md)
- [Completed: Watchlist prices on a stream](plans/completed/watchlist-stream.md)
- [Completed: Stored market history and catalog](plans/completed/market-history.md)
- [Completed: Real prices in the chat simulation and portfolio demo](plans/completed/real-demo-prices.md)
- [Completed: Skullet loading states](plans/completed/skullet-loading.md)
- [Completed: Rate limits by default](plans/completed/rate-limits.md)
- [Completed foundation plan](plans/completed/repository-foundation.md)
- [Completed single source of truth cleanup](plans/completed/single-source-cleanup.md)
- [Completed authentication page redesign](plans/completed/auth-page-redesign.md)
- [Completed authentication method chooser](plans/completed/auth-method-chooser.md)
- [Completed passkey sign-up preview](plans/completed/passkey-signup-preview.md)
- [Completed: Market logos](plans/completed/market-logos.md)
- [Completed: Full available wallet history](plans/completed/complete-wallet-history.md)
- [Completed: Real portfolio from connected wallets](plans/completed/real-portfolio.md)
- [Active: Chat pings for markets and rooms](plans/active/chat-market-pings.md)
- [Active: Test stability](plans/active/test-stability.md)
- [Active: Alert job CPU with few alerts](plans/active/alert-job-cpu.md)
- [Completed: Intelligence and news](plans/completed/intelligence-news.md)
- [Completed: Intelligence market context](plans/completed/intelligence-context.md)
- [Completed: Economic calendar in Intelligence](plans/completed/economic-calendar.md)
- [Active: Hyperliquid traffic that is reliable and bounded](plans/active/hyperliquid-egress.md)
- [Active: Models through OpenRouter](plans/active/ai-openrouter.md)
- [Technical debt](plans/tech-debt.md)

The repository records implementation decisions and evidence; Notion remains the product
planning source. Refresh the relevant local summary when a Notion requirement changes.
Record the source and review date so a later agent can reconcile differences.
