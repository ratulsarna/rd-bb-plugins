<sub>[Iris](../README.md) / [Docs](README.md) / Working with cards</sub>

# Working with cards

What every card does in a thread, beyond its own content: how it fits narrow and wide chats, how its images open, how to copy it, and how to ask for one.

**On this page**

- [Ask for a card](#ask-for-a-card)
- [Review a change](#review-a-change)
- [Run a command](#run-a-command)
- [Try the app](#try-the-app)
- [Take a card to the browser](#take-a-card-to-the-browser)
- [Tables at every width](#tables-at-every-width)
- [Long lines](#long-lines)
- [Markdown files](#markdown-files)
- [Images open full screen](#images-open-full-screen)
- [Copy a card as an image](#copy-a-card-as-an-image)
- [When part of a card is broken](#when-part-of-a-card-is-broken)
- [Apps](#apps)

## Ask for a card

**Show as an Iris card**, in a message's menu, asks the agent to redo that answer as a card. Select part of a message first to ask about just that part. The composer has the same command.

**Send** delivers only the card’s text to its own thread. If the agent is busy, the message waits for the next turn. Your unsent draft and attachments stay in the composer. **Insert** and **Explain** append to that thread’s draft, so open the thread first. Gallery actions preview their text without changing any draft.

Iris saves card inputs and app storage after a short pause and sends pending changes when you navigate away. If a save fails, Iris shows a warning. Closing the client before a write finishes can still lose the latest edit.

## Review a change

[DiffReview](https://vburojevic.github.io/bb-plugin-iris/#/DiffReview) shows a change you can answer line by line. Without a patch it reads the thread's own branch, live.

- Click a line number, or drag over a range, to comment on it. Accept or reject each part of the change, and add one note for the whole.
- **Add review to message** puts it all in your composer as text the agent can follow: the file and line, the line quoted, your comment and what you rejected. Nothing is sent until you send it.
- In a waiting picker, the same review is your answer.
- It never changes a file. The agent does that, after it reads your review.

## Run a command

When a step needs you, an agent can show it as a [Command](https://vburojevic.github.io/bb-plugin-iris/#/Command): the whole command, what it does and what it risks.

1. **Run** opens a question with the full command, the folder and the machine, as bb reports them.
2. **Run** again starts it in a new terminal in that thread. Its output shows in the card.
3. **Stop** ends it, and **Open terminal** shows it in bb.

A command never runs by itself, and never twice from one confirmation. Reloading the page shows the run you started and starts nothing. A command that isn't written out in the card, such as one read from a file, can only be copied. The rest is on [Security](security.md#commands).

## Try the app

[AppPreview](https://vburojevic.github.io/bb-plugin-iris/#/AppPreview) shows a running web app in the card at phone, tablet and desktop size, with a field for the path. It loads after you click **Load**, from this machine's own addresses or an address written in the card.

## Take a card to the browser

- **Open in the web playground**, in a card's toolbar, opens it in the [playground](https://vburojevic.github.io/bb-plugin-iris/#/play), ready to edit and share. The card's source travels after the `#` in the link, so no server sees it. Files and bb data the card loads stay on your Mac, so they show as pending there.
- **Iris: open the playground**, in bb's command palette, opens an empty editor.

## Tables at every width

- A table too wide for its space stacks into one block per row, headed by the row's number and name, with its status as a chip and its longest text under it.
- On a wide desktop chat it grows past the text column first, the way bb's own wide tables do.
- Values, subtitles and chart labels wrap instead of ending in an ellipsis.
- A Table that plainly holds checks and results, or numbers before and after, draws as [Acceptance](https://vburojevic.github.io/bb-plugin-iris/#/Acceptance) or [Delta](https://vburojevic.github.io/bb-plugin-iris/#/Delta). A Gallery of device screenshots draws as [Screens](https://vburojevic.github.io/bb-plugin-iris/#/Screens). `fit={false}` keeps them as they are.
- Status cards open with a one-line count and list what is blocked or waiting first. `order="given"` keeps your order.

## Long lines

`Code`, `Snippet`, `Diff`, `Changes`, `Logs`, `LiveLog`, `CodeTour` and `Walkthrough` show a **Wrap lines** button when a line is too long to fit. It wraps that view only.

## Markdown files

`<Text>{load("notes.md", {raw: true})}</Text>` draws the file's headings, lists, tables and code. Its images show as links, so opening a card never contacts a server named in a file ([Security](security.md#network)).

## Images open full screen

Click any image in a card or a waiting picker and it fills the window.

- Every other image of that card is a key, a swipe or a thumbnail away, including the pictures of the variants you haven't picked and the tabs you haven't opened.
- Switch from "This card" to "Thread" to browse every image Iris shows on the page for that thread.
- A click or `Z` zooms around the pointer, and a drag moves the zoomed image.
- Escape closes the viewer, never the picker behind it.
- An image inside a `<Variant>` carries a Pick button, so you can choose the direction you're looking at.
- Where the picture's own surface does something else ([Compare](https://vburojevic.github.io/bb-plugin-iris/#/Compare), [Hotspots](https://vburojevic.github.io/bb-plugin-iris/#/Hotspots), [Annotate](https://vburojevic.github.io/bb-plugin-iris/#/Annotate), [MarkUp](https://vburojevic.github.io/bb-plugin-iris/#/MarkUp)), a button in its corner opens it.
- In `iris-app` and `iris-react` pages, a click on a picture that isn't part of a control does the same with the page's own pictures (its `data:` images). `data-no-view` on an element keeps the ones inside it to the page.

## Copy a card as an image

Every card's toolbar, and every pin, has **Copy as image**. The card is drawn to a PNG in your theme, without its toolbar, and put on the clipboard.

Where a page can't write images to the clipboard (some browsers, the phone app), the PNG is saved instead: a download on a computer, the share sheet on a phone.

Pages and apps (`iris-app` and `iris-react` blocks) run in a sandboxed frame the page can't read, so they don't copy as images.

## When part of a card is broken

A broken part shows a readable error with an **Ask to fix** button while the rest of the card renders.

## Apps

```` ```iris-react ```` and ```` ```iris-app ```` blocks run full React or HTML apps in a sandbox with no network, styled like native cards. What the sandbox allows, and when a page may send a message, is on [Security](security.md#pages-and-apps).

<br>

<sub>Previous: [Pins, alerts and the status card](pins.md) · Next: [Files and media](files-and-media.md)</sub>
