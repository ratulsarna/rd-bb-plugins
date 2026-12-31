<sub>[Iris](../README.md) / [Docs](README.md) / Security · [Local fork](../NOTICE)</sub>

# Security

A card is markup an agent wrote. Its expressions run in an interpreter with no `eval`. It reads the thread's files, bb's own data for the thread and what other plugins publish to cards, and it makes no network requests of its own. The one thing in a card that can run a program is a [Command](#commands), and only after the person confirms it.

**On this page**

- [Expressions](#expressions)
- [Files](#files)
- [bb data and plugin feeds](#bb-data-and-plugin-feeds)
- [Network](#network)
- [Document previews](#document-previews)
- [Pages and apps](#pages-and-apps)
- [Commands](#commands)
- [App previews](#app-previews)
- [Setting names](#setting-names)
- [Known limit](#known-limit)

## Expressions

Expressions run in a tree-walking interpreter: no `eval`, no globals, no prototype access, and a step budget per evaluation. Only functions Iris registers can be called.

## Files

`load()`, `<Snippet>` and `<Image>` read only:

- the thread's workspace,
- its thread storage,
- sibling threads' storage folders in the same project.

They read through the plugin's server, up to 8 MB, with symlinks resolved against the allowed root.

Players, PDFs and fonts stream through a bb preview lease scoped to that same root, which bb checks on every request and which expires after an hour.

## bb data and plugin feeds

Files are not all a card reads:

- `load("bb:<source>")` reads bb's own data through the plugin's server: the card's thread and its terminals, the threads it started and when they worked or waited, its project's threads, worktrees, branch and pull request, and this bb's plan usage, machines and installed plugins. `bb:machines` counts the threads running on each machine without naming any. One source looks further: `bb:waiting?scope=all` lists what waits on you in every project: each thread's title, id and project, what kind of answer it waits for, the words of its question and since when. Nothing else from that thread. Every source is on [Live data](live-data.md#every-bb-source).
- `load("plugin:<id>/<name>")` reads what an installed plugin publishes for cards under its `/iris/` routes, fetched from bb itself and capped at 4 MB. Any card in any thread can read such a feed, so its author decides what goes in it ([Plugin authors](plugin-authors.md#what-to-keep-out-of-a-feed)).

`bb:prs` and `bb:since` ask GitHub through the `gh` CLI on the machine bb runs on, with your sign-in. The command is always `gh pr list` in the thread's own checkout, run without a shell. A card picks only the state, author, label and count, each checked first, and can't name another repository.

Both only read. A feed is fetched with a plain GET, and no `bb:` source changes anything.

## Network

Cards make no network requests of their own. A web image or media file loads only when its full URL is written in the block, and an `<AppPreview>` page only once you press Load.

The same goes for images in Markdown. Text a card loads or builds from data, such as a README, draws as Markdown, but its images become links, its HTML keeps only plain formatting tags, and a Mermaid diagram that names an address, an image or HTML shows as code. Images you see in a card's text were typed in the block.

With `webLookups` on (the default), Iris's server looks up map places and tiles (OpenStreetMap, Photon) and photos (Wikimedia Commons) for `<Map>` and `<PhotoSearch>`, so the place names and search words written in those cards reach those services. Turn `webLookups` off to disable those services ([Settings](settings.md)).

## Document previews

**An HTML preview can run JavaScript and contact other sites automatically.** This applies to both `iris-preview` and `inline-vis`. A closed block runs as it approaches the viewport. An HTML file can also run when opened in the sidebar. Keep private data out of any report that loads third-party code. The `webLookups` setting only controls Iris’s map and photo services.

The preview iframe has an opaque origin, allows scripts and forms, and sends no referrer. It receives BB theme values. Iris listens for sizing, Escape and HTTP or HTTPS links from the frame. Opening a link in a new tab requires focus and user activation. Previews get no Iris actions, saved app storage or access to the composer. Use [an app](#pages-and-apps) for a self-contained interactive tool with saved values.

File directives read UTF-8 HTML or Markdown up to 5 MiB from the current workspace or that thread’s storage. Absolute paths and parent segments are rejected. BB renders Markdown using the file’s location for links and images. HTML uses BB’s ordinary file URLs for relative resources. Iris creates no temporary workspace link for a document.

When BB’s `inlineVisEmbedAssets` experiment is on, Iris embeds supported local images, fonts, audio, video, captions, scripts and stylesheets in file previews. It resolves references within the selected folder and checks extensions before reading. It skips arbitrary files such as environment settings. Embedding is limited to 256 files, four levels of CSS references and 16 MiB of source assets including repeated copies. Other references stay in the page and may fail to load, especially over BB Connect. Runtime requests such as `fetch()` still use the browser.

Recently opened files can appear from a bounded in-memory cache while BB reads them again. A missing file clears its copy. A failed refresh shows a warning and Retry. The browser stores recent frame heights under hashed identifiers. It does not save the preview’s JavaScript state.

## Pages and apps

```` ```iris-app ```` pages and ```` ```iris-react ```` apps run in a sandboxed iframe with an opaque origin and a no-network content policy injected before any of their markup.

- Sending a message never happens from the page alone: Iris shows the exact text in a bar outside the frame, and only a click on its Send button sends it.
- A picker answer goes back at once only right after a click inside the page; any other answer waits in that bar.
- Insert, copy and open a link act only right after a click inside the page.

Iris saves a thread app’s `localStorage` with its card in BB. The React helper `useStored` writes there too. The thread’s agent can read these values through [`iris_cards`](agents.md#read-back-what-the-person-set-and-set-it), even if you never press Send. Keep secrets out of the app.

## Commands

`<Command>` shows a shell command an agent suggests. A command runs as the person, with everything they can do, so Iris treats its text as hostile and leaves the decision to the person.

**What starts a run.** Only the person, in two steps: Run on the card, then Run in a dialog Iris draws.

- Both buttons ignore clicks made by a script. The dialog's Run also waits a moment after it opens, so a double click on the card can't answer it, and the focus starts on Cancel.
- The dialog is a modal in the browser's top layer, so nothing a card draws can cover it.
- One confirmation runs one command once. It is spent before bb is asked. If bb's answer is lost, Iris looks the terminal up by the id it chose and does not start another.
- Nothing runs by itself: not when the card draws, not while the reply streams, not after a reload. After a reload the card only looks for the terminal it already started.

**What can't start one.** Iris has no RPC, agent tool, CLI command, HTTP route or card action that runs a command, so an agent or another plugin has nothing in Iris to call. The run goes from the card's own code to bb's terminals, in the person's bb session. `iris-app` pages and `iris-react` apps run in sandboxed frames, and Iris takes no message from them that runs or confirms a command.

**What the person sees.**

- The dialog shows the exact text that will run and keeps it. If the agent changes the card meanwhile, the text on screen is still what runs. A command longer than its box must be scrolled to its end first.
- The folder and the machine come from bb, read again at the click and once more when you confirm: if the thread moved in between, nothing runs. A card can't choose them. The agent's description and risk word are labeled as the agent's note.
- Line ends, tabs and long runs of spaces are drawn as marks.
- A command with hidden characters (controls, escape sequences, zero-width characters, bidirectional overrides) shows them in place. Iris won't run it or copy it.
- Lookalike letters, such as a Cyrillic letter in an English word, are marked with their code. They don't stop a run, since a file name may need them.
- A command built from a file, a feed or an input can be copied but not run: only one written out in the card runs, so data can't put its own text into it. In a card that itself comes from a file (a file card, a file pin or an opened `.iris` file), commands are copy only, also after you pin it or open it in the side panel.

**Afterwards.** The command runs in a new terminal of the thread, visible in bb's terminal panel. The card reads the end of its output and draws it as text. Stop sends Ctrl-C, and Force stop closes the terminal. Neither undoes what the command already did.

Outside a bb thread, a Command offers only Copy, and its Run button is off.

> [!IMPORTANT]
> Iris points out a few things it recognizes, such as deleting files or piping a download into a shell. No warning does not mean a command is safe. Read it as you would before pasting it into a terminal.

## App previews

`<AppPreview>` shows a running web app inside the card. That page is code nobody reviewed, so:

- Nothing loads until you press Load, and the button names the address. If the block changes to another server, you are asked again.
- Only http and https addresses load, and only https outside this machine. An address with a user name or password in it is refused.
- bb is refused at every address Iris can recognize as bb's own: the one you are on, the one its server reports, and localhost on the same port. A name Iris can't know, such as this machine's name on a private network while you view bb on localhost, passes that check. bb's own pages then stop it, since they forbid every page to frame them (`frame-ancestors 'none'` and `X-Frame-Options: DENY`). A frame that still ends up on a page of the address you are on is closed.
- The frame may run scripts, submit forms and keep its own origin, which dev servers need. It can't open windows or dialogs, start downloads, move the page around it, or use the camera, microphone, location or clipboard. It gets no referrer.
- Where the browser supports it (Chromium), the frame starts without your cookies and storage. Other browsers send the ones they hold for that address, and on localhost every port shares them.
- Iris sends the page no messages and listens to none.
- After you press Load, the plugin's server asks a localhost address whether it answers and allows framing. It asks this machine only, follows at most three redirects on it, and passes on yes or no, never the page.
- A localhost address points at the wrong machine when you view bb from elsewhere, so there the card asks for a shared address instead.

## Setting names

`<EnvCheck>` compares which settings exist, never what they hold. Whatever could be a value is dropped as the card reads its data, before it draws anything, and the card says how many entries it dropped. `iris_check` fails such a block without repeating the value.

This can't take a value back out of the block: the agent's reply still holds the text it wrote. A plain word can't be told from a password either: one written as a note, a caption, an environment or a setting's name is shown.

## Known limit

> [!NOTE]
> A sandboxed page can still navigate itself, so it could send away data it already holds. A page also sees the values you enter and its saved app data. Keep secrets out of apps.

<br>

<sub>Previous: [Settings](settings.md) · Next: [Development](development.md)</sub>
