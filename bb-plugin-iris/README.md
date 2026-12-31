# Iris for BB

Iris renders interactive cards, HTML pages and React apps in a conversation. This is Ratul’s local fork of [Vedran Burojević’s Iris 1.22.0](https://github.com/vburojevic/bb-plugin-iris/tree/v1.22.0). The plugin ID is still `iris` so existing messages and saved cards keep working. Installing it replaces any other Iris installation in that BB instance.

## Try it

Ask the agent to “make an Iris card that lets me change the team size and see the monthly price.” A reply can contain this block.

````markdown
```iris
<state seats={8} />
<Card title="Team plan">
  <Slider bind="seats" label="Seats" min={1} max={40} />
  <Metric label="Per month" value={seats * 15} format="usd" />
  <Button onClick={insert("Use " + seats + " seats")}>Add to draft</Button>
</Card>
```
````

Use `iris-app` for a [self-contained HTML document](docs/cards.md#html-example) or `iris-react` for a [TSX module with a default component](docs/cards.md#react-example). The **Iris** panel has live examples. In a thread, `bb iris docs Index` lists every component and `bb iris docs React` shows the React kit.

## Document previews

Ask for an `iris-preview` block to show HTML that needs a web library or data. To display a file in a reply, put `::iris-preview{file="report.html"}` or `::iris-preview{file="notes.md"}` on its own line. The old `inline-vis` blocks and directives keep working. [Preview examples](docs/cards.md#document-previews) cover thread storage, height, source and sidebar controls.

**Preview scripts can make network requests as soon as the page is displayed.** They have no Iris storage, Insert or Send. Choose an app when you need those features. See [preview permissions](docs/security.md#document-previews).

## What changes in this fork

- **Drafts.** Insert and Explain append to the matching thread. Send queues the requested text in that thread and leaves your draft and attachments alone. HTML and React messages need confirmation outside the app.
- **State.** Input edits and app storage save to BB after 500 ms without another edit. Navigating away flushes pending edits. On a failed initial read, an app offers Retry before running. A sudden disconnect or client shutdown can still lose changes.
- **Apps.** Expand an app in place, then use Escape or **Exit full screen** to return. Use `useStored` or `localStorage` for values that must survive BB unloading old messages. [Cards and apps](docs/cards.md#apps) explains the visual timer.
- **Performance.** One composer subscription serves the window. Card reads are grouped. Passing apps while scrolling defers their startup. [Performance measurements](docs/performance.md) include cold scrolling, memory and remaining costs.
- **Defaults.** Balanced mode keeps the component catalog on demand. Thumbnails for links are opt-in through `mediaStrip`. The only file extension Iris claims is `.iris`. Opening a report in the sidebar leaves your HTML and Markdown file preferences intact.

**Keep secrets out of cards and apps.** The agent can read saved inputs and app storage through `iris_cards`. Map and photo lookups use a separate setting, `webLookups`, enabled by default. Read [what data a card can access](docs/security.md) before running unfamiliar apps.

## Install from this repository

From the repository root with Node, npm and the BB CLI available, build the plugin for the intended BB instance.

```sh
cd bb-plugin-iris
npm ci
npm run build
bb plugin doctor .
```

When you want to enable this checkout in that instance, run `bb plugin install . --yes`. Reload a linked development install with `bb plugin reload iris` after rebuilding. For an isolated test, see [development](docs/development.md).

### Switching from inline-vis

Once Iris is running, use `bb plugin disable inline-vis` in the same instance. This keeps the bundled plugin available for rollback. With both enabled, BB can ask which plugin to use for old directives. A saved choice can also affect which renderer gets an old block. The new `iris-preview` name always selects Iris. To restore the bundled renderer, enable `inline-vis` and select it for old messages or roll back Iris.

## Maintenance

The import starts at local commit `bc00d02` on top of [upstream `ba30298`](https://github.com/vburojevic/bb-plugin-iris/commit/ba30298b7f50797384f7a96e7c5da11631aed3d1). Document previews adapt [BB’s inline-vis at `11c6c0fc29fe`](https://github.com/get-bb/bb/tree/11c6c0fc29fe/plugins/inline-vis). See the [fork notes](docs/development.md#updating-the-fork), [Apache 2.0 license](LICENSE) and [attribution and MIT license](NOTICE).

[All documentation](docs/README.md) · [Building and previewing](docs/development.md) · [Settings](docs/settings.md) · [Agent tools](docs/agents.md)
