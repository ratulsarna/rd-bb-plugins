<sub>[Iris](../README.md) / [Docs](README.md) / Performance</sub>

# Performance in long conversations

The biggest wins come from sharing one composer subscription, grouping saved-state reads and skipping apps that pass through the viewport during a fast scroll. Opening a dense reply uses less memory. Visiting all its apps can still be expensive.

Measured on 2026-12-31 in headless Chromium 153.0.8010.12 on one Linux machine. The BB runs used a separate local instance of `0.52.2-deploy.20261229063103.11c6c0fc29fe`, a 1366 × 900 viewport, synthetic threads and the normal BB timeline. All timings below are observations on that machine. A 390 px viewport was also checked for interaction and layout. No physical phone was tested.

## Editing a draft

The local standalone fork already had the composer fix. This comparison uses original Iris v1.22.0 as the baseline. Both renderers used the same [fixture](../bench/render.tsx), [mock SDK](../bench/sdk.ts) and styles. Only the fork mounts the shared [composer bridge](../ui/composers.ts).

| 40 mounted cards, 60 simulated draft changes | Upstream v1.22.0 | Local fork |
|---|---:|---:|
| Composer subscribers | 40 | 1 |
| Total React render time | 353.1 ms | 2.3 ms |
| Total browser task time during the changes | 812.4 ms | 85.2 ms |

Each number is the median of five runs. The benchmark waits for mount, then delivers one change per animation frame. React Profiler measures cumulative render work. The user’s keypress also goes through BB’s editor, layout and painting. These totals cannot predict typing latency.

## Opening a conversation in BB

The card and app comparisons below use the standalone local fork `bc00d02` as the baseline. Each opening used a fresh browser context. We sampled two seconds after the last reply appeared, requested garbage collection, counted timer callbacks over the next two seconds and typed 60 characters into BB’s composer. The test checked that the whole draft arrived. Values are medians of three runs.

| Fixture and measurement | Before | After |
|---|---:|---:|
| One reply with 40 slider cards, saved-state requests | 40 | 3 |
| 120 mixed turns, saved-state requests on opening | 10 | 2 |
| 120 mixed turns, iframes on opening | 4 | 2 |
| 120 mixed turns, JavaScript heap on opening | 46.1 MB | 45.0 MB |
| One reply with 24 apps, iframes on opening | 24 | 4 |
| 24 apps, JavaScript heap on opening | 51.9 MB | 42.8 MB |
| 24 apps, timer callbacks in two seconds | 655 | 121 |

The 40-card reply exercises batches of 16, 16 and 8. The mixed thread uses a React app every seventh turn, an HTML app every fifth remaining turn and a slider otherwise. Its last reply has all three. The dense reply has eight React counters and sixteen HTML apps that update a label every 50 ms.

BB already removes distant turns. The 120-turn text-only control used 41.9 MB on opening with both versions. In the mixed thread the median of the three runs’ 95th percentile keydown-to-next-frame times was 15.5 ms before and 15.3 ms after. That small difference is within normal variation. The dense thread had one run at 31.7 ms after the change. This probe measures scheduling delay up to an animation callback and does not capture the time for pixels to reach the display.

## Scrolling and stopping

Each pass uses wheel input from the newest reply to the oldest and back. The test checks that it saw the headings of all 120 turns. Steps are 665 px with a 65 ms wait after each wheel action. Frame times are gaps between animation-frame callbacks in the main document. A smaller gap is better.

| Mixed thread, three passes in one tab | Before | After |
|---|---|---|
| New frames attached on each pass | 67, 68, 68 | 0, 0, 4 |
| 95th percentile frame gap on each pass | 33.2, 33.3, 33.2 ms | 16.7, 16.8, 16.8 ms |
| Longest frame gap across three passes | 66.8 ms | 133.3 ms |
| JavaScript heap after the third pass | 51.6 MB | 49.8 MB |

We continued the fork run to eight passes in the same tab. New frame counts were 0, 0, 4, 0, 0, 0, 2 and 0. Heap after collection rose from 48.0 MB after the first pass to 50.4, 50.4, 50.0 and 50.6 MB after the last four. At the end the document and listener counts matched the first pass. The longest frame gap was 150 ms, so a noticeable hitch is still possible. A short run with stable counts cannot rule out a long-term leak. Heap here is Chromium’s `JSHeapUsedSize` in decimal MB. It excludes native browser and GPU allocations.

[App startup](../ui/app-frame.tsx) waits until a finished app is within 240 px of view and scrolling has settled for 120 ms. Waiting pickers bypass this delay. In a separate test we used wheel input to land on 18 previously unseen apps across six openings of the dense reply. From the final scroll event to the first animation frame after the app reported its layout, the median was **229 ms for HTML** and **239 ms for React**. The slowest app took 572 ms. We checked each app’s expected text and screen position. Dependencies were already loaded from the visible apps.

## After visiting every app

The app keeps its live document as long as BB keeps that part of the conversation mounted. This preserves input, focus and transient JavaScript state. It also means a reply with many visited apps can keep them all alive. Use `localStorage` or `useStored` for state that must survive BB unloading a message.

A slower traversal through all 24 apps used 505 px wheel steps and a 300 ms pause. We checked that all 24 frames actually mounted. After the third pass the native-timer version had all 16 HTML labels still updating at the end of the reply. With [`iris.every`](cards.md#apps) only three were updating. Over two seconds that was 645 callbacks versus 117. Heap after collection was 54.2 MB and 54.7 MB respectively. The first pass with visual timers still had a 166.7 ms frame gap when loading apps.

Use `iris.every(ms, draw)` for visual updates. It schedules an animation frame and passes the current time, so a countdown can catch up after a pause. The browser controls offscreen scheduling. Native intervals, workers and arbitrary app logic can keep consuming CPU. Iris leaves browser timer IDs and semantics intact.

## Document previews compared with inline-vis

We ran the same synthetic conversations with one renderer enabled at a time in the isolated BB above. Both read legacy `inline-vis` messages with asset embedding off. Each dense reply has 24 HTML pages, each with one 100 ms interval. We sampled 1.5 seconds after the last heading appeared, requested garbage collection and counted callbacks for two seconds. The table gives medians of three fresh tabs. Heap measures JavaScript in the tab and excludes the rest of the browser’s memory.

| Opening one reply | Bundled inline-vis 0.1.0 | Iris 1.22.1-local.1 |
|---|---:|---:|
| File previews running | 24 | 3 |
| File previews, heap | 49.6 MB | 41.1 MB |
| File previews, timer callbacks | 481 | 60 |
| HTML blocks running | 24 | 3 |
| HTML blocks, heap | 49.7 MB | 41.6 MB |
| HTML blocks, timer callbacks | 482 | 60 |

We then used the same fast wheel steps as [the mixed thread](#scrolling-and-stopping). Every third reply was a file with a local script, stylesheet and image. The other replies were HTML blocks. Each of the three round trips reached both ends and covered all 120 headings.

| Fast scrolling, in pass order | Bundled inline-vis | Iris |
|---|---|---|
| New frames attached | 239, 216, 218 | 3, 3, 13 |
| 95th percentile frame gap | 33.3, 16.8, 16.8 ms | 16.8, 16.8, 16.8 ms |
| Longest gap | 233.3, 66.6, 50.1 ms | 116.6, 33.4, 100 ms |
| Heap after collection | 48.6, 48.0, 48.6 MB | 46.2, 47.0, 46.8 MB |

Most of the difference came from skipping frames while the conversation was moving. The first pass was smoother. Later passes had similar typical frame gaps, and Iris still had a 100 ms stall on the third pass.

The tradeoff is a short wait when stopping on an unseen page. We used wheel input to jump to nine unloaded file previews and nine unloaded HTML blocks. From the last scroll event to the first animation frame after the page reported its size, the median was 243 ms for a local file (168–299 ms) and 199 ms for a block (165–202 ms). These include the 120 ms settling delay. We checked that the expected page appeared at each stop. External resources can take longer.

**After visiting all 24 previews in one reply**, all 24 intervals still ran. At the end of one slow round trip with 505 px steps and 300 ms pauses, file previews used 52.3 MB and made 483 callbacks in two seconds. HTML blocks used 51.6 MB and made 485 callbacks. Iris keeps visited frames alive until BB removes their message, preserving form values and running scripts. For a busy report, prefer one page with several views and use animation frames for visual updates.

## Repeating the checks

Follow [development setup](development.md) first.

```sh
npm run test:browser
npm run bench -- 5 typing
npm run bench -- 1 stream many idle interact hover
npm run bench:stream
```

The renderer commands exercise isolated rendering, compilation and interaction. To repeat the BB measurements, use the [disposable BB](development.md#use-a-disposable-bb) and the fixtures described above. Use real wheel input and check the first and last headings. Directly setting the scroll position can leave BB pinned to its newest reply. Record fresh tabs separately from repeated passes, and keep foreground work on the test machine low.
