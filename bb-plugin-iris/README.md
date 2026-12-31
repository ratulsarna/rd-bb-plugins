<h1><a href="https://vburojevic.github.io/bb-plugin-iris/"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/mark-dark.svg"><img src="docs/readme/mark-light.svg" width="26" height="26" alt=""></picture></a>&nbsp;Iris</h1>

**Live, interactive UI in every agent reply.** Iris is a [bb](https://getbb.app) plugin: agents write a short `iris` block, and bb draws it as a card with charts to hover, sliders that recompute and pickers that wait for you.

```sh
bb plugin install iris
```

[Website](https://vburojevic.github.io/bb-plugin-iris/)&emsp;&emsp;[Playground](https://vburojevic.github.io/bb-plugin-iris/#/play)&emsp;&emsp;[Components](#components)&emsp;&emsp;[Docs](docs/README.md)&emsp;&emsp;[Releases](https://github.com/vburojevic/bb-plugin-iris/releases)

<p>
<a href="https://vburojevic.github.io/bb-plugin-iris/">
<picture>
<source media="(min-width: 601px) and (prefers-color-scheme: dark)" srcset="docs/readme/hero-dark.webp">
<source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/readme/hero-phone-dark.webp">
<source media="(max-width: 600px)" srcset="docs/readme/hero-phone-light.webp">
<img src="docs/readme/hero-light.webp" width="100%" alt="A bb window with a thread open. The agent answered a question about checkout latency with a card: three metrics, an area chart of p95 over eight releases, and a slider for the cache hit rate. The thread's status card is pinned in the sidebar.">
</picture>
</a>
</p>

**On this page:** [How it works](#how-it-works), [what agents show](#answers-you-can-read-at-a-glance), [safety and cost](#safe-by-design-light-on-context), [install](#install), [components](#components), [docs](#docs), [development](#development).

## How it works

**Agents write a few lines of markup.** bb draws a card you can use, as the reply streams in.

```iris
<state seats={10} plan="Pro" />
<let price={(plan == "Pro" ? 29 : 12) * seats} />
<Card title="Estimate" icon="calculator">
  <Row>
    <Segmented bind="plan" options={["Basic", "Pro"]} />
    <Slider bind="seats" min={1} max={50} label="Seats" />
  </Row>
  <Row>
    <Metric label="Per month" value={price} format="usd" />
    <Metric label="Per year" value={price * 12 * 0.85}
            format="usd" note="15% off yearly" />
  </Row>
</Card>
```

<p align="center">
<picture>
<source media="(prefers-reduced-motion: no-preference) and (prefers-color-scheme: dark)" srcset="docs/readme/how-dark.webp">
<source media="(prefers-reduced-motion: no-preference)" srcset="docs/readme/how-light.webp">
<source media="(prefers-color-scheme: dark)" srcset="docs/readme/how-still-dark.webp">
<img src="docs/readme/how-still-light.webp" width="560" alt="That block arriving in a reply. The Estimate card draws tag by tag, then a pointer drags the seats slider from 10 to 24 and picks the Basic plan, and both prices recompute.">
</picture>
</p>

That block, as bb draws it. [Open it in the playground](https://vburojevic.github.io/bb-plugin-iris/#/play?c=PHN0YXRlIHNlYXRzPXsxMH0gcGxhbj0iUHJvIiAvPgo8bGV0IHByaWNlPXsocGxhbiA9PSAiUHJvIiA_IDI5IDogMTIpICogc2VhdHN9IC8-CjxDYXJkIHRpdGxlPSJFc3RpbWF0ZSIgaWNvbj0iY2FsY3VsYXRvciI-CiAgPFJvdz4KICAgIDxTZWdtZW50ZWQgYmluZD0icGxhbiIgb3B0aW9ucz17WyJCYXNpYyIsICJQcm8iXX0gLz4KICAgIDxTbGlkZXIgYmluZD0ic2VhdHMiIG1pbj17MX0gbWF4PXs1MH0gbGFiZWw9IlNlYXRzIiAvPgogIDwvUm93PgogIDxSb3c-CiAgICA8TWV0cmljIGxhYmVsPSJQZXIgbW9udGgiIHZhbHVlPXtwcmljZX0gZm9ybWF0PSJ1c2QiIC8-CiAgICA8TWV0cmljIGxhYmVsPSJQZXIgeWVhciIgdmFsdWU9e3ByaWNlICogMTIgKiAwLjg1fQogICAgICAgICAgICBmb3JtYXQ9InVzZCIgbm90ZT0iMTUlIG9mZiB5ZWFybHkiIC8-CiAgPC9Sb3c-CjwvQ2FyZD4) to change it. For a longer look, [watch a recorded bb thread](docs/demo.mp4) where the person hovers a chart, drags a what-if slider and tunes a decision.

1. The agent writes an `iris` block in its reply: JSX-style markup with state, derived values and data loaded from files.
2. Before it sends, `iris_check` reads the block's files, moves every input and returns an outline of the card.
3. bb streams the reply and draws each tag as it arrives.
4. You use the card. Inputs recompute it in place, a live card reads its data again every 2 seconds, and a button or a picker sends your answer back to the agent.

A broken part shows a readable error with an **Ask to fix** button while the rest of the card renders. The same steps as a diagram, with every agent tool, are on [Agents](docs/agents.md).

## Answers you can read at a glance

**Status, proof and data come back as cards.** The answer is in a sentence or two above them.

<p>
<picture>
<source media="(min-width: 601px) and (prefers-color-scheme: dark)" srcset="docs/readme/glance-dark.webp">
<source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/readme/glance-phone-dark.webp">
<source media="(max-width: 600px)" srcset="docs/readme/glance-phone-light.webp">
<img src="docs/readme/glance-light.webp" width="100%" alt="Four cards. A test run with its two failures first, each with a message and a line. Release criteria with their status on iPhone, iPad and Mac. Build 212 against 211, with what moved and by how much. A migration forecast with an ETA and a range.">
</picture>
</p>

Status reports, proof that work is done, PR and CI state, comparisons and plans each have a component made for them. These four are [Tests](https://vburojevic.github.io/bb-plugin-iris/#/Tests), [Acceptance](https://vburojevic.github.io/bb-plugin-iris/#/Acceptance), [Delta](https://vburojevic.github.io/bb-plugin-iris/#/Delta) and [Forecast](https://vburojevic.github.io/bb-plugin-iris/#/Forecast). [See every component.](#components)

## Your whole bb, in the chat

**Ask what's going on, and see it.** Pull requests, branches, machines, limits and everything that waits on you, read live from bb.

<p>
<picture>
<source media="(min-width: 601px) and (prefers-color-scheme: dark)" srcset="docs/readme/bb-dark.webp">
<source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/readme/bb-phone-dark.webp">
<source media="(max-width: 600px)" srcset="docs/readme/bb-phone-light.webp">
<img src="docs/readme/bb-light.webp" width="100%" alt="Four cards. Five pull requests, each with what blocks it, the failing one first. What happened since you last looked: two things waiting on you, one failure and what landed. Plan usage for two providers, with a warning that the current session runs out before it resets. A timeline with a lane per thread, showing work, a failure and time spent waiting on you.">
</picture>
</p>

These four are [PullRequests](https://vburojevic.github.io/bb-plugin-iris/#/PullRequests), [CatchUp](https://vburojevic.github.io/bb-plugin-iris/#/CatchUp), [UsageLimits](https://vburojevic.github.io/bb-plugin-iris/#/UsageLimits) and [ThreadTimeline](https://vburojevic.github.io/bb-plugin-iris/#/ThreadTimeline). [Inbox](https://vburojevic.github.io/bb-plugin-iris/#/Inbox) lists every question and approval across your projects, [GitGraph](https://vburojevic.github.io/bb-plugin-iris/#/GitGraph) shows how your branches stand, and [Machines](https://vburojevic.github.io/bb-plugin-iris/#/Machines) shows what runs where. They only read: nothing here answers, merges or stops anything. [Live data](docs/live-data.md) says what each one reads.

## Decisions you make in place

**When an agent needs your call, it opens a picker that waits for you.** Inputs recompute a card as you move them, and buttons put text in your composer.

<p>
<picture>
<source media="(min-width: 601px) and (prefers-color-scheme: dark)" srcset="docs/readme/decide-dark.webp">
<source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/readme/decide-phone-dark.webp">
<source media="(max-width: 600px)" srcset="docs/readme/decide-phone-light.webp">
<img src="docs/readme/decide-light.webp" width="100%" alt="Four cards. Three job queues scored against weighted criteria. A three-step plan with files, risk and estimates, and buttons to change a step or approve. Recommendations to tick, two of them marked recommended. A code change with buttons to accept or reject it.">
</picture>
</p>

`iris_ask` opens a rich picker that waits for your answer, like bb's own ask mode. It can hold recommendations that each open to their evidence and risk, a ranked checklist, design variants you flip through in a large preview, a color with its contrast, marks drawn on a screenshot, comments on a spec, options compared in plain words, a code change to review line by line, or a list to put in order. Every kind is on [Agents](docs/agents.md#agent-tools).

Some steps need your hands. [Command](https://vburojevic.github.io/bb-plugin-iris/#/Command) shows a command you can run with a click, once you have read it and confirmed the folder and machine. [AppPreview](https://vburojevic.github.io/bb-plugin-iris/#/AppPreview) opens the app your agent just built, at phone, tablet and desktop size.

## Cards that stay current

**Live cards read bb itself and the files your agent writes, and keep reading.** Pin one and it stays beside the conversation.

<p>
<picture>
<source media="(min-width: 601px) and (prefers-color-scheme: dark)" srcset="docs/readme/live-dark.webp">
<source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/readme/live-phone-dark.webp">
<source media="(max-width: 600px)" srcset="docs/readme/live-phone-light.webp">
<img src="docs/readme/live-light.webp" width="100%" alt="Four live cards. The thread's status card with the agent's steps and an ETA. The threads it started, with their states. The context window split by category, with model and cost. The checkout's changed files with line counts.">
</picture>
</p>

- [Live data.](docs/live-data.md) A live card reads its files again every 2 seconds, and `load("bb:...")` reads bb itself: this thread and the ones it started, what waits on you, the branch's pull request, commits and changes.
- [Pins and alerts.](docs/pins.md) A pinned card stays in view while the chat scrolls on, and a pin can alert you when its condition turns true.
- [The status card.](docs/pins.md#the-status-card) The agent keeps one status card current, so "is it all done?" gets answered by looking.
- [Feeds from other plugins.](docs/plugin-authors.md) Any plugin can feed cards through a public data contract.

## Every card wears your theme

**Colors come only from the bb theme you already use.** The accent is the theme's primary, tones use its success, warning and danger colors, and nothing has a palette of its own. Switch themes and every card follows.

<p>
<picture>
<source media="(max-width: 600px)" srcset="docs/readme/themes-phone.webp">
<img src="docs/readme/themes.webp" width="100%" alt="The same card in three of bb's themes: bb Light, Ayu Mirage and bb Dark. Its metric, progress bar and status badges take each theme's colors.">
</picture>
</p>

## Take a card anywhere

**A card can leave the reply.** Copy it, open it in the browser, read it on a phone or keep it in a file.

- [Copy it as an image.](docs/cards.md#copy-a-card-as-an-image) One click puts a card on the clipboard as a PNG in your theme.
- [Open it in the browser.](docs/cards.md#take-a-card-to-the-browser) A card's toolbar opens it in the playground, ready to edit and share.
- [Open any image full screen.](docs/cards.md#images-open-full-screen) A click on a picture fills the window, with the card's other images a key or a swipe away.
- [Wrap long lines.](docs/cards.md#long-lines) Code, diffs and logs get a button when a line is too long to fit.
- [Load a Markdown file.](docs/cards.md#markdown-files) Notes or a changelog draw as formatted text inside a card.
- [Read it on a phone.](docs/cards.md#tables-at-every-width) A table too wide for its space stacks into one block per row.
- [Keep it in a file.](docs/live-data.md#a-card-that-lives-in-a-file) A card can live in a file the agent rewrites, and follows it.
- [See the screenshots a reply links.](docs/files-and-media.md#screenshots-a-reply-links) Enable **Show linked screenshots** to see thumbnails above replies.
- [Open data files as cards.](docs/files-and-media.md#open-data-files-with-iris) CSV, HAR, CPU profile, lcov, JSON and `.iris` files open from a file tab.
- [Run a small app.](docs/cards.md#apps) ```` ```iris-react ```` and ```` ```iris-app ```` blocks run full React or HTML apps in a sandbox with no network, styled like native cards.
- [Ask for a card.](docs/cards.md#ask-for-a-card) One click on any message asks the agent to show that answer as a card.

## Safe by design, light on context

**Agent-written markup runs with no `eval` and no network of its own.** Iris costs a thread you read about 3,100 tokens of context.

- **Expressions.** A sandboxed interpreter runs every expression under a step budget.
- **Network.** Cards make no requests of their own. A web image loads only when its URL is in the block, maps and photo searches go through Iris's server only while web lookups are on, and apps run in a sandbox with no network.
- **Commands.** A `Command` card never runs by itself. You see the whole command, the folder and the machine, and click twice.
- **Checks.** Agents verify each block with `iris_check`, which reads its files and moves every input.
- **Evals.** Every release passes an eval suite that runs real chat moments through an agent and scores whether it showed the right card. The recorded baseline is 94.7 of 100.
- **Context.** About 700 tokens in the threads your agents spawn, and nothing in hidden ones. Prop details and examples load only when an agent asks for them.

The details are on [Security](docs/security.md), [Evals](docs/development.md#evals) and [Settings](docs/settings.md#what-it-costs-in-context).

## Install

**One command.** It needs a Mac running bb 0.51 or later.

```sh
bb plugin install iris
```

Iris is listed in the [BB Community marketplace](https://github.com/get-bb/marketplace), so bb installs it by name. To install straight from this repository instead, following its release tags:

```sh
bb plugin install "git:https://github.com/vburojevic/bb-plugin-iris.git@^1.0.0"
```

New agent sessions learn Iris on their own, and the gallery appears in bb's sidebar under **Iris**. Sessions that were already running pick it up when they next start or resume. [Settings](docs/settings.md) covers which threads learn Iris and how to trial it in a few threads first.

<a href="https://github.com/vburojevic/bb-plugin-iris/releases/latest"><img src="https://img.shields.io/github/v/release/vburojevic/bb-plugin-iris?style=flat-square&label=release&color=57606a" alt="Latest release"></a> <a href="https://getbb.app"><img src="https://img.shields.io/badge/bb-0.51%2B-57606a?style=flat-square" alt="Needs bb 0.51 or later"></a> <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-57606a?style=flat-square" alt="Apache-2.0 license"></a>

> [!TIP]
> Try every component in your browser first. The [playground](https://vburojevic.github.io/bb-plugin-iris/#/play) runs Iris's real renderer, with a live editor and links you can share.

## Components

Layout, charts, data grids, diagrams, code and diffs, test and coverage reports, eval runs, agent traces, flame graphs, plans, decisions, release summaries, maps, media, 3D, math, sheets, API inspectors, whiteboards and more.

<!-- atlas:start -->

<p>
<a href="https://vburojevic.github.io/bb-plugin-iris/#/components">
<picture>
<source media="(min-width: 601px) and (prefers-color-scheme: dark)" srcset="docs/readme/atlas-dark.webp">
<source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/readme/atlas-phone-dark.webp">
<source media="(max-width: 600px)" srcset="docs/readme/atlas-phone-light.webp">
<img src="docs/readme/atlas-light.webp" width="100%" alt="Twelve of the components, each drawn small over its name: Chart, Flamegraph, GeoHeatmap, Treemap, GitGraph, TestHistory, Compare, Waterfall, Graph, Heatmap, FunctionPlot and ErDiagram.">
</picture>
</a>
</p>

**168 components.** They come in 32 families. Open a family to see each card as it renders in bb. A picture opens the component's [live page](https://vburojevic.github.io/bb-plugin-iris/#/components), with its code and every prop.

<details>
<summary><b>Layout</b> · 8 components: Card, Stack, Row, Grid, Tabs, Tab, Details, Divider</summary>
<br>

<a href="https://vburojevic.github.io/bb-plugin-iris/#/Card"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Card.webp"><img src="docs/atlas/light/Card.webp" width="412" alt="Card: The frame for one idea: a titled surface with a toolbar (expand, export, source)."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Stack"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Stack.webp"><img src="docs/atlas/light/Stack.webp" width="412" alt="Stack: Children in a column with even spacing."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Row"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Row.webp"><img src="docs/atlas/light/Row.webp" width="412" alt="Row: Children side by side with equal widths; wraps on narrow screens."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Grid"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Grid.webp"><img src="docs/atlas/light/Grid.webp" width="412" alt="Grid: Tiles in a responsive grid."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Tabs"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Tabs.webp"><img src="docs/atlas/light/Tabs.webp" width="412" alt="Tabs: Switch between Tab children."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Tab"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Tab.webp"><img src="docs/atlas/light/Tab.webp" width="412" alt="Tab: One page inside Tabs."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Details"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Details.webp"><img src="docs/atlas/light/Details.webp" width="412" alt="Details: A collapsible section for secondary detail."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Divider"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Divider.webp"><img src="docs/atlas/light/Divider.webp" width="412" alt="Divider: A hairline between sections, optionally labeled."></picture></a>

</details>

<details>
<summary><b>Content</b> · 15 components: Text, Heading, Callout, Metric, Badge, Icon, KeyValue, List, Item, Link, Image, Progress, Gauge, Empty, QrCode</summary>
<br>

<a href="https://vburojevic.github.io/bb-plugin-iris/#/Text"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Text.webp"><img src="docs/atlas/light/Text.webp" width="412" alt="Text: Markdown prose: bold, italics, `code`, links, lists."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Heading"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Heading.webp"><img src="docs/atlas/light/Heading.webp" width="412" alt="Heading: A section heading inside a card."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Callout"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Callout.webp"><img src="docs/atlas/light/Callout.webp" width="412" alt="Callout: A highlighted note: a warning, a tip, the bottom line."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Metric"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Metric.webp"><img src="docs/atlas/light/Metric.webp" width="412" alt="Metric: One key number with a label, an optional change and a sparkline."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Badge"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Badge.webp"><img src="docs/atlas/light/Badge.webp" width="412" alt="Badge: A one to three word status chip."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Icon"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Icon.webp"><img src="docs/atlas/light/Icon.webp" width="412" alt="Icon: A Lucide icon."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/KeyValue"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/KeyValue.webp"><img src="docs/atlas/light/KeyValue.webp" width="412" alt="KeyValue: Labeled fields: settings, metadata, a summary."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/List"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/List.webp"><img src="docs/atlas/light/List.webp" width="412" alt="List: Rows with a title, detail, icon, trailing value and an optional click action."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Item"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Item.webp"><img src="docs/atlas/light/Item.webp" width="412" alt="Item: One row inside List."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Link"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Link.webp"><img src="docs/atlas/light/Link.webp" width="412" alt="Link: A link to a URL or a workspace file."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Image"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Image.webp"><img src="docs/atlas/light/Image.webp" width="412" alt="Image: An image from the workspace, thread storage or an https URL."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Progress"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Progress.webp"><img src="docs/atlas/light/Progress.webp" width="412" alt="Progress: A bar showing how far along something is."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Gauge"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Gauge.webp"><img src="docs/atlas/light/Gauge.webp" width="412" alt="Gauge: A dial for one value against a range."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Empty"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Empty.webp"><img src="docs/atlas/light/Empty.webp" width="412" alt="Empty: What to show when there is nothing: an icon, a line and an optional action."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/QrCode"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/QrCode.webp"><img src="docs/atlas/light/QrCode.webp" width="412" alt="QrCode: A link or text as a QR code to scan with a phone, with the link written out and a Copy button."></picture></a>

</details>

<details>
<summary><b>Data</b> · 8 components: Table, Json, SegmentedBar, Sparkline, Heatmap, CalendarHeatmap, DataGrid, Treemap</summary>
<br>

<a href="https://vburojevic.github.io/bb-plugin-iris/#/Table"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Table.webp"><img src="docs/atlas/light/Table.webp" width="412" alt="Table: Rows and columns with sorting, search, paging and number formatting."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Json"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Json.webp"><img src="docs/atlas/light/Json.webp" width="412" alt="Json: A collapsible JSON explorer for an object or a loaded file."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/SegmentedBar"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/SegmentedBar.webp"><img src="docs/atlas/light/SegmentedBar.webp" width="412" alt="SegmentedBar: Shares of one whole as a single bar with a legend."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Sparkline"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Sparkline.webp"><img src="docs/atlas/light/Sparkline.webp" width="412" alt="Sparkline: A tiny trend line for inline use."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Heatmap"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Heatmap.webp"><img src="docs/atlas/light/Heatmap.webp" width="412" alt="Heatmap: A grid of rows by columns, each cell colored by its value: eval scores by case and run, failures by suite and day, latency by route and region."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/CalendarHeatmap"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/CalendarHeatmap.webp"><img src="docs/atlas/light/CalendarHeatmap.webp" width="412" alt="CalendarHeatmap: Activity per day on a calendar grid, like a contributions graph."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/DataGrid"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/DataGrid.webp"><img src="docs/atlas/light/DataGrid.webp" width="412" alt="DataGrid: An explorer for large results (CSV, JSON, SQL; 10,000+ rows scroll smoothly): sort, filter per column, search, group with counts and sums, a quick pivot, column stats, copy as CSV."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Treemap"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Treemap.webp"><img src="docs/atlas/light/Treemap.webp" width="412" alt="Treemap: Sizes as nested boxes to zoom into: disk use, a bundle, a repository."></picture></a>

</details>

<details>
<summary><b>Charts</b> · 2 components: Chart, Distribution</summary>
<br>

<a href="https://vburojevic.github.io/bb-plugin-iris/#/Chart"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Chart.webp"><img src="docs/atlas/light/Chart.webp" width="412" alt="Chart: Line, area, bar, horizontal bar, pie, donut, scatter and radar charts in the theme's colors, with hover readouts, annotations and a table view."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Distribution"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Distribution.webp"><img src="docs/atlas/light/Distribution.webp" width="412" alt="Distribution: How values spread: every point when there are few, a histogram for more, a box from quantiles, with median, p90 and outliers marked."></picture></a>

</details>

<details>
<summary><b>Diagrams</b> · 3 components: Diagram, Tree, Graph</summary>
<br>

<a href="https://vburojevic.github.io/bb-plugin-iris/#/Diagram"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Diagram.webp"><img src="docs/atlas/light/Diagram.webp" width="412" alt="Diagram: A Mermaid diagram (flowchart, sequence, state, class, ER, gantt)."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Tree"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Tree.webp"><img src="docs/atlas/light/Tree.webp" width="412" alt="Tree: A collapsible tree: a file tree, a hierarchy, an outline."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Graph"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Graph.webp"><img src="docs/atlas/light/Graph.webp" width="412" alt="Graph: An interactive node-and-edge graph from data: dependency, call, module or service graphs."></picture></a>

</details>

<details>
<summary><b>Code</b> · 5 components: Code, Snippet, Diff, Logs, StackTrace</summary>
<br>

<a href="https://vburojevic.github.io/bb-plugin-iris/#/Code"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Code.webp"><img src="docs/atlas/light/Code.webp" width="412" alt="Code: A code block with syntax highlighting in bb's code theme."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Snippet"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Snippet.webp"><img src="docs/atlas/light/Snippet.webp" width="412" alt="Snippet: Lines of a real file from the workspace, read when the card renders; clicking opens the file."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Diff"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Diff.webp"><img src="docs/atlas/light/Diff.webp" width="412" alt="Diff: A unified diff for one file in bb's diff viewer, unified or split."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Logs"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Logs.webp"><img src="docs/atlas/light/Logs.webp" width="412" alt="Logs: Command output with real ANSI colors, line numbers, a filter and error lines marked."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/StackTrace"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/StackTrace.webp"><img src="docs/atlas/light/StackTrace.webp" width="412" alt="StackTrace: An error and its stack with your own frames highlighted and clickable; library frames fold away."></picture></a>

</details>

<details>
<summary><b>Project</b> · 21 components: Tests, Findings, Coverage, Benchmark, Delta, TestHistory, Changes, Commits, PullRequest, Environments, Threads, ThreadStatus, Pipeline, PullRequests, CatchUp, Inbox, Automations, Machines, ThreadTimeline, GitGraph, EnvCheck</summary>
<br>

<a href="https://vburojevic.github.io/bb-plugin-iris/#/Tests"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Tests.webp"><img src="docs/atlas/light/Tests.webp" width="412" alt="Tests: A test run: counts, failures first with messages and file links."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Findings"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Findings.webp"><img src="docs/atlas/light/Findings.webp" width="412" alt="Findings: Review, lint or type errors grouped by severity, each with file, line, detail and fix."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Coverage"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Coverage.webp"><img src="docs/atlas/light/Coverage.webp" width="412" alt="Coverage: Code coverage per file with the weakest files first."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Benchmark"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Benchmark.webp"><img src="docs/atlas/light/Benchmark.webp" width="412" alt="Benchmark: Before and after timings with the change and whether it improved."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Delta"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Delta.webp"><img src="docs/atlas/light/Delta.webp" width="412" alt="Delta: Before and after for any values: each row's change, its percent and whether it went the right way, with a tally of better, worse and same."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/TestHistory"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/TestHistory.webp"><img src="docs/atlas/light/TestHistory.webp" width="412" alt="TestHistory: Pass and fail per test across runs, with flaky tests (pass and fail flipping, or passing on retry) marked first, then failing ones and since when, then fixed ones."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Changes"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Changes.webp"><img src="docs/atlas/light/Changes.webp" width="412" alt="Changes: Files changed in this thread's checkout with +/- counts; each expands to its diff."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Commits"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Commits.webp"><img src="docs/atlas/light/Commits.webp" width="412" alt="Commits: This branch's commits since the default branch, newest first; each opens its changes."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/PullRequest"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/PullRequest.webp"><img src="docs/atlas/light/PullRequest.webp" width="412" alt="PullRequest: This branch's pull request: state, checks, review status, mergeability and a link."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Environments"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Environments.webp"><img src="docs/atlas/light/Environments.webp" width="412" alt="Environments: This project's worktrees: branch, threads in each, changed file count and pull request."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Threads"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Threads.webp"><img src="docs/atlas/light/Threads.webp" width="412" alt="Threads: Live status of bb threads: running, waiting on the person, done, failed."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/ThreadStatus"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/ThreadStatus.webp"><img src="docs/atlas/light/ThreadStatus.webp" width="412" alt="ThreadStatus: This thread at a glance, live: working, waiting on you, idle or failed."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Pipeline"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Pipeline.webp"><img src="docs/atlas/light/Pipeline.webp" width="412" alt="Pipeline: A CI run: runs, jobs and steps with status and duration, failures open."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/PullRequests"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/PullRequests.webp"><img src="docs/atlas/light/PullRequests.webp" width="412" alt="PullRequests: Several pull requests, live from GitHub through the gh CLI: what blocks each in a phrase, checks with the failing names a tap away."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/CatchUp"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/CatchUp.webp"><img src="docs/atlas/light/CatchUp.webp" width="412" alt="CatchUp: What happened in this project since the person last looked, live: waiting on them, failed, landed, decided, finished, still running, a few lines each."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Inbox"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Inbox.webp"><img src="docs/atlas/light/Inbox.webp" width="412" alt="Inbox: Everything that waits on the person in every thread and project, live, oldest first: what it asks, where, for how long; a tap opens the thread."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Automations"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Automations.webp"><img src="docs/atlas/light/Automations.webp" width="412" alt="Automations: Scheduled jobs: schedule in plain words, next run counting down, last result and a strip of recent runs with durations."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Machines"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Machines.webp"><img src="docs/atlas/light/Machines.webp" width="412" alt="Machines: bb's machines, live: connected or last seen, threads running, and load, memory and disk where given."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/ThreadTimeline"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/ThreadTimeline.webp"><img src="docs/atlas/light/ThreadTimeline.webp" width="412" alt="ThreadTimeline: A lane per thread over time: working, waiting on the person, idle, failed; with busy time and the longest wait."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/GitGraph"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/GitGraph.webp"><img src="docs/atlas/light/GitGraph.webp" width="412" alt="GitGraph: History as lanes: branches, merges and tags, how far each branch is ahead and behind, and which are not merged."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/EnvCheck"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/EnvCheck.webp"><img src="docs/atlas/light/EnvCheck.webp" width="412" alt="EnvCheck: Which settings (environment variables, secrets) exist in which environment: set, missing or different, required gaps first."></picture></a>

</details>

<details>
<summary><b>Agents</b> · 4 components: EvalReport, AgentTrace, ContextMeter, ToolCall</summary>
<br>

<a href="https://vburojevic.github.io/bb-plugin-iris/#/EvalReport"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/EvalReport.webp"><img src="docs/atlas/light/EvalReport.webp" width="412" alt="EvalReport: Eval cases across runs against a baseline: the score and its change, categories, and a case-by-run grid with regressions first."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/AgentTrace"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/AgentTrace.webp"><img src="docs/atlas/light/AgentTrace.webp" width="412" alt="AgentTrace: An agent run as a span tree on a timeline: model calls, tool calls and subagents with time, tokens, cost and errors."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/ContextMeter"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/ContextMeter.webp"><img src="docs/atlas/light/ContextMeter.webp" width="412" alt="ContextMeter: How full a session's context window is, split by category, with model, cost and how both moved over the session."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/ToolCall"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/ToolCall.webp"><img src="docs/atlas/light/ToolCall.webp" width="412" alt="ToolCall: One tool or MCP call: name and server, arguments, result, timing and retries, collapsed to one line until opened."></picture></a>

</details>

<details>
<summary><b>Debug</b> · 4 components: Flamegraph, Bisect, BlastRadius, Crashes</summary>
<br>

<a href="https://vburojevic.github.io/bb-plugin-iris/#/Flamegraph"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Flamegraph.webp"><img src="docs/atlas/light/Flamegraph.webp" width="412" alt="Flamegraph: A CPU profile as a flame graph: click a frame to zoom into it, search to highlight matches and their share, hover for self and total time, and the heaviest functions listed."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Bisect"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Bisect.webp"><img src="docs/atlas/light/Bisect.webp" width="412" alt="Bisect: A git bisect in flight: the commits from good to bad, each marked, the range still in play, the commit under test and about how many steps are left."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/BlastRadius"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/BlastRadius.webp"><img src="docs/atlas/light/BlastRadius.webp" width="412" alt="BlastRadius: What a change can break: each changed file with the files that import it, level by level, and the tests that reach it, as a tree."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Crashes"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Crashes.webp"><img src="docs/atlas/light/Crashes.webp" width="412" alt="Crashes: Crash or error groups ranked by the people they hit, new and regressed first: top frame, users, events, versions, a trend; a row opens to its stack."></picture></a>

</details>

<details>
<summary><b>Evidence</b> · 8 components: Acceptance, Compare, CompareGrid, Provenance, ActionLog, Claims, RunHistory, Sources</summary>
<br>

<a href="https://vburojevic.github.io/bb-plugin-iris/#/Acceptance"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Acceptance.webp"><img src="docs/atlas/light/Acceptance.webp" width="412" alt="Acceptance: Is it really done: each criterion with its status, a note and evidence that opens."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Compare"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Compare.webp"><img src="docs/atlas/light/Compare.webp" width="412" alt="Compare: A visual difference between screenshots, reference first: wipe (a draggable divider), side by side, blink, or diff (changed pixels marked, with a count)."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/CompareGrid"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/CompareGrid.webp"><img src="docs/atlas/light/CompareGrid.webp" width="412" alt="CompareGrid: Many before and after image pairs in a grid, each tile with its changed-pixel count and a status (changed, missing, same); sort and filter by change."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Provenance"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Provenance.webp"><img src="docs/atlas/light/Provenance.webp" width="412" alt="Provenance: Which build or revision is really installed or deployed where, from source to live, one stage per step."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/ActionLog"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/ActionLog.webp"><img src="docs/atlas/light/ActionLog.webp" width="412" alt="ActionLog: What you changed outside the repo (deleted, installed, moved, restarted, configured): size, when, and how to undo each, or that it can't be."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Claims"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Claims.webp"><img src="docs/atlas/light/Claims.webp" width="412" alt="Claims: Statements checked one by one: each with a verdict (confirmed, refuted, partly, unproven), its evidence, who checked it and what is true instead."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/RunHistory"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/RunHistory.webp"><img src="docs/atlas/light/RunHistory.webp" width="412" alt="RunHistory: One job, or several, run after run: a strip of runs colored by result and as tall as they took, the streak, the success rate, where it broke and what changed there."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Sources"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Sources.webp"><img src="docs/atlas/light/Sources.webp" width="412" alt="Sources: What an answer rests on: numbered sources with site or file, date and age, a quote and what each supports."></picture></a>

</details>

<details>
<summary><b>Planning</b> · 12 components: Plan, Steps, Timeline, Decision, Board, Roadmap, Estimate, Calendar, Status, DecisionLog, Tradeoffs, WorkGraph</summary>
<br>

<a href="https://vburojevic.github.io/bb-plugin-iris/#/Plan"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Plan.webp"><img src="docs/atlas/light/Plan.webp" width="412" alt="Plan: Steps of work with files, risk and estimates."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Steps"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Steps.webp"><img src="docs/atlas/light/Steps.webp" width="412" alt="Steps: A checklist of progress: done, current, todo, blocked."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Timeline"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Timeline.webp"><img src="docs/atlas/light/Timeline.webp" width="412" alt="Timeline: Dated events in order, newest or oldest first."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Decision"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Decision.webp"><img src="docs/atlas/light/Decision.webp" width="412" alt="Decision: Options scored against criteria with weights people can tune; the ranking updates live."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Board"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Board.webp"><img src="docs/atlas/light/Board.webp" width="412" alt="Board: A kanban board: cards in status columns."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Roadmap"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Roadmap.webp"><img src="docs/atlas/light/Roadmap.webp" width="412" alt="Roadmap: A Gantt chart of dated work in lanes, with milestones and a today line."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Estimate"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Estimate.webp"><img src="docs/atlas/light/Estimate.webp" width="412" alt="Estimate: Three-point estimates with P50 and P90 totals."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Calendar"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Calendar.webp"><img src="docs/atlas/light/Calendar.webp" width="412" alt="Calendar: Events on a month grid."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Status"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Status.webp"><img src="docs/atlas/light/Status.webp" width="412" alt="Status: Health of several workstreams: on track, at risk, off track, done."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/DecisionLog"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/DecisionLog.webp"><img src="docs/atlas/light/DecisionLog.webp" width="412" alt="DecisionLog: Decisions made so far: topic, what was decided, who decided, why and when, newest first, with topic filters and search."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Tradeoffs"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Tradeoffs.webp"><img src="docs/atlas/light/Tradeoffs.webp" width="412" alt="Tradeoffs: Two to five options compared in words: why each works, its risks, the effort, how easily it is undone and when it would be the better choice, one recommended."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/WorkGraph"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/WorkGraph.webp"><img src="docs/atlas/light/WorkGraph.webp" width="412" alt="WorkGraph: Tasks and what they wait on: what can start now, what blocks what and the longest chain left with its total."></picture></a>

</details>

<details>
<summary><b>Inputs</b> · 14 components: Slider, Stepper, Toggle, Segmented, Select, Radio, Checklist, Rank, ColorInput, Input, TextArea, DateInput, Rating, Button</summary>
<br>

<a href="https://vburojevic.github.io/bb-plugin-iris/#/Slider"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Slider.webp"><img src="docs/atlas/light/Slider.webp" width="412" alt="Slider: Pick a number on a range; the card recomputes live."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Stepper"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Stepper.webp"><img src="docs/atlas/light/Stepper.webp" width="412" alt="Stepper: A count with minus and plus buttons."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Toggle"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Toggle.webp"><img src="docs/atlas/light/Toggle.webp" width="412" alt="Toggle: An on/off switch."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Segmented"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Segmented.webp"><img src="docs/atlas/light/Segmented.webp" width="412" alt="Segmented: Pick one of a few short options."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Select"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Select.webp"><img src="docs/atlas/light/Select.webp" width="412" alt="Select: Pick one of many options from a menu."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Radio"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Radio.webp"><img src="docs/atlas/light/Radio.webp" width="412" alt="Radio: Pick one option, each with a detail line."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Checklist"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Checklist.webp"><img src="docs/atlas/light/Checklist.webp" width="412" alt="Checklist: Pick several options; the state is a list of the picked values."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Rank"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Rank.webp"><img src="docs/atlas/light/Rank.webp" width="412" alt="Rank: The person puts options in order: drag the grip, or the up and down buttons, or Alt and the arrow keys."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/ColorInput"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/ColorInput.webp"><img src="docs/atlas/light/ColorInput.webp" width="412" alt="ColorInput: Pick a color: a swatch that opens the system picker, a hex field, optional presets, and the contrast on each background it will sit on."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Input"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Input.webp"><img src="docs/atlas/light/Input.webp" width="412" alt="Input: A one-line text field."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/TextArea"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/TextArea.webp"><img src="docs/atlas/light/TextArea.webp" width="412" alt="TextArea: A multi-line text field."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/DateInput"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/DateInput.webp"><img src="docs/atlas/light/DateInput.webp" width="412" alt="DateInput: Pick a date (yyyy-mm-dd)."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Rating"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Rating.webp"><img src="docs/atlas/light/Rating.webp" width="412" alt="Rating: One to N stars."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Button"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Button.webp"><img src="docs/atlas/light/Button.webp" width="412" alt="Button: Runs an action: change state, put text in the composer, send it, copy, open a file or URL."></picture></a>

</details>

<details>
<summary><b>Pickers</b> · 6 components: FollowUps, Choices, Submit, Variants, Proposals, Variant</summary>
<br>

<a href="https://vburojevic.github.io/bb-plugin-iris/#/FollowUps"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/FollowUps.webp"><img src="docs/atlas/light/FollowUps.webp" width="412" alt="FollowUps: Suggested next prompts after a finished answer."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Choices"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Choices.webp"><img src="docs/atlas/light/Choices.webp" width="412" alt="Choices: Optional next steps after a finished turn as tappable cards; the pick goes into the composer."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Submit"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Submit.webp"><img src="docs/atlas/light/Submit.webp" width="412" alt="Submit: Only inside an iris_ask picker: sends the answer back to you."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Variants"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Variants.webp"><img src="docs/atlas/light/Variants.webp" width="412" alt="Variants: Design directions to flip through: one large preview at a time with a switcher, arrows and keys."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Proposals"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Proposals.webp"><img src="docs/atlas/light/Proposals.webp" width="412" alt="Proposals: You recommend some of N items and the person chooses: grouped choice cards that open to their evidence and risk, a note per item and one overall, Recommended, All and None quick picks, number keys to toggle, Cmd or Ctrl+Enter to send."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Variant"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Variant.webp"><img src="docs/atlas/light/Variant.webp" width="412" alt="Variant: One direction inside Variants: its preview is its children, or html for a sandboxed mock page."></picture></a>

</details>

<details>
<summary><b>Media</b> · 9 components: Gallery, Screens, Hotspots, Map, PhotoSearch, VideoPlayer, VideoCompare, AudioPlayer, ScreenFlow</summary>
<br>

<a href="https://vburojevic.github.io/bb-plugin-iris/#/Gallery"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Gallery.webp"><img src="docs/atlas/light/Gallery.webp" width="412" alt="Gallery: Images in a grid; a click opens one full screen with arrows, zoom and the caption."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Screens"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Screens.webp"><img src="docs/atlas/light/Screens.webp" width="412" alt="Screens: Screenshots as a matrix: one row per screen, one column per device, theme or locale, each tile with its label and an optional status."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Hotspots"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Hotspots.webp"><img src="docs/atlas/light/Hotspots.webp" width="412" alt="Hotspots: Numbered pins on an image; each opens its title and text."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Map"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Map.webp"><img src="docs/atlas/light/Map.webp" width="412" alt="Map: Places on an OpenStreetMap map with a numbered list beside it, fit to show them all; route joins them in order with distances."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/PhotoSearch"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/PhotoSearch.webp"><img src="docs/atlas/light/PhotoSearch.webp" width="412" alt="PhotoSearch: A real photo for a description, from Wikimedia Commons only, with its author and license credited under it."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/VideoPlayer"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/VideoPlayer.webp"><img src="docs/atlas/light/VideoPlayer.webp" width="412" alt="VideoPlayer: A video that streams and seeks: chapters on the scrubber and in a list, notes that jump to their time, frame stepping (, and . keys), speed 0.25-2x."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/VideoCompare"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/VideoCompare.webp"><img src="docs/atlas/light/VideoCompare.webp" width="412" alt="VideoCompare: Two videos on one timeline, reference first: one play and scrub control, side by side or wipe, frame steps (, and .), speed, and an offset that aligns them ([ and ] shift a frame)."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/AudioPlayer"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/AudioPlayer.webp"><img src="docs/atlas/light/AudioPlayer.webp" width="412" alt="AudioPlayer: Audio with a waveform drawn from the decoded file (click or drag to seek) and a transcript whose current line highlights and follows."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/ScreenFlow"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/ScreenFlow.webp"><img src="docs/atlas/light/ScreenFlow.webp" width="412" alt="ScreenFlow: A journey through an app as screenshots with labeled arrows, left to right, with branches; each opens full screen."></picture></a>

</details>

<details>
<summary><b>Design</b> · 8 components: DeviceFrame, Swatches, TypeSpecimen, MarkUp, Annotate, ThemePreview, AppPreview, MotionCurve</summary>
<br>

<a href="https://vburojevic.github.io/bb-plugin-iris/#/DeviceFrame"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/DeviceFrame.webp"><img src="docs/atlas/light/DeviceFrame.webp" width="412" alt="DeviceFrame: A screenshot inside a phone, tablet, Mac window or browser frame, drawn plainly with no brand artwork."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Swatches"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Swatches.webp"><img src="docs/atlas/light/Swatches.webp" width="412" alt="Swatches: Colors with names and their WCAG contrast ratio against each background you choose, marked pass or fail for AA and AAA, normal and large text."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/TypeSpecimen"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/TypeSpecimen.webp"><img src="docs/atlas/light/TypeSpecimen.webp" width="412" alt="TypeSpecimen: A font rendered at each size and weight with sample text, for checking a type scale."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/MarkUp"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/MarkUp.webp"><img src="docs/atlas/light/MarkUp.webp" width="412" alt="MarkUp: The person marks up an image: boxes, arrows and pins, each numbered with a note."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Annotate"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Annotate.webp"><img src="docs/atlas/light/Annotate.webp" width="412" alt="Annotate: A screenshot with numbered callouts: boxes drawn over regions, or pins, given in percent."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/ThemePreview"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/ThemePreview.webp"><img src="docs/atlas/light/ThemePreview.webp" width="412" alt="ThemePreview: A mock app screen drawn only from the theme you give it (primary, background, foreground, border, radius, font and more), following inputs live: bind ColorInput and Slider states to it to try a theme."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/AppPreview"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/AppPreview.webp"><img src="docs/atlas/light/AppPreview.webp" width="412" alt="AppPreview: The running web app in the card at phone, tablet and desktop size, with a path field and reload."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/MotionCurve"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/MotionCurve.webp"><img src="docs/atlas/light/MotionCurve.webp" width="412" alt="MotionCurve: Easing and spring curves moving the same shape side by side, to feel the difference, with Replay, sliders, and code for CSS, Motion and SwiftUI."></picture></a>

</details>

<details>
<summary><b>Math</b> · 2 components: Math, FunctionPlot</summary>
<br>

<a href="https://vburojevic.github.io/bb-plugin-iris/#/Math"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Math.webp"><img src="docs/atlas/light/Math.webp" width="412" alt="Math: TeX formulas typeset with KaTeX."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/FunctionPlot"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/FunctionPlot.webp"><img src="docs/atlas/light/FunctionPlot.webp" width="412" alt="FunctionPlot: Plots y = f(x) for one or more arrow functions over a domain, with a hover readout."></picture></a>

</details>

<details>
<summary><b>Live</b> · 2 components: LiveLog, LiveProgress</summary>
<br>

<a href="https://vburojevic.github.io/bb-plugin-iris/#/LiveLog"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/LiveLog.webp"><img src="docs/atlas/light/LiveLog.webp" width="412" alt="LiveLog: Tails a log file a running job keeps writing: ANSI colors, error lines marked, scrolls with new output and pauses when you scroll up."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/LiveProgress"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/LiveProgress.webp"><img src="docs/atlas/light/LiveProgress.webp" width="412" alt="LiveProgress: Progress of a running job read from a JSON file it rewrites: {done, total, label?, eta?} or {tasks: [...]}."></picture></a>

</details>

<details>
<summary><b>Learning</b> · 4 components: Quiz, Flashcards, Walkthrough, Timer</summary>
<br>

<a href="https://vburojevic.github.io/bb-plugin-iris/#/Quiz"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Quiz.webp"><img src="docs/atlas/light/Quiz.webp" width="412" alt="Quiz: Questions one at a time with options; each answer shows right or wrong and why."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Flashcards"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Flashcards.webp"><img src="docs/atlas/light/Flashcards.webp" width="412" alt="Flashcards: A deck to practice: click or Space flips a card, then sort it into Know it or Still learning (keys K and L, or the arrows)."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Walkthrough"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Walkthrough.webp"><img src="docs/atlas/light/Walkthrough.webp" width="412" alt="Walkthrough: A guided explanation one step at a time: a title, markdown and optional code with highlighted lines."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Timer"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Timer.webp"><img src="docs/atlas/light/Timer.webp" width="412" alt="Timer: A countdown (give seconds) or a stopwatch with laps."></picture></a>

</details>

<details>
<summary><b>Graphics</b> · 2 components: Scene, Shader</summary>
<br>

<a href="https://vburojevic.github.io/bb-plugin-iris/#/Scene"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Scene.webp"><img src="docs/atlas/light/Scene.webp" width="412" alt="Scene: A 3D scene in three.js the person can orbit (drag), zoom (scroll or pinch) and click."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Shader"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Shader.webp"><img src="docs/atlas/light/Shader.webp" width="412" alt="Shader: A Shadertoy-style fragment shader in WebGL2: write mainImage(out vec4 fragColor, in vec2 fragCoord) with iTime, iResolution, iMouse, iFrame, iTimeDelta, iDate, plus theme colors iPalette[0..3], iBackground, iForeground."></picture></a>

</details>

<details>
<summary><b>Sheets</b> · 1 component: Sheet</summary>
<br>

<a href="https://vburojevic.github.io/bb-plugin-iris/#/Sheet"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Sheet.webp"><img src="docs/atlas/light/Sheet.webp" width="412" alt="Sheet: An editable spreadsheet."></picture></a>

</details>

<details>
<summary><b>API</b> · 6 components: HttpExchange, Waterfall, ErDiagram, QueryPlan, SchemaDiff, ApiExplorer</summary>
<br>

<a href="https://vburojevic.github.io/bb-plugin-iris/#/HttpExchange"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/HttpExchange.webp"><img src="docs/atlas/light/HttpExchange.webp" width="412" alt="HttpExchange: One HTTP request and its response: method, URL, status, time, size, headers (secrets masked) and the body as a JSON tree or text."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Waterfall"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Waterfall.webp"><img src="docs/atlas/light/Waterfall.webp" width="412" alt="Waterfall: Network requests on a timeline: each bar split into queue, DNS, connect, TLS, wait and download, with DOMContentLoaded and Load lines."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/ErDiagram"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/ErDiagram.webp"><img src="docs/atlas/light/ErDiagram.webp" width="412" alt="ErDiagram: Tables, columns and relations drawn from schema text: SQL CREATE TABLE, a Prisma schema or a Convex schema.ts (format is detected)."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/QueryPlan"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/QueryPlan.webp"><img src="docs/atlas/light/QueryPlan.webp" width="412" alt="QueryPlan: A Postgres EXPLAIN (FORMAT JSON) plan as a collapsible tree: each node's own time (with ANALYZE) or cost as a bar, estimated against actual rows, and warnings for bad estimates, spills and big filtered scans."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/SchemaDiff"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/SchemaDiff.webp"><img src="docs/atlas/light/SchemaDiff.webp" width="412" alt="SchemaDiff: A database migration before it runs: each table with columns added, changed or dropped, every step marked destructive (loses data), risky (can fail, lock or break running code) or safe."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/ApiExplorer"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/ApiExplorer.webp"><img src="docs/atlas/light/ApiExplorer.webp" width="412" alt="ApiExplorer: An API from its OpenAPI 3 or Swagger 2 document (JSON): endpoints by tag with a filter."></picture></a>

</details>

<details>
<summary><b>Review</b> · 4 components: CodeTour, DocReview, Redline, DiffReview</summary>
<br>

<a href="https://vburojevic.github.io/bb-plugin-iris/#/CodeTour"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/CodeTour.webp"><img src="docs/atlas/light/CodeTour.webp" width="412" alt="CodeTour: A guided walk across real files: each step highlights lines in a workspace file with a markdown note."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/DocReview"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/DocReview.webp"><img src="docs/atlas/light/DocReview.webp" width="412" alt="DocReview: A spec, plan or doc (markdown) the person reads and comments on, block by block, then approves or asks for changes."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Redline"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Redline.webp"><img src="docs/atlas/light/Redline.webp" width="412" alt="Redline: A word-level redline of prose (docs, copy, specs): deletions struck, insertions marked inline."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/DiffReview"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/DiffReview.webp"><img src="docs/atlas/light/DiffReview.webp" width="412" alt="DiffReview: A change the person reviews: comments on any line or range, accept or reject per hunk, one overall note."></picture></a>

</details>

<details>
<summary><b>Terminal</b> · 3 components: TerminalReplay, DevServers, Command</summary>
<br>

<a href="https://vburojevic.github.io/bb-plugin-iris/#/TerminalReplay"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/TerminalReplay.webp"><img src="docs/atlas/light/TerminalReplay.webp" width="412" alt="TerminalReplay: Replays a recorded terminal session with its timing and real ANSI colors: play, pause, speed, scrub and markers."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/DevServers"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/DevServers.webp"><img src="docs/atlas/light/DevServers.webp" width="412" alt="DevServers: Live list of running dev servers and their ports: status, port links, pid, CPU, memory, uptime and log."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Command"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Command.webp"><img src="docs/atlas/light/Command.webp" width="412" alt="Command: A command the person can run with a click: they see it in full, confirm the folder and machine, and watch its output."></picture></a>

</details>

<details>
<summary><b>Whiteboard</b> · 1 component: Whiteboard</summary>
<br>

<a href="https://vburojevic.github.io/bb-plugin-iris/#/Whiteboard"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Whiteboard.webp"><img src="docs/atlas/light/Whiteboard.webp" width="412" alt="Whiteboard: A freeform canvas of sticky notes, groups, text and arrows."></picture></a>

</details>

<details>
<summary><b>Localization</b> · 1 component: StringsTable</summary>
<br>

<a href="https://vburojevic.github.io/bb-plugin-iris/#/StringsTable"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/StringsTable.webp"><img src="docs/atlas/light/StringsTable.webp" width="412" alt="StringsTable: Localized strings side by side: a row per key, a column per locale, each cell flagged when missing, untranslated, marked for review, with placeholders that don't match the source, or likely to truncate."></picture></a>

</details>

<details>
<summary><b>Files</b> · 4 components: FileTree, AssetGallery, PdfViewer, FontPreview</summary>
<br>

<a href="https://vburojevic.github.io/bb-plugin-iris/#/FileTree"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/FileTree.webp"><img src="docs/atlas/light/FileTree.webp" width="412" alt="FileTree: A real folder from the workspace or thread storage as a tree: file and folder sizes, git markers (A M D R U) from this checkout's changes, a filter and a Changed only toggle."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/AssetGallery"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/AssetGallery.webp"><img src="docs/atlas/light/AssetGallery.webp" width="412" alt="AssetGallery: Every image, SVG and app icon under a folder, grouped by kind, each with its pixel size and file size on a checkerboard."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/PdfViewer"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/PdfViewer.webp"><img src="docs/atlas/light/PdfViewer.webp" width="412" alt="PdfViewer: A PDF rendered page by page with pdf.js (pages draw as they scroll in): page count and jump, zoom, fit width."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/FontPreview"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/FontPreview.webp"><img src="docs/atlas/light/FontPreview.webp" width="412" alt="FontPreview: A font file (ttf, otf, woff, woff2) loaded as is: its names, format and metrics, editable sample text at any size, sliders for variable axes, and a grid of every glyph it maps."></picture></a>

</details>

<details>
<summary><b>Compute</b> · 1 component: Cells</summary>
<br>

<a href="https://vburojevic.github.io/bb-plugin-iris/#/Cells"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Cells.webp"><img src="docs/atlas/light/Cells.webp" width="412" alt="Cells: A notebook-like stack of named cells run by Iris's sandboxed interpreter, each showing its value (number, text, list, table or component)."></picture></a>

</details>

<details>
<summary><b>Time</b> · 3 components: TimeZones, Cron, DateDiff</summary>
<br>

<a href="https://vburojevic.github.io/bb-plugin-iris/#/TimeZones"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/TimeZones.webp"><img src="docs/atlas/light/TimeZones.webp" width="412" alt="TimeZones: A meeting planner across time zones: rows of people or places on a shared 24-hour scale, working hours shaded, and a slot the person drags (or moves with arrow keys) showing each local time."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Cron"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Cron.webp"><img src="docs/atlas/light/Cron.webp" width="412" alt="Cron: A cron schedule read as plain words, each field explained, and the next runs listed with how far away they are."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/DateDiff"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/DateDiff.webp"><img src="docs/atlas/light/DateDiff.webp" width="412" alt="DateDiff: Business days between two dates: working days, calendar days, weeks, weekends and the holidays skipped, over a day strip of the range."></picture></a>

</details>

<details>
<summary><b>Release</b> · 2 components: Release, ReleaseSummary</summary>
<br>

<a href="https://vburojevic.github.io/bb-plugin-iris/#/Release"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Release.webp"><img src="docs/atlas/light/Release.webp" width="412" alt="Release: One card for a release: version, build, overall state, platforms, checks, store or TestFlight state, blockers and a timeline."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/ReleaseSummary"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/ReleaseSummary.webp"><img src="docs/atlas/light/ReleaseSummary.webp" width="412" alt="ReleaseSummary: A finished release: name, version, one headline, a version, build and state per platform (released, in review, processing, failed) with its store or beta page, highlights, what to test, known issues and links (release notes, PR, CI run)."></picture></a>

</details>

<details>
<summary><b>Accessibility</b> · 1 component: AccessibilityAudit</summary>
<br>

<a href="https://vburojevic.github.io/bb-plugin-iris/#/AccessibilityAudit"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/AccessibilityAudit.webp"><img src="docs/atlas/light/AccessibilityAudit.webp" width="412" alt="AccessibilityAudit: An axe-core or Lighthouse accessibility report: counts by impact, failing rules grouped by impact or WCAG criterion, each with its nodes (selector, HTML, how it fails) and help link."></picture></a>

</details>

<details>
<summary><b>Geo</b> · 1 component: GeoHeatmap</summary>
<br>

<a href="https://vburojevic.github.io/bb-plugin-iris/#/GeoHeatmap"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/GeoHeatmap.webp"><img src="docs/atlas/light/GeoHeatmap.webp" width="412" alt="GeoHeatmap: A choropleth of countries or US states shaded by value in one accent hue, with a legend, hover readouts and a table view."></picture></a>

</details>

<details>
<summary><b>Tracking</b> · 3 components: Budget, Forecast, UsageLimits</summary>
<br>

<a href="https://vburojevic.github.io/bb-plugin-iris/#/Budget"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Budget.webp"><img src="docs/atlas/light/Budget.webp" width="412" alt="Budget: Spend against a limit: a meter per line, the total, a breakdown, the burn rate and when the limit is hit at it."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/Forecast"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/Forecast.webp"><img src="docs/atlas/light/Forecast.webp" width="412" alt="Forecast: Done counts over time as an ETA with a band from recent rates, a burn-down or burn-up, scope changes and plain words."></picture></a><a href="https://vburojevic.github.io/bb-plugin-iris/#/UsageLimits"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/atlas/dark/UsageLimits.webp"><img src="docs/atlas/light/UsageLimits.webp" width="412" alt="UsageLimits: Plan usage windows per provider, live from bb: percent used, time to the reset, and whether the pace lasts."></picture></a>

</details>

<!-- atlas:end -->

## Docs

| Page | What is in it |
|---|---|
| [Live data](docs/live-data.md) | How a card stays current, every `bb:` source, what happens when a refresh fails, and cards that live in a file |
| [Pins, alerts and the status card](docs/pins.md) | Pinning a card, the four places pins show, the status card an agent keeps, and alerts |
| [Working with cards](docs/cards.md) | Asking for a card, tables at every width, full-screen images, copying a card as an image, apps |
| [Files and media](docs/files-and-media.md) | The screenshots a reply links, and opening CSV, HAR, CPU profile, lcov, JSON and `.iris` files |
| [Agents](docs/agents.md) | The ten agent tools, the `bb iris` CLI, checks that read the real data, and reading back what the person set |
| [Plugin authors](docs/plugin-authors.md) | The data contract that lets any plugin feed live data to cards, and what to keep out of a feed |
| [Settings](docs/settings.md) | Every setting, which threads learn Iris, and what it costs in context |
| [Security](docs/security.md) | The expression interpreter, file and network limits, the sandbox for pages and apps, and a known limit |
| [Development](docs/development.md) | Building and testing from a checkout, the eval gate, the website, and how these pictures are made |

Every component also has a live page with its code and every prop on the [website](https://vburojevic.github.io/bb-plugin-iris/#/components).

## Development

```sh
npm install
npm test
bb plugin install . && bb plugin dev
```

`bb plugin dev` rebuilds and reloads Iris on every save. The other commands, the eval gate and the scripts that draw this page's pictures are on [Development](docs/development.md).

## License

[Apache-2.0](LICENSE)

<br>

<p align="center">
<a href="https://vburojevic.github.io/bb-plugin-iris/"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/mark-dark.svg"><img src="docs/readme/mark-light.svg" width="32" height="32" alt="Iris"></picture></a>
<br>
<sub>Made for <a href="https://getbb.app">bb</a> by <a href="https://github.com/vburojevic">Vedran Burojević</a>. <a href="https://vburojevic.github.io/bb-plugin-iris/#/play">Open the playground</a>.</sub>
</p>
