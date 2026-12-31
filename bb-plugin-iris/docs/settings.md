<sub>[Iris](../README.md) / [Docs](README.md) / Settings · [Local fork](../NOTICE)</sub>

# Settings

Iris works without any setup. These settings change how often agents draw, which threads learn Iris, and whether the Iris server looks up maps and photos. [Document previews](security.md#document-previews) can use the network independently of `webLookups`. They follow BB’s `inlineVisEmbedAssets` experiment for local assets.

**On this page**

- [Every setting](#every-setting)
- [Which threads learn Iris](#which-threads-learn-iris)
- [What it costs in context](#what-it-costs-in-context)

## Every setting

| Setting | Values | Default |
|---|---|---|
| `stance` | `eager` shows anything that can be shown; `balanced` keeps short answers as prose | `balanced` |
| `rollout` | `everywhere` (every top-level thread), or `trial` for threads started with `bb iris try` only | `everywhere` |
| `workers` | What threads that agents spawn learn: `reports` (the short report set, about 700 tokens), `full` (the same tools and instructions as a top-level thread) or `off`. The earlier on or off setting does not carry over: if you had it on, pick `full` again | `reports` |
| `skipPlugins` | Plugin ids, comma-separated, whose threads skip Iris | empty |
| `statusRow` | Show the status card (`iris_status`) in one line under the thread's header | `false` |
| `webLookups` | Maps, place search and photos through Iris's server (OpenStreetMap, Photon, Wikimedia Commons) | `true` |
| `mediaStrip` | Thumbnails above an agent reply for the images and videos it links | `false` |

Change one with:

```sh
bb plugin config iris set <key> <value>
```

When a change applies:

| Setting | Applies |
|---|---|
| `stance` | After `bb plugin reload iris` |
| `rollout`, `workers`, `skipPlugins` | To the next thread that starts |
| `statusRow`, `webLookups`, `mediaStrip` | Right away |

## Which threads learn Iris

Iris reaches the threads you read, at a size that fits them.

| Thread | What it learns |
|---|---|
| A visible top-level thread, whoever started it | All ten tools and the guidance selected by `stance` |
| A thread an agent spawns under one, which you open to read its proof | A short report set: checks, screenshots, test results and before and after numbers as cards, with `iris_check` and `iris_docs` only. The `workers` setting changes this |
| A hidden thread, which nobody opens | Nothing |

Iris decides in this order, and the first rule that applies wins:

1. With `rollout` set to `trial`, only threads started with `bb iris try` learn Iris.
2. The plugin that starts a thread can say who it is for in the thread's metadata: `audience: "agent"` keeps Iris out, and `audience: "person"` gives the thread all of it.
3. Threads of the plugins named in `skipPlugins` learn nothing.
4. Hidden threads learn nothing.
5. A top-level thread learns all of it.
6. A visible thread that an agent spawned learns what `workers` says.

A change to `rollout`, `workers` or `skipPlugins` applies to the next thread that starts, with no reload.

## What it costs in context

Balanced mode includes the syntax, a worked example and the rules for using apps. The initial instructions take about 3,700 characters. `iris_docs` with `components: ["Index"]` lists all components by family. Ask for a component by name to get its prop types and examples.

Eager mode adds the reference for frequently used components, the searchable index, code examples and picker instructions up front. It takes about 12,400 characters. Existing explicit choices take precedence over the default.

Visible worker threads use the smaller report guide by default. The counts exclude tool schemas and the answers to tool calls. Token counts depend on the model.

<br>

<sub>Previous: [Plugin authors](plugin-authors.md) · Next: [Security](security.md)</sub>
