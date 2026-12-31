# Assistants

## Assistant models

Open the gear beside **Bots**. Edit **Shared defaults** or choose a home in
**Apply to** and click **Override** on individual roles. **Use default** removes
a pin. **Save changes** saves edits across all scopes together. The catalog
machine controls which models the picker lists. It does not move any threads.

On first load, the plugin copies the current Pipeline choices into its own
database. Subsequent changes are independent.
Overrides follow an assistant's home across machines, including replacement chats.
The Pipeline plugin supplies one role table when a provider session starts.
Direct helpers inherit their root assistant's choices even across projects.
Pipeline cards and their descendants use Pipeline settings. The table guides
delegation and reviews. It leaves chat models, memory and review counts alone.

A live session keeps its instructions. For an idle main chat with memory on,
**Refresh rules** stops the provider and compacts on the latest instructions.

## Temporary Codex child reports

Enable **Temporary Codex child reports** in Assistants settings or run
`bb plugin config assistants set temporaryCodexReports true`. The plugin
keeps the Codex provider’s `childReportThreads` setting in sync with active
Codex conversations in Bots, including replacements and switches. Pipeline
cards, child threads and side chats are excluded. Other explicit provider
opt-ins stay in place. Set the switch to `false` to remove the managed IDs.

On supported Codex sessions, individual completed reports arrive as tool
output. Compaction can drop the body, and the original remains in bb.
Existing messages stay in the session. Changing the setting leaves goals
and memory intact.

## Inbox

The thread list (Pinned, Inbox, Snoozed, Settled) comes from `inbox-core`, a
file dependency on a sibling `bb-sw-pipeline` checkout (on the bb server:
`~/Developer/bb/bb-sw-pipeline`). Setup: `npm ci` in that checkout's
`inbox-core`, then `npm ci` here. This plugin composes the board with the
Bots section and keeps the assistants project out of the inbox lanes.
After any inbox-core change, run `npm run build` here before a reload: bb's
change check looks only inside the plugin folder and skips `node_modules`.

Use **↻** on a Bots row to open **New thread with …** in bb’s normal composer.
**Machine** chooses where the fresh root conversation starts. **Home** shows
the same assistant home segment under that machine's mapped assistants root.
Only machines with a canonical assistants root appear in the selector;
offline or unready mapped machines remain visible with their reasons.
The dialog shows the destination **Vault**, connection status, and readiness
reason. Select the model, edit the opening message and send.

With memory off, the first message links back to the old chat and the new
session starts empty. With memory on, use the main chat’s **↻** and choose
Claude Code or Codex. The new chat uses the same saved history and summary
model. Switching takes one extra model turn. A hidden chat reads a snapshot
and must return a code from its end before it receives the draft. The check
appears at the start of the new conversation. It can take a few minutes.

The bot and direct helpers must be idle. A queued message blocks the switch
unless it is a future, ungrouped, editable text reminder from the user.
Those reminders keep their times and use the new chat’s model. The plugin
moves the helpers, reminders and automations, changes the main chat and
archives the old chat under **Past chats**. A failed memory check leaves
the original chat in place. If a move fails partway through, the plugin
tries to undo it and reports anything that needs attention.

For a fresh chat without memory, sending replaces the source on any machine. The plugin creates the new
conversation, points every agent automation that targeted the source at it,
then archives the source. A refusal before creation keeps the source. If an
automation cannot be moved, the source stays live so its runs keep working,
and the dialog warns with the automation's name. An archive failure also
returns the new conversation's id with a warning, so the composer does not
create it twice.

The provider/model/reasoning and permission controls are BB's stock composer.
When the old provider is unavailable on the destination, its provider, model,
reasoning, and service-tier seeds are omitted; choose current composer options.
BB's normal creation validates destination execution options and tools. Machine
and Home determine the final workspace, even if the composer submits its old
environment. Keep the assistants project selected.

Private Sync owns the mapping at `/plugins/private-sync/sync`. The plugin calls
its public `status` and `machineDirectory` RPCs, using folder ids `assistants`
and `vault`. Each host must have exactly one normalized mapping for each
folder; its assistants root must match the conversation project's source on
that host. The project name is case-insensitively `assistants`. The source
environment must be a direct assistant home under its mapped root. Destination
`.pi/SYSTEM.md` is read with the mapped root as the host's file boundary, and
the vault directory must be accessible. The resolved home must have the same
direct segment under the resolved mapped root; a symlink to another assistant
is refused. The source machine can be offline;
only source metadata establishes identity. Source files are not read.

Cross-machine creation requires enabled sync. When sync is enabled, paused or
unready destination nodes block creation. Before spawning, `private-sync.sync`
runs for `assistants` and `vault`, each with only the destination host and a
two-minute timeout. Both results must confirm the mapped ready nodes. The
plugin then rereads source metadata, mappings, readiness, and destination files.
Disabled sync permits a same-machine local start after destination checks.
The flow copies no files. Sam's journal pointers use the destination vault.

Bots renders each unarchived root conversation with its SDK machine name.
A thread Pipeline starts in a home to coordinate one card is not the
assistant's conversation: it gets no row, never shows under **Past chats**,
cannot be replaced or become memory's main chat, and cannot change the home's
memory, whether it names itself or calls the command.
Right-click a row and open **Past chats** to list that assistant's archived
conversations from every machine, newest first. Each one opens read-only.
The eye on a row, or **Hide when collapsed** in its menu, puts that
assistant behind **Show more**. All its machines' rows hide together. A
hidden row still shows while it has a dot (working, waiting or unread), while
it is open, and in search results.
Assistant titles, identity-based subtitles and ordering stay shared across
machines. Bots uses the first project whose lowercase name is `assistants`;
a second project named `Assistants` is not hidden by capitalization.

## Memory

Memory gives a Claude Code or Codex assistant a conversation that never ends. It is
off until you turn it on for that assistant. It follows Victor Taelin's
OptChat design: every message is logged word for word, a tree of one-line
summaries is built over the log, and each session reads a recap.

When summaries fall behind and the recap exceeds 128,000 bytes, the
assistant gets a partial recap with older summaries and recent messages.
A gap shows the exact range of omitted message IDs. Long lines can show
an excerpt from each end. The assistant can still read individual messages
with `bb assistants recall <id> 1`. The saved log and summary tree stay
intact. The next read that fits returns the normal recap automatically.
If you try to switch models during this time, the plugin asks you to try
again once the full recap fits.

On Codex, bb gives only the main chat an instruction to run
`"$BB_CLI" assistants memory view --home "$PWD"` at startup, after a clear
and after each compaction. Codex reads the result directly. A successful
standalone read stays out of the log. If the session was already running
when memory was enabled, stop it when idle so it picks up the instruction
on the next turn. The summary model is independent of the chat model.

After compaction, every memory-enabled Codex and Claude Code main chat
gets a short guide to search and recall. Codex uses the latest bb events
to identify the first memory read after compaction. Claude Code supplies
the session start reason directly. Startup, clear, model switch and
uncertain session boundaries keep the normal recap. Use `bb assistants memory view --home "$PWD" --full`
to request it explicitly. Logging and background summaries continue.

Search scans stored messages newest first, including imported history and
messages still awaiting summaries. It matches all terms in one record,
case-insensitively, as literal substrings. It returns up to eight excerpts
with IDs, local dates and kinds. For example, use
`bb assistants memory search "login emulator" --from user`, then open
an original with `bb assistants recall <id> 1`. Check for later changes
before acting on an approval. A missing match may reflect different wording,
split messages or clipped tool output.

On Claude Code, a `SessionStart` hook writes the main chat's startup or clear
recap to `<home>/nosync/bb-memory-<thread>.md` and tells the agent to
read it. On compaction the hook passes `--compact` to `memory view` and
returns the guide directly, leaving the last recap on disk. Use the live
memory command for an up-to-date recap.
A resume keeps its memory in context and gets nothing,
as does every other session in the home. If the command fails, only a chat
that already has such a file is told. `memory on` installs the hook in the
home: the script at `.claude/hooks/bb-memory-session-start.sh` and one entry
in `.claude/settings.json`, beside what the file already holds, and a
placeholder memory file so even a first failed load warns. Every plugin load
installs it again for each memory-on assistant, bringing the current script.
`memory off` takes out only that hook and the script. A running Claude Code
process picks the change up without a restart.
The home syncs, so every machine gets them.

A chat that never ends never picks up new bb instructions on its own: bb
hands a session its instructions (plugin text such as Pipeline's model
table, and `~/.bb/AGENTS.md`) only when the session starts, and Claude Code
reuses the system prompt it recorded until it compacts. **Refresh rules** in
a memory-on assistant's row menu (right-click, or long press), or `bb
assistants refresh`, stops the main chat, waits for the stop to settle, then
compacts it: the next session starts on today's text and the compaction
records it. Files Claude Code reads itself, like the home's `AGENTS.md`, come
back at any compaction. A refresh refuses a chat that is in a turn, has a
failed turn (the compact would take its Retry), is waiting for an answer,
holds queued messages or runs background work; try again when it is idle. A
chat still not idle 30 seconds after bb answers the stop is reported and not
compacted. A refresh reports the compaction started; a compaction that fails
shows in the chat. The compact stays out of the log.

What is logged: the main chat's user messages, the assistant's replies, its
tool calls and their output, and reports other threads send into it. What is
not: reasoning, plans, a subagent's own transcript (its call and report are
logged), blocks bb marks agent-only, and a successful plain
`bb assistants recall`, `date` or `memory search` call. Tool output over 30,000 characters
keeps its head and tail.

Shell commands and their successful results can share a summary call.
For records of 256 to 7,500 bytes including the kind, the tree shows a
short preview with a `[recall ID]` marker. The first merge that needs a
model expands those previews to the stored text, up to four records at
once. Larger records, failed results and conversation messages keep the
usual treatment. The log and message IDs stay the same. Use
`bb assistants recall <id> 1` to open the stored message.

Completed summaries stay in place on reload. Pending messages can become
previews, so check both unsummarized messages and queued merges in
`bb assistants memory status <thread-id>` when following a backlog.

Where it lives: on the bb server, beside the plugin's database, in
`memory/<project>__<home>/` (`main/` is the log, `tree/` the summaries,
`view.json` the view, `memory.json` the state). It is outside `data.db`, so a
plugin rollback leaves it alone. Summaries run on the server through the
`summaryRunner` CLI: `claude -p` on the server's Claude login (never an API
key), or `pi -p` with any model pi knows. Either runs with no tools, no
session and no context files, in an empty folder. After 5 failed calls in a
row, as when an account runs out, every summary stops for 10 minutes and each
memory-on assistant gets a warning.

`memory off` stops logging. If you archive or delete the main chat yourself
while memory is on, memory logs its last events, has no main chat and warns;
run `memory on` on the thread to carry on in.

Each assistant's whole log and tree stay in the server's memory, read in full
when the plugin starts, so a very long history costs RAM and start time.
If a memory write fails, memory warns once and reads its files back at the
next turn; live logging picks up what was lost from bb's event log. A failed
write stops an import; run it again to resume.

| Command | Does |
|---|---|
| `bb assistants memory on <thread-id>` | Make a Claude Code or Codex root thread the main chat and log it from its start. Installs the hook for Claude Code. |
| `bb assistants memory off <thread-id>` | Stop logging and remove the hook. The log, `recall` and `date` stay. |
| `bb assistants memory status <thread-id> [--clear]` | On or off, main chat, counts, view size, summary progress, import progress, warnings. `--clear` clears warnings. |
| `bb assistants recall <id> [n]` | Open line `id+n` of the view into its two halves; `n = 1` gives the message whole. |
| `bb assistants date <id>` | The date and time of message `id`, zone named in words first (`2026-08-17 10:30 UTC+05:30 (2026-08-17T10:30:00+05:30)`), so a model converts it to the user's time zone. |
| `bb assistants memory rebuild <thread-id> <id>` | Summarize again every line from message `id` on, after a prompt change. Old lines serve the view until their new ones land; `memory status` shows the lines left. A message logged as the user's that a script sent (`[heartbeat]`, `[bb automation …]`) becomes work. Pause summaries while it starts. |
| `bb assistants memory search <terms> [--from <kind>] [--before <id>]` | Find stored originals. Use the oldest ID as an exclusive cursor. Kinds are user, unii (assistant), work, tool, echo and note. |
| `bb assistants memory view --home <dir> [--full]` | Returns the current view or search guide for the main chat in its own home. Returns nothing for helpers and other homes. |
| `bb assistants refresh <thread-id>` \| `--all` | Put a memory-on assistant's main chat, or every one, on bb's current instructions: stop, then compact. A busy chat is refused; `--all` refreshes the rest and exits 1. |
| `bb assistants import <thread-id> <source>...` | Before memory is first on: seed the log from old threads (`thr_…`) or absolute JSONL paths on the server (`{kind, text, date}` per line). Runs in the background and resumes when run again. |

`recall`, `date` and `memory search` use the calling thread's assistant. Outside a thread pass
`--assistant <thread-id>`.

Settings include `summaryRunner` (`claude` or `pi`),
`summaryModel` (`haiku`; for pi `provider/model`, e.g. `zai/glm-5.3-flash`),
`summaryPool` (8 summary calls at once across all assistants),
`summaryTarget` (512 bytes asked per line; 512 stays the limit),
`timeZone` (the IANA zone a summary call is told each message's send time
in; the bb server's by default) and
`summariesPaused` (pauses new summaries while logging and recall continue).
`memory status` shows the runner, model, pool size, any reason summaries
are blocked and the size of a partial recap when applicable.

Warnings (summaries that keep failing, a failed memory write, a main chat
archived by hand) show as a `!` on the assistant's Bots row and in
`memory status`.

`scripts/eval.ts` asks a thread a list of questions and scores the answers:
`node scripts/eval.ts <thread-id> <questions.json>`.

## RPC handoff

Plugin id: `assistants`. SDK `useRpc.call` returns the result directly.
HTTP calls use `POST /api/v1/plugins/assistants/rpc/<method>` and BB's
standard `{ ok: true, result }` envelope.

`assistantSeeds({ threadId: string })` returns:

```ts
{
  title: string | null;
  projectId: string;
  environmentId: string;
  sourceHostId: string;
  identity: string | null;
  vaultPath: string | null; // source mapping, not a destination prompt seed
  providerId: string;
  model?: string;
  reasoningLevel?: string;
  permissionMode?: string;
  serviceTier?: string;
  homePath: string | null;
  homes: Array<{ name: string; path: string }>;
  memory: boolean; // memory is on: the view goes before the first message
  machines: Array<{
    hostId: string;
    name: string;
    connected: boolean;
    assistantsRoot: string | null;
    vaultPath: string | null;
    ready: boolean;
    reason: string | null;
  }>;
}
```

`assistantDestination({ threadId: string, hostId: string })` returns:

```ts
{
  hostId: string;
  homePath: string;
  identity: string;
  vaultPath: string | null;
  homes: Array<{ name: string; path: string }>;
  ready: boolean;
  reason: string | null;
  providerAvailable: boolean; // availability of the source thread's provider
}
```

An unknown machine or invalid source throws. A known unavailable destination
returns `ready: false` with a reason; the UI withholds the composer. A missing
assistants mapping produces an empty `homePath` and `homes`.

`createReplacementThread` accepts:

```ts
{
  replaceThreadId: string;
  keepMemory: boolean; // from assistantSeeds, checked against the current binding
  title: string | null; // accepted; server preserves the source thread title
  destinationHostId: string;
  homePath: string; // exact mapped destination root + source home segment
  request: NewThreadRequest; // stock public SDK composer request
}
```

It returns `{ newThreadId: string, warning?: string }`. Check `warning` for
anything that needs attention after the new chat has taken over.
The server forwards the composer's project, provider, model, reasoning,
permission, service tier, execution provenance, prompt inputs, and optional
`sendAt`. It supplies `environment: { type: "host", hostId: destinationHostId,
workspace: { type: "unmanaged", path: homePath } }` to `threads.spawn`, with
the source title. Parent, source-session, and lifecycle-owner fields are not
forwarded. No native session moves or forks are used. Automations move through
the automations plugin's `automations_update` RPC with
`agent.target = { type: "target-thread", threadId: newThreadId }`, in each
automation's own project.

Malformed RPC inputs produce HTTP 400 with
`{ ok: false, error: { code: "invalid_input", message: string } }`.
Policy refusals, missing/offline/unready destinations, failed barriers, and
synchronous `threads.spawn` errors throw through BB's RPC layer: HTTP 500 with
`{ ok: false, error: { code: "handler_error", message: string } }`.
Policy checks, barriers, and listing automations fail before `threads.spawn`.
A synchronous spawn error keeps the source and composer draft.

With memory off, HTTP success confirms conversation creation. Automation
and archive failures return a warning. Provider provisioning can fail
afterward, leaving a created thread with `thread_provisioning_failed`. Inspect
that thread's status to verify startup. The source is archived once creation
succeeds, without waiting for provider startup; reopen it from **Past chats**.

With memory on, `createReplacementThread` accepts only the main conversation.
It queues the startup check to install the memory reader before the first
turn, then dispatches it immediately. The submitted message and its optional
send time are forwarded only after the check succeeds. The plugin holds
dispatch while it moves helpers and transfers the memory binding.

`assistantMemory({})` returns
`{ rows: Array<{ identity: string; warning: string | null; main: string | null }> }`: the latest
warning of each assistant that has memory.

`pastAssistantThreads({ threadId: string })` returns
`{ rows: Array<{ id: string; createdAt: number; archivedAt: number }> }`: the
archived root conversations in the same project whose home resolves to the
same assistant identity, Pipeline card threads left out, newest archive first.

## Disposable verification

Use a new isolated assistants project and temporary canonical mapped roots
containing the same synthetic `sam/.pi/SYSTEM.md` home on each host, plus
temporary vaults. Every start archives its source, so start from disposable
conversations. Discover and
select destination provider/model options in the normal composer. Verify
distinct conversation/session ids, actual destination cwd and vault reads,
moved automation targets, the archived source under **Past chats**, and refused spoofed roots, offline destinations,
disabled/paused/unready sync, and core execution failures.

Source tests use the official public SDK plugin harness and temporary files;
frontend tests drive the dialog with a composer stand-in. They do not verify
live core picker reconciliation, remote host transport, or native sessions.
Those require disposable live QA before enabling real folder mappings.

```sh
npm test
npm run typecheck
BB_DATA_DIR=$(mktemp -d) bb plugin build .
```
