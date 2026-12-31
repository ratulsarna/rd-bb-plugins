<sub>[Iris](../README.md) / [Docs](README.md) / Files and media · [Local fork](../NOTICE)</sub>

# Files and media

Iris can show linked media above replies and render a saved card in a file tab.

**On this page**

- [Screenshots a reply links](#screenshots-a-reply-links)
- [Open a saved card](#open-a-saved-card)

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

## Open a saved card

A `.iris` file contains the markup you would put inside an Iris fence. Open one from the current thread’s workspace or storage to follow its contents as you edit it. **Open source in bb** switches to the built-in preview. If you previously chose a different file opener, select Iris from **Open with**.

Iris registers only for `.iris`. It leaves your existing file preferences alone. An explicit host, a different workspace or a link to specific lines uses BB’s own preview. Inputs in the file tab belong to that thread and workspace. Old file-tab values without a thread identifier are left untouched and are never applied across projects.

For data files, use `load()` in a card. [Live data](live-data.md) covers the available sources.

<br>

<sub>Previous: [Working with cards](cards.md) · Next: [Agents](agents.md)</sub>
