<sub>[Iris](../README.md) / [Docs](README.md) / Development</sub>

# Development

Work from `bb-plugin-iris` with Node 24, npm and BB’s CLI. Each plugin in this repository owns its dependencies. This fork uses the same `iris` plugin ID and storage as upstream. Test upgrades in a separate BB instance first.

## Use a disposable BB

The example below uses Bash, a local `bb-app` installation and two unused loopback ports. Pick another pair if either port is in use. The empty environment prevents a BB terminal’s inherited server, thread and CLI settings from pointing the commands at your regular instance.

```sh
scratch=$(mktemp -d)
mkdir -p "$scratch/home" "$scratch/project"
iris_dev_bb() {
  env -i PATH="$PATH" HOME="$scratch/home" BB_DATA_DIR="$scratch/data" \
    BB_SERVER_URL=http://127.0.0.1:49863 BB_SERVER_PORT=49863 \
    BB_HOST_DAEMON_PORT=49864 BB_SERVER_BIND_HOST=127.0.0.1 \
    BB_TELEMETRY=false BROWSER=/bin/true "$@"
}
iris_dev_bb bb-app --bundled --no-in-app-updates \
  --server-bind-host 127.0.0.1 --server-port 49863 --host-daemon-port 49864 \
  >"$scratch/server.log" 2>&1 &
iris_server=$!
```

Wait for the ready message in `$scratch/server.log`. Check its URL and data directory before installing. In the same shell, run the following from the plugin directory.

```sh
npm ci
iris_dev_bb npm run build
iris_dev_bb bb plugin types --check .
iris_dev_bb bb plugin doctor .
iris_dev_bb bb plugin install . --yes
```

Open [the disposable instance](http://127.0.0.1:49863) in a fresh browser profile. Use the empty project folder and synthetic conversations. After edits, rebuild and run `iris_dev_bb bb plugin reload iris`. Stop this server with `kill -INT "$iris_server"` and `wait "$iris_server"`. The temporary directory contains the test instance’s data.

## Checks

```sh
npm run typecheck
npm test
npm run lint
npx playwright-core install chromium
npm run test:browser
npm run bench:stream
npm run bench -- 5 typing
```

The browser checks and renderer benchmarks use the compiled CSS and lazy bundles from the build. They use a small SDK stand-in with a draft. They exercise the real card renderer and frames. Use BB for persistence, file permissions, real drafts and the virtualized conversation. [Performance](performance.md) describes the measurements and fixtures.

For an interactive smoke test, put the [example card](../README.md#try-it), an HTML app and a React app in one reply. Start a draft, adjust the slider, then Insert from both the card and an expanded app. The draft should contain all three pieces with focus in the visible composer. Cancel a Send request. Change the card with `bb iris set` from its thread and check that the slider follows. Reload to check the saved value. Try a linked screenshot with `mediaStrip` off and on. Open a workspace `.iris` file with **Open with → Iris**.

## Preview a card or app

Save just the contents of a block in a local file. The preview command runs installed Google Chrome with Chromium’s sandbox enabled. It needs the development dependencies and a completed build.

```sh
npm run preview -- estimate.iris estimate.png 390
npm run preview -- dashboard.tsx dashboard.png 1000
npm run preview -- chart.html chart.png
```

The width defaults to 720 px and accepts 280–1920 px. The image is cropped at 2048 px high. The preview uses a sample dark theme, accepts React in `.tsx` or `.jsx`, and has no connection to your BB account. It rejects cards with `load()`. Use `bb iris check <file>` inside the intended thread and open the card in BB to check live data. Normal chat rendering never starts Chrome for a screenshot.

The preview uses Iris’s TSX compiler. It reports compilation and rendering errors, but skips type checking and can accept mismatched closing tags. Use the project’s TypeScript checks when you need source validation.

## Updating the fork

[Upstream Iris](https://github.com/vburojevic/bb-plugin-iris) is by Vedran Burojević and contributors. The original [Apache 2.0 license](../LICENSE) and [fork notice](../NOTICE) travel with the plugin.

| Revision | Role |
|---|---|
| [`ba30298`](https://github.com/vburojevic/bb-plugin-iris/commit/ba30298b7f50797384f7a96e7c5da11631aed3d1) | Upstream v1.22.0 |
| `bc00d02` | Local standalone fork with thread actions, saved state, media opt-in and the shared composer subscription |
| `38daf15` | Import into this repository. Retains the runtime, assets, lazy bundles, development scripts, reference docs and relevant tests |

The public site, release workflows, large marketing screenshots and external model evaluations stay upstream. The local fork also removes the external playground handoff and global file-opener changes. The built-in Iris panel remains available. Existing BB file preferences take precedence.

1. Review upstream’s diff from the recorded base. Apply relevant fixes to the retained files and keep the attribution and modification notices current. Use `git diff 38daf15 -- bb-plugin-iris` from the repository root to inspect the local changes.
2. Check BB’s SDK with `iris_dev_bb bb plugin types --check .`. When intentionally updating the pin, run `iris_dev_bb bb plugin types .` and review both package files.
3. Run the build, checks and smoke test above. [The chunk builder](../scripts/build-chunks.mjs) generates `core/catalog/runtime-data.ts` and `dist/lazy`. Commit both with their source changes. BB’s Git installer omits development dependencies and installation scripts. It builds the main entries and relies on the checked-in lazy files.
4. Verify a clean copy with `npm ci --ignore-scripts --omit=dev --omit=optional` followed by `iris_dev_bb bb plugin build .`. Keep generated main bundles, local profiles and screenshots out of the repository.

## Where behavior lives

- [Thread actions](../ui/env.tsx) send a message through BB’s thread API. [The composer bridge](../ui/composers.ts) finds a visible draft for the same thread only when an insertion is requested. Calling the composer hook in every card makes every draft edit redraw the timeline.
- [Saved state](../ui/card-state.ts) groups reads, tracks edits during a pending restore, and orders writes before reopening a card. The agent’s card number counts all Iris blocks. [Storage keys](../core/cards.ts) count occurrences of each fence language separately to match BB.
- [App startup](../ui/app-frame.tsx) waits for the reply and a pause in scrolling. [Full screen](../ui/app-surface.tsx) uses a native modal dialog so focus stays out of the hidden composer and the iframe keeps its JavaScript state. [Visual timers](cards.md#apps) opt into animation frames. Replacing native timers changed the behavior of unrelated apps.
