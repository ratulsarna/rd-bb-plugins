<sub>[Iris](../README.md) / [Docs](README.md) / Files and media</sub>

# Files and media

Two things Iris does outside a card: it shows the screenshots and clips a reply links, and it opens data files from a file tab.

**On this page**

- [Screenshots a reply links](#screenshots-a-reply-links)
- [Open data files with Iris](#open-data-files-with-iris)

## Screenshots a reply links

Agents link their proof as files: `shots/home.png`, `[after](out/settings-after.webp)`, `$BB_THREAD_STORAGE/run.mp4`. With **Show linked screenshots** enabled, Iris draws a row of thumbnails above the reply. It does this in every thread, including worker threads that never learned Iris.

| What | How it works |
|---|---|
| File types | png, jpg, jpeg, webp, gif, mp4, mov |
| Paths | workspace paths, absolute paths or thread storage |
| A click | opens them [full screen](cards.md#images-open-full-screen), with arrows between the files |
| Before and after | two files that pair up, `x-before.png` and `x-after.png` or `before/x.png` and `after/x.png`, share one tile that opens them side by side in [Compare](https://vburojevic.github.io/bb-plugin-iris/#/Compare) |
| Turn it on | the `mediaStrip` [setting](settings.md) |

The details:

- Nothing is drawn for a reply that links no such file, or whose own Iris card already shows them. Markdown image embeds (`![alt](x.png)`) stay with bb, which draws them itself.
- At most a dozen thumbnails, then a "+N" tile that opens the rest full screen. A file that is missing or can't be read leaves no tile.
- Nothing is read for replies that aren't on screen. Each reply's text is read once, by its message id, and remembered. Videos stream with byte ranges instead of loading whole.
- Files load from the same places as every card: the thread's workspace, its thread storage and the thread storage of threads in the same project.

## Open data files with Iris

Iris is an optional viewer under a file tab's **Open with** menu.

| File | Draws as |
|---|---|
| CSV, TSV, JSON Lines | [DataGrid](https://vburojevic.github.io/bb-plugin-iris/#/DataGrid) |
| HAR | [Waterfall](https://vburojevic.github.io/bb-plugin-iris/#/Waterfall) |
| `.cpuprofile` | [Flamegraph](https://vburojevic.github.io/bb-plugin-iris/#/Flamegraph) |
| `lcov.info` | [Coverage](https://vburojevic.github.io/bb-plugin-iris/#/Coverage) |
| JSON | [Json](https://vburojevic.github.io/bb-plugin-iris/#/Json) tree |
| `.iris` | the card it holds, following the file as it changes |

bb's own preview stays the default for each of these files:

- At load, Iris sets bb's preview as the pick for any of them you haven't picked yet, once, and never changes a pick you made.
- To make Iris the default for a type, pick it in Settings, Files, File openers.
- bb doesn't tell a plugin which other plugins open a type. If another installed viewer was the Automatic default for one of these types, it becomes bb's preview too; pick that viewer again in the same place.

A file too large to draw (over 8 MB, or 2 MB for JSON) says its size and offers bb's preview instead. Iris opens files that belong to a thread. Try the viewers on sample files in the [playground](https://vburojevic.github.io/bb-plugin-iris/#/play?open=test-runs.csv).

<br>

<sub>Previous: [Working with cards](cards.md) · Next: [Agents](agents.md)</sub>
