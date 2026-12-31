<sub>[Iris](../README.md) / [Docs](README.md) / Agents · [Local fork](../NOTICE)</sub>

# Agents

What an agent gets from Iris: ten tools, the same checks from a shell, and a way to read back what the person set in a card.

**On this page**

- [From a reply to a card](#from-a-reply-to-a-card)
- [Agent tools](#agent-tools)
- [CLI](#cli)
- [Checks that read the real data](#checks-that-read-the-real-data)
- [Read back what the person set, and set it](#read-back-what-the-person-set-and-set-it)
- [What a thread learns](#what-a-thread-learns)

## From a reply to a card

```mermaid
flowchart LR
  A["Agent writes<br>an iris block"] --> B["iris_check<br>reads its files, moves every<br>input, outlines the card"]
  B --> C["bb streams the reply;<br>each tag draws<br>as it arrives"]
  C --> D["You use the card:<br>inputs recompute,<br>live cards re-read every 2 s"]
  D -- "a button or a picker" --> E["Your answer goes<br>back to the agent"]
```

A broken part shows a readable error with an **Ask to fix** button while the rest of the card renders.

## Agent tools

| Tool | What it does |
|---|---|
| `iris_check` | Validates a block, reads its files, moves every input to its extremes, and returns an outline of what the person will see; an iris-react module is compiled and its imports checked |
| `iris_docs` | Every prop and an example for the named components, or the components that match a keyword query |
| `iris_examples` | Working examples for whole component families, and recipes (`["Recipes"]`) |
| `iris_ask` | A waiting picker written in Iris markup, an iris-react app or HTML; the answer comes back as JSON |
| `iris_pin`, `iris_unpin`, `iris_pins` | Pin a card (or a file holding one) beside the conversation, unpin, list |
| `iris_status` | Pin or update the thread's live status card: steps, ETA and note; bb's part refreshes itself |
| `iris_cards`, `iris_card_set` | Read what the person set in the thread's cards, and set a card's inputs |

`iris_examples(["Recipes"])` returns patterns that combine them: a status card that follows a file, a Variants picker, and setting a card's inputs.

`iris_ask` opens a rich picker that waits for the person's answer, like bb's own ask mode. It can hold:

- the agent's recommendations to choose from, each opening to its evidence and risk, with a note per item and a "Build 3" button ([Proposals](https://vburojevic.github.io/bb-plugin-iris/#/Proposals));
- options compared in plain words, with the risks, the effort and how easily each is undone ([Tradeoffs](https://vburojevic.github.io/bb-plugin-iris/#/Tradeoffs));
- a code change to comment on, accept or reject part by part ([DiffReview](https://vburojevic.github.io/bb-plugin-iris/#/DiffReview));
- motion to feel side by side ([MotionCurve](https://vburojevic.github.io/bb-plugin-iris/#/MotionCurve));
- ranked checklists with badges ([Checklist](https://vburojevic.github.io/bb-plugin-iris/#/Checklist));
- design variants you flip through in a large preview ([Variants](https://vburojevic.github.io/bb-plugin-iris/#/Variants));
- a color with its contrast ([ColorInput](https://vburojevic.github.io/bb-plugin-iris/#/ColorInput));
- boxes and notes drawn on a screenshot ([MarkUp](https://vburojevic.github.io/bb-plugin-iris/#/MarkUp));
- comments on a spec ([DocReview](https://vburojevic.github.io/bb-plugin-iris/#/DocReview));
- a list to put in order ([Rank](https://vburojevic.github.io/bb-plugin-iris/#/Rank)).

Pins, the status card and alerts are on [Pins](pins.md).

## CLI

The same checks run from a shell.

| Command | What it does |
|---|---|
| `bb iris check <file>` | Checks a block or iris-react app from a file and prints what the person will see |
| `bb iris components` | Lists every component with its one-line summary |
| `bb iris docs <Name>` | Every prop and an example for the named components |
| `bb iris try "<prompt>"` | Runs a prompt in a subthread that knows Iris |
| `bb iris pin <file>`, `bb iris unpin <id>`, `bb iris pins` | Pin, unpin and list this thread's pinned cards |
| `bb iris cards`, `bb iris set <n> name=value` | List this thread's cards with their inputs, and set a card's inputs |
| `bb iris feed check <plugin>/<name>` | Checks a plugin's Iris data feed the way a card reads it |

## Checks that read the real data

`iris_check` and `bb iris check` read the card's files, bb data and plugin feeds (`plugin:` sources, up to 5 seconds each) the way the card will. They warn when a required prop comes out empty, naming the fields the data does have:

```text
<Metric value> is empty: it has no field "ship"; its fields are ships, status
```

They also warn when a Table or Gallery holds data a more specific component draws better, with the rewrite built from the card's own columns:

| The data looks like | Points at |
|---|---|
| Before and after values | [Delta](https://vburojevic.github.io/bb-plugin-iris/#/Delta) |
| Checks with results | [Acceptance](https://vburojevic.github.io/bb-plugin-iris/#/Acceptance) |
| Severity and file | [Findings](https://vburojevic.github.io/bb-plugin-iris/#/Findings) |
| Colors | [Swatches](https://vburojevic.github.io/bb-plugin-iris/#/Swatches) or [Variants](https://vburojevic.github.io/bb-plugin-iris/#/Variants) |
| Screenshots captioned by device or theme | [Screens](https://vburojevic.github.io/bb-plugin-iris/#/Screens) |
| Before and after shots | [Compare](https://vburojevic.github.io/bb-plugin-iris/#/Compare) |

```text
<Table> reads as before and after (case, before, after): <Delta rows={rows.map((r) => ({ label: r.case, before: r.before, after: r.after }))} />
```

Warnings never block a card.

## Read back what the person set, and set it

`iris_cards`, `bb iris cards [--json]` and the `cards.list` RPC list up to 30 recent cards, newest last. They include saved inputs such as a slider’s value, a selection or typed notes. HTML and React apps expose their saved `localStorage` values under `storage`. An agent can read them without a Send action.

To change a structured card’s declared inputs, use one of the following.

- Call `iris_card_set` with `{card: "<id>", values: {seats: 20}}`.
- Run `bb iris set <id> seats=20` from the thread’s shell.
- Use the `cards.set` RPC.

Use the ID printed by `iris_cards`. Its number counts all Iris blocks in the message, including HTML and React.

Each value must be a `<state>` the card declares and keep its type. The card is checked with the new values first, and an open card redraws with them at once. The agent can show the person another scenario in the card they already have.

## What a thread learns

By default, a visible top-level thread gets a brief guide and all ten tools. Use `iris_docs` with `components: ["Index"]` or `bb iris docs Index` to find the component names, then ask for the ones you need. [Settings](settings.md#which-threads-learn-iris) describes the other modes.

For a screenshot of a self-contained card, HTML page or React app, use the [local preview command](development.md#preview-a-card-or-app). It requires a development checkout. `iris_check` validates source without starting Chrome.

<br>

<sub>Previous: [Files and media](files-and-media.md) · Next: [Plugin authors](plugin-authors.md)</sub>
