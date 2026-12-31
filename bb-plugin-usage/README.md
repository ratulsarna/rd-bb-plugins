# Usage

A small BB plugin for Codex, Claude Code, Z.ai, OpenCode Go, and Antigravity coding plan usage.

It shows:

- account email and plan
- one Claude Code card per account across BB machines, with its machine names
- every available usage window
- percentage left and reset time
- deficit or reserve against the current pace

Drag a card by the handle in its header to move it. The order is saved on the BB server, so every device shows the same order. In a wide panel the cards fill two columns in that order, left then right.

It does not show cost, credits, account controls, dashboards, or service status.

## Install

Requires BB with Plugin SDK 0.5.31 or newer.

```bash
bb plugin install . --yes
```

The panel opens with the last saved snapshot right away and refreshes in the background when the snapshot is more than 60 seconds old, as well as every 180 seconds while open. The plugin also warms the snapshot once on server startup. Refreshing it does not run a model or use subscription quota. If a manual refresh finds an expired Claude Code sign-in on the primary server, the plugin runs Claude's local `/status` command in a short-lived PTY on BB's primary server so Claude can refresh its own credentials.

OpenCode Go uses the existing `opencode-go` API key in Pi on the BB server. Set it with Pi’s `/login`, then refresh Usage. The server reads Pi’s `auth.json` in `PI_CODING_AGENT_DIR` (default `~/.pi/agent`) on each fresh lookup. Only a literal Go key is accepted. Usage never runs commands from that file or stores the key. It sends the key only to [OpenCode’s usage endpoint](https://opencode.ai/docs/console/go/#usage). The card shows what’s left and when the five-hour, weekly, and monthly limits reset. Pace is shown for the two fixed-length windows.

Antigravity runs `agy usage --json` on the BB server using the account signed into the Antigravity CLI there and shows the Gemini five-hour and weekly limits with pace.

## Develop

```bash
npm install
npm test
npm run typecheck
npm run build
```

Anthropic rate-limits usage checks per login, so Claude Code usage is checked once per account. Each connected BB machine first reports its login through BB's provider health, which makes no usage call. Each account is then checked on the primary machine if it is signed in there, otherwise on its other machines in turn until one answers, and its other machines share that reading. A machine whose health does not name an account is checked on its own. Machines without Claude Code are omitted. Accounts are grouped by BB's account key, with email as a fallback when the key is missing. Accounts without either stay separate. Matching quotas are shown once, never added together. A working reading takes precedence over a failed reading from another machine on the same account. Offline machines are shown separately because their current login cannot be checked. Each refresh reads the machine list and accounts again, so login changes do not keep old account labels.

Codex uses the primary machine. Claude's manual credential recovery also runs only on the primary server. For an expired login on another machine, open Claude Code there and refresh Usage.

Codex and Claude Code come from BB's public usage API; the plugin does not read, copy, log, or store their credentials.

Z.ai has no BB usage API, so the plugin calls `api.z.ai` itself with an API key you give it. Set it in the plugin's settings (`Z.ai API key`, stored as a BB secret setting) and reload the plugin. The key is sent only to `api.z.ai` to read quota limits.

BB 0.36 does not yet return Codex model-only limits such as Spark. The plugin will show them automatically when BB adds them to its usage API.
