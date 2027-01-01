---
name: machine-stats
description: "Check live CPU, memory, disk, GPU, VRAM, and temperature stats on enrolled BB machines."
---

# Machine Stats

The Machine Stats plugin displays live system stats in each thread's context card, narrow-pane banner, and Info tab for the machine that thread runs on.

## CLI commands

- `bb machine-stats list [--json]` — sample live stats across all enrolled machines.
- `bb machine-stats show [host-id-or-name] [--disk <path>] [--json]` — sample live stats for one machine, optionally checking disk usage for a specific path.

## Settings

Configure in Settings → Installed plugins → Machine Stats, or via `bb plugin config machine-stats set <key> <value>`:

- `refreshIntervalSeconds` (1–60, default `3`)
- `showTemps` (default `true`)
- `showBattery` (default `false`)
- `showPower` (default `false`)
- `showSwap` (default `false`)
- `showLoad` (default `false`)

## Notes

- Offline or paused machines are reported without waking them.
- Hybrid Linux laptops with a suspended NVIDIA dGPU report the GPU as sleeping without waking it.
- Unified memory machines (Apple Silicon, NVIDIA DGX Spark) omit a separate VRAM bar and show total unified memory under Memory.
