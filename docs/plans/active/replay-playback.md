# Replay playback and start selection

Owner: Dexera maintainers | Reviewed: 2026-12-12

## Outcome and evidence

Use the same visual UTC day and time controls in Terminal and in a replay. Keep candle selection, add recent starting points, and allow a single action to start from a suggested minute. Animate the body and wick of each newly revealed candle from its open to its verified OHLC geometry, with immediate rendering for reduced motion.

Play advances one closed minute per tick with the existing bounded frame request. Keep Next candle. Stop on pause, tab hiding, trade actions, an error, a gap or the last usable step. Test sequential requests, the ability to stop, keyboard and touch.

Resolve a portfolio return link to the page containing the exact owned trade. Keep history search empty and the surrounding rows visible, including when the trade is beyond the first page. Verify the Rust query, web transport, real browser journeys and responsive visual evidence. Publish on the existing replay PR.
