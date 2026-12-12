# Test stability

Owner: Dexera maintainers | Reviewed: 2026-12-12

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

## December's flaky tests (2026-12-10)

Failures from CI runs that passed on a second attempt (`gh run list`, then
`gh run view --attempt 1 --log-failed`), from 2026-12-01 to 2026-12-10, and those named in pull
requests. Each was reproduced where it could be and fixed where it was wrong. "Under load" means
ten busy loops on the ten cores beside the suite.

| Test                                                                 | Seen                                                                        | Cause                                                                                                                                                                                                                                                                      | Fix                                                                                                                                                                                                                                                                                                          | Before, after                                                                                                                                                         |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `chat-moderation.spec.ts`, an owner deletes a message                | Runs 48476453296 (#243), 48239143429 (`main`) and six more since 2026-12-08 | Test race. The owner pointed at the first message before the second reached their screen. It arrived under the resting pointer, the list moved up, and the toolbar followed to the message now under it, so "More about" left the first message for good                   | Test: the owner acts once both messages are on their screen                                                                                                                                                                                                                                                  | Owner pointing first: 3 of 3 timed out. After: 10 of 10 under load, then 16 of 16 in the batch below                                                                  |
| `resizable-panels.spec.ts`, a hidden conversation keeps its place    | Run 48473490604 (#243), 48237348337                                         | Product. After a turn of the wheel up, `Conversation` resumed following as soon as the gliding scroll was still within 48px of the end. The reply was still being revealed, so the log ran back to the bottom (trace: 627 to 789px)                                        | Product: only a scroll moving down into the threshold, or a layout change that brings the end into it, resumes following. New tests in `terminal.spec.ts` of the wheel's first step in 10px and 1px steps, and of a fold collapsing. The rule is a pure function in `conversation/follow.ts` with unit tests | New tests, before: 3 of 3 failed each (pulled from 260 to 402px, and no follow after the fold). After: 10 of 10 each under load, and the old test 10 of 10 under load |
| `resizable-panels.spec.ts`, panes collapse by dragging (359 not 360) | Run 46626856139                                                             | Test race. `expectWidth` passed as soon as the rounded width read 28, while the spring was still moving. A spring keeps its speed and goes past its end, and a drag starts from where the spring is, so a drag from 27.4 ends at 359                                       | Test: `drag()` waits until no pane is springing (`data-free` goes)                                                                                                                                                                                                                                           | Not forced. An instrumented build caught a drag starting at 27.911px (1 of 6 under load), 0.41px from the failure. After: 10 of 10 under load, then in the batch      |
| `resizable-panels.spec.ts`, asking for less motion stops the springs | #239 (2 of 4 on a local `main` build)                                       | Product. Reduced motion reached the panels through React state, which a change of the media query reaches only at the browser's next frame. A press before it sprang                                                                                                       | Product: a press or drag reads the query when it happens (`matchesMedia`)                                                                                                                                                                                                                                    | Main thread busy across the change and the press: 3 of 5 failed (380 to 400px). After: 10 of 10                                                                       |
| `limits.spec.ts`, a run of reaction toggles is sent as one           | #229, #239                                                                  | Product. The room's stream applied the server's copy of a message without the person's reactions still being saved. Saving Fire brought the message back without the held Rocket, so the next pick added it again and the third took it away (trace: a PUT, then a DELETE) | Product: the stream keeps unsaved reactions (`ahead`), as sending, editing and reacting already did. New two-person test in `chat-actions.spec.ts`                                                                                                                                                           | Old test: 1 of 8. New test, before: 3 of 3 failed. After: passes, and the old test 8 of 8 under load                                                                  |
| `alerts.spec.ts`, the alert form picks an expiration day             | Reported (23:55 to midnight)                                                | Test. From 23:54 the first expiration offered is 00:00 tomorrow, which the form does right (`apps/web/tests/alerts.test.ts` covers 23:58). The test compared "00:00" with the clock's "23:5x" as text                                                                      | Test: the page's clock is set, to 10:02 (first time 10:05) and then 23:57 (tomorrow, 00:00)                                                                                                                                                                                                                  | Page at 23:57, old test: failed with "00:00 comes after". After: 5 of 5, then in the batch                                                                            |
| `settings.spec.ts`, preferences and the control center (phone)       | Runs 48273132709, 48327999705                                               | Test race. It pressed "Chat mentions" while Wallets above it was still loading. On a phone the switch then moves up 236px (8px on desktop), so the press missed (trace: still checked afterwards)                                                                          | Test: settings tests act once nothing in the page is loading. The jump itself is a product gap, in [quality](../../engineering/quality.md#smoke-reliability-2026-12-10)                                                                                                                                      | Measured with Wallets held: the switch moved 1247.9 to 1011.6px. After: 15 of 15 under load, then in the batch                                                        |
| `portfolio-live.spec.ts`, `portfolio-wallets.spec.ts`                | Runs 46673704098 (#215), 47878776149                                        | Not seen on `main` or since 2026-12-07. Both runs were branches on which every portfolio test failed on desktop and phone at once (no exposure legend, no positions table), so a state of the branch, not timing                                                           | None: they do not recur                                                                                                                                                                                                                                                                                      | 40 of 40 under load, with the Funding skeleton test, on this branch                                                                                                   |
| `loading.spec.ts`, slow funding shows the board's skeleton           | #234, two commits in a row                                                  | Not a flake: the branch's own bug, fixed before merging by its `a0d5aa79` ("keep no empty context read")                                                                                                                                                                   | None needed                                                                                                                                                                                                                                                                                                  |                                                                                                                                                                       |
| `alerts.spec.ts`, two tabs hear of one trigger                       | #241, four commits                                                          | Fixed in #241 before merging: each tab's unread count instead of a toast that closes by itself                                                                                                                                                                             | None needed                                                                                                                                                                                                                                                                                                  |                                                                                                                                                                       |
| `terminal.spec.ts`, the assistant answers with cited evidence        | Runs 48241202635, 48243328249, 48251726284                                  | Fixed on 2026-12-09 by #231, #232, #235 and #236 ([quality](../../engineering/quality.md#smoke-reliability-2026-12-10)). Not seen since                                                                                                                                    | None needed                                                                                                                                                                                                                                                                                                  |                                                                                                                                                                       |
| Run 46632995267, the Rust setup                                      | `main`, 2026-12-01                                                          | Environment: rustup's download of `rustc` was cut off                                                                                                                                                                                                                      | None                                                                                                                                                                                                                                                                                                         |                                                                                                                                                                       |

Runs 46875681540 and 46886420431 failed on #217 and #218 while those branches were being built,
on tests their own changes broke. Neither failure is on `main`.

The batch, on this branch's build under load (machine load up to 47): the whole of
`resizable-panels.spec.ts`, the new wheel and reaction tests, chat moderation, reaction toggles,
the control center and the alert form, each 8 times on each project it runs on. 200 of 200 passed,
with three `stall:` lines from Next and no failure.

## The Positioning test (2026-12-12)

Reported after #254: `intelligence-context.spec.ts`, "Positioning lists the futures…", failed now
and then locally. After Gold was picked, the page read `[scrollTop, scrollHeight]` as `[0, 940]`
instead of `[220, 940]`.

**Cause: a test race, and Playwright's retry did the scroll.** Opening a section mounts it with a
240ms ease-in (`section-in` in `layout.module.css`, `translate: 0 4px` on expo-out), so its last
frames still move it by thousandths of a pixel. The test's settle check reads `scrollHeight`,
which a translate does not change, so it scrolled to the end and clicked Gold while the section
was still moving. Playwright compares a target's rectangle exactly across two frames, so it found
the row "not stable" and retried. Its retries scroll the target with `if-needed`, then
`block: "end"`, then `center` and `start`. The row is 431px down a 940px page, so `end` lands at 0.

No product code scrolls. Instrumented runs logged the scroll before `pointerdown`, with the URL
unchanged, and no call to a scroll or focus method. The section's rectangle converged from -44.2007
to -44.2031px until `animationend`, and every failing trace shows "element is not stable" before the
retry. #254 searched Next's `replaceState` because a scroll event is dispatched a frame late, after
the click had changed the address. The calendar merge (#256) did not change this test.

**Fix, in the test.** `openIntelligence` (`tests/e2e/fixtures.ts`) returns once the opened section's
own animations have finished (`getAnimations()`). Every Intelligence test now acts on a section at
rest. There is no new timeout.

| Run, desktop                                                                    | Before                    | After      |
| ------------------------------------------------------------------------------- | ------------------------- | ---------- |
| The test's steps up to the switch, then a look 300ms later, at rest             | 22 of 60 failed, 220 to 0 | 60 of 60   |
| The same, ten busy loops                                                        | 60 of 60                  | 60 of 60   |
| The unchanged test with the section's entrance stretched to 900ms               | 12 of 12 failed, 220 to 0 | 12 of 12   |
| The same at 400ms                                                               | 5 of 12 failed            | 12 of 12   |
| The unchanged test, at rest                                                     | 100 of 100                | 100 of 100 |
| The three Intelligence specs, 15 times each on desktop and phone, load 23 to 30 | 311 of 315, see below     |            |
| The same, ten busy loops (load 17)                                              |                           | 315 of 315 |
| The same, twenty busy loops (load 31 to 35)                                     |                           | 315 of 315 |

It failed locally and passed in CI because the click has to land in the animation's last frames.
Loaded, the page reaches the click later, which is why ten busy loops did not reproduce it. The
unchanged test reaches the click later too, after three more checks. The stretch is an init script
that sets `--duration-standard`, and the test body is unchanged.

**Timeouts in the same runs, not this cause.** Before the fix, under load, four 30 second timeouts
(Positioning, the outlook card, Calendar's Ask Era and Funding's reload) and three Positioning
timeouts at the start of a run fell while Next stalled. Its health probe took 8 to 10 seconds (p99),
with 13 and 21 `stall:` lines and as little as 46MB free. Afterwards, with no stall, at a higher
load of 31 to 35, 315 of 315 passed. Each stall was an environment event, as in
[the 18 second stall](#the-18-second-stall), and this change does not touch it.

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
- The settings Wallets skeleton still moves what is below it on a phone (quality gaps).
- The 359px drag was caught 0.41px short of failing, not forced, so that row rests on the
  mechanism and the instrumented reading.
- Three workers do not make a machine with a load above 40 reliable.
- The garbage collection fault was measured on Node, not on Cloudflare's runtime.
- Other tests that open a view with an entrance animation and click at once can meet Playwright's
  retry scroll in the same way. Only Intelligence's sections wait for theirs.
- The Next stalls under load (8 to 10 seconds) are not explained.
