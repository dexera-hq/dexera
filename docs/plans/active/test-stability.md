# Test stability

Owner: Dexera maintainers | Reviewed: 2026-11-30

## Objective

A red CI or browser run means a real problem. Causes are fixed where they are: no retries, skipped
tests, lost coverage or longer timeouts, and no more CI minutes.

## What failed, and why

| Failure                                                    | Status          | Cause and evidence                                                                                                                              |
| ---------------------------------------------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Run 46382524902, failed logo                               | Fixed in #192   | Test race: answered after a fixed 200 ms, before the recorder had a frame                                                                       |
| Run 46385543133, slow logo                                 | Fixed in #192   | Test race: read the recorder one frame early                                                                                                    |
| Run 46384886703, watchlist, both attempts                  | Fixed in #193   | Test race: two lists cross-fade, so a market is there twice                                                                                     |
| Run 46389482362, `ECONNRESET` (#193)                       | Fixed           | Next closed a connection after 6.000 s idle (Node's 5 s and 1 s buffer) as it was reused. Around 6 s: 70 of 300 reset, then 0 of 300            |
| Run 46391264218 attempt 1, API stall (#193)                | Unknown         | See below                                                                                                                                       |
| #190, its formatting failure                               | Not instability | Markdown only, as reported                                                                                                                      |
| #190, 17 timeouts                                          | Environment     | Overload: suites of several worktrees at once. Before: 17 of 57 failed at a load of 33 to 46                                                    |
| #191, three alert tests                                    | Fixed           | Not D1: listing rooms downloaded up to 40 pictures. 1.4 to 1.6 s idle and 14 s loaded before, 16 to 45 ms after                                 |
| #191, assistant tooltip                                    | Unknown         | 0 of 24 under load. A scroll closes a Radix tooltip, and the log may still be scrolling; not shown to be the cause                              |
| #191, client timeout                                       | Fixed           | Product: `AbortSignal.any` holds its timeout weakly. After a collection, 200 of 200 never fired. Requests on Node were not affected (0 of 200)  |
| #192, alerts dialog                                        | Environment     | Consistent with overload and the same picture downloads; its trace is gone                                                                      |
| #192, a sign-up reset                                      | Probably fixed  | The same symptom as 46389482362; its trace is gone                                                                                              |
| #192, `portfolio-scroll` froze                             | Mechanism fixed | Tests ran `cargo run` synchronously. Holding any of three of Cargo's locks for 6 s blocked it 6 s without CPU. Not proven for those two freezes |
| Found here: `a fast portfolio never shows a skeleton`      | Fixed           | Test race: the answer took 409 ms and the hold is 150 ms. The test now stops the hold's clock; 60 of 60 under load, fails without the hold      |
| Found here: a killed `pnpm smoke` left its servers running | Fixed           | They stop when their parent ends                                                                                                                |

### The 18 second stall

From 09:33:15 to 09:33:39 the API answered nothing, or late, in shard 4. Next ran on time (its ten
second timeouts fired at 10.006 and 10.008 s), so the virtual machine was not paused. It was not the
chat simulation, which seeded later. What the Worker measured and what Wrangler measured differ by
5 to 13 s for the same request, so the time was also lost outside the Worker. Runner, disk, workerd
and Wrangler cannot be told apart from what was kept. It did not recur in any run of this change.
`machine.jsonl` and the `stall:` lines now tell them apart ([how](../../engineering/workflow.md)).

## Shared between worktrees

Isolated: Wrangler's registry of running Workers (all registered as `dexera-api` in the home
directory) and its inspector port (they raced upward from 9229). Already separate: build output, D1
state, artifacts, and web and API ports. Still shared: CPU, hence the turns, and Cargo's registry.

## Validation

At `5adb591` and then `8b392d3`, before and after the fast skeleton fix. The turns were in use, but
other worktrees without them ran suites, so local load was 10 to 30.

| Where            | Runs                                                                                      |
| ---------------- | ----------------------------------------------------------------------------------------- |
| CI               | 3 of 3, then 3 of 3 (166 tests each, no stall line)                                       |
| Local, defaults  | 166 of 166; 165 of 166 (the fast skeleton); third stopped, a file was edited. Then 3 of 3 |
| Local, 5 workers | At least 19 failures, cut off at 580 s; other suites were running, so not a comparison    |

Runner minutes for a full run: 19.9 to 22.0 before (four green runs), 19.9 to 21.5 after. Wall
time: 3.4 to 4.0 minutes before, 3.7 to 3.8 after.

## Remaining risks

- The unknown rows above.
- Three workers do not make a machine with a load above 40 reliable.
- The garbage collection fault was measured on Node, not on Cloudflare's runtime.
