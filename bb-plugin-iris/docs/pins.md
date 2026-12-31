<sub>[Iris](../README.md) / [Docs](README.md) / Pins</sub>

# Pins, alerts and the status card

A pinned card stays in view while the chat scrolls on, still live. A pin can alert you when a condition turns true, and one special pin, the status card, answers "is it all done?" without an agent turn.

**On this page**

- [Pin a card](#pin-a-card)
- [Where pins show](#where-pins-show)
- [Pins an agent keeps](#pins-an-agent-keeps)
- [The status card](#the-status-card)
- [Alerts](#alerts)

## Pin a card

Hover any card in a thread and press the pin button. The card stays in view while the chat scrolls on, still live.

- A thread keeps up to five pins.
- Each pin is marked with who pinned it and when it last changed ("updated 4 min ago"; for a pin that follows a file, from the file's own time), and has its own Unpin.
- Pins follow the thread to your other devices.

## Where pins show

| Place | What you see |
|---|---|
| Above the composer | A "2 pinned" chip. A click opens the pinned cards right there; on a phone this is the quickest way to them. |
| bb's home page | Under Pinned cards: every open thread's pins, live, the most recently pinned first. A thread's title opens it. |
| The thread context card | At the pane's upper right, when that is on in bb (Settings, Experiments, Thread context card). The chip hides itself there. |
| The thread's right panel | Info tab, under Pinned cards. |

## Pins an agent keeps

The thread's agent can pin too, for a status it keeps current.

- `iris_pin` pins a card from its source, or from a file such as `$BB_THREAD_STORAGE/status.iris`. A file pin re-reads the file every 3 seconds, so the agent updates the card by rewriting the file. The card is checked first; one with errors isn't pinned. Pinning again with the same `id` replaces the pin in place.
- `iris_unpin` and `iris_pins` remove and list the thread's pins.
- From a shell: `bb iris pin <file> [--id fleet] [--title ...] [--once] [--alert-when ...] [--alert-message ...]`, `bb iris unpin <id>|--all` and `bb iris pins [--json]`. These act on the thread they run in only.
- Any client can use the same pins through `bb plugin rpc call iris pins.list|pins.all|pins.set|pins.ack|pins.remove` (listed by `bb plugin rpc list iris`).

## The status card

"Is it all done?" gets answered by looking.

<a href="https://vburojevic.github.io/bb-plugin-iris/#/ThreadStatus"><picture><source media="(prefers-color-scheme: dark)" srcset="atlas/dark/ThreadStatus.webp"><img src="atlas/light/ThreadStatus.webp" width="412" alt="ThreadStatus: the thread's state, what waits on you, the agent's steps with the current one marked, and an ETA"></picture></a>

The agent calls `iris_status` once with its steps, the current one, an ETA with what it rests on, and a one-line note. The call pins the thread's status card, or updates it in place. Later calls change only the fields they name.

Everything bb knows refreshes by itself, with no agent turn:

- the thread's state: working, waiting on you, idle or failed, and done once every step is;
- what waits on you, in this thread and the threads it started, with the question's title or what needs approving;
- the threads it started, the ones waiting on you first, with a roll-up ("2 working, 1 waiting on you");
- how much of the context window it has used, and its cost.

The agent's part shows how long ago it was set. When it is more than 10 minutes old while the thread is still working, it turns amber and says it may be out of date, since that is when a stale status misleads.

- `iris_status({clear: true})` unpins it.
- The same card is a component, [`<ThreadStatus />`](https://vburojevic.github.io/bb-plugin-iris/#/ThreadStatus), for any card.
- The `statusRow` setting (off by default) also shows it in one line under the thread's header ([Settings](settings.md)).

## Alerts

A pin can carry a condition over its card's own names. For example, `iris_pin` with `alert_when: 'build.state == "failed"'` on a card that loads `build` from a status file.

Iris checks the condition every 30 seconds, reading the card's files and feeds as the card would. When it turns true:

- the pin shows the alert with Dismiss, and the chip above the composer reads "2 pinned · 1 alert";
- every open bb window shows a toast with Open (bb keeps it in its notification center);
- bb's desktop app shows a system notification when bb may already show them and its window isn't in front;
- the thread is marked unread, so it stands out in the sidebar on every device.

It asks again only after the condition clears and holds again. A source that is still loading or can't be read leaves the alert as it was. Alerts never message the thread or wake the agent.

> [!NOTE]
> Phone pushes aren't possible: bb gives plugins no notification API, and bb's push notifications fire only when an agent finishes a turn or asks a question. On the phone, an alert shows as the thread's unread mark and on the pin itself.

<br>

<sub>Previous: [Live data](live-data.md) · Next: [Working with cards](cards.md)</sub>
