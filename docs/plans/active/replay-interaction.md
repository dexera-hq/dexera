# Replay entry and interaction

Owner: Dexera maintainers | Reviewed: 2026-12-11

## Outcome

Start an owned replay at the trade's first execution, reveal historical prices and subsequent size changes as the cursor advances, and keep the actual outcome hidden until exit. A terminal user chooses the starting candle or a UTC minute and sees the selection before starting. Make time progression, position changes and costs readable on desktop and touch.

## Work and evidence

1. Verify the entry timestamp in the portfolio link and API, and compare demo-wallet executions with the market behind the chart. Use the wallet's venue for the historical opening leg, including reversals and fees. Only read the bounded replay window. Keep simulated demo prices on the demo venue's price path.
2. Replace the ambiguous chart action with an explicit starting-point selection. Place the time controls and progress rail below the chart. Put date selection and execution assumptions behind task-specific controls. Animate minute and position transitions and honor reduced motion.
3. Exercise a multi-fill example, point-in-time funding, both entry points, missing market data, rate limits and the responsive controls. Refresh visual evidence, contracts, affected docs, the existing PR and the local preview. The separate journal PR remains independent.
