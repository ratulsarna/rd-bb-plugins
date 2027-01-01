# bb-plugin-machine-stats

Live machine stats for every BB thread, showing the resources of the machine that thread runs on.

## What it shows

- **Thread Context Card** (upper-right floating card on wide/medium panes, header popover on narrow panes)
- **Narrow-pane banner** above the composer (expandable)
- **Thread Info tab** section

Default metrics (auto-detected per machine):

- **CPU** utilization (`%`) and temperature (`°C`)
- **Memory** used / total (unified memory aware on Apple Silicon and NVIDIA DGX Spark)
- **Disk** used / total for the thread's workspace filesystem
- **GPU** utilization (`%`) and temperature (`°C`) when a GPU is present (skips polling suspended hybrid Linux dGPUs so they stay asleep)
- **VRAM** used / total on discrete GPUs

Optional metrics (in Settings → Installed plugins → Machine Stats):

- Refresh interval (`1–60` seconds, default `3`)
- Show temperatures (default on)
- Show battery
- Show power draw (W)
- Show swap memory
- Show load average

## CLI

```sh
bb machine-stats list [--json]
bb machine-stats show [host-id-or-name] [--disk <path>] [--json]
```

## Development

```sh
npm run typecheck
npm test
npm run build
bb plugin install .
```
