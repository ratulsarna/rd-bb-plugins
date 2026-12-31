<sub>[Iris](../README.md) / [Docs](README.md) / Settings</sub>

# Settings

Iris works without any setup. These settings change how often agents draw, which threads learn Iris, and what Iris may fetch from the web.

**On this page**

- [Every setting](#every-setting)
- [Which threads learn Iris](#which-threads-learn-iris)
- [What it costs in context](#what-it-costs-in-context)

## Every setting

| Setting | Values | Default |
|---|---|---|
| `stance` | `eager` shows anything that can be shown; `balanced` keeps short answers as prose | `eager` |
| `rollout` | `everywhere` (every top-level thread), or `trial` for threads started with `bb iris try` only | `everywhere` |
| `workers` | What threads that agents spawn learn: `reports` (the short report set, about 700 tokens), `full` (all of Iris, about 3,100 tokens) or `off`. The earlier on or off setting does not carry over: if you had it on, pick `full` again | `reports` |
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
| A visible top-level thread, whoever started it | All of Iris |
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

| Thread | Instructions |
|---|---|
| Each thread you read | About 3,100 tokens: Iris's rules, the most used components with what each prop takes, and an index of the others cards use |
| A thread an agent spawns | The short report set, about 700 tokens |
| A hidden thread | Nothing |

The rest of the components are found by keyword search, and prop details and examples load only when an agent asks for them.

<br>

<sub>Previous: [Plugin authors](plugin-authors.md) · Next: [Security](security.md)</sub>
