# Council

Bring one or two more models into a chat and talk to them as a group.

**Bring in others** (the button at the top of a chat; on a phone, in the `…` menu) opens a council beside the chat. The agent that was already there joins as a copy that remembers the chat, and leads. The others read the chat first.

To start from nothing, choose **Council** as the model on the New thread screen and pick two or three members. The first one leads. Both ways suggest whoever you talked with last.

## Who talks when

- **You ask the room:** everyone thinks at the same time, without seeing each other. The lead answers first and carries out requested work. Each of the others stays read-only and speaks up only if they have a point that changes the decision or prevents a real mistake; otherwise they stay quiet (`[PASS]`). If anyone speaks up, the lead gets one brief second look (`reconsider`) to adjust, push back, or ask you to decide, or stays quiet if nothing changes.
- **You name someone** (`@Astra …`, or a message that starts with "Astra"): only that one answers. If they had to look something up, everyone gets the result and the steps behind it, and may react if they have a real point.
- **You say `Discuss …` or `@discuss`:** everyone stays read-only and talks through the question for two rounds at most, stopping early if nobody has anything new. The lead closes with: **We agree**, **We split**, and **You decide**.
- **You write while they're still at it:** whoever is talking finishes, the rest drop their reactions, and they turn to you.

`src/room.ts` holds these rules, and `src/prompts.ts` what the members are told.

## Managing the room

- **Edit seats mid-chat:** while idle, open any member's menu above the message box to change its model or thinking level, transfer leadership, or remove it (down to two seats). Use **+ Add** to bring in a third model; any new or swapped model catches up from the council chat so far.
- **Retry a failed member:** if one model fails to answer, a banner appears above the message box with a **Retry** button that repeats just that member's part without re-running the whole round.

## How it's built

A council is an ordinary bb chat on the `council` provider, filed under the chat it came from, so it can be @-mentioned, searched and read with `bb thread log` like any other. Each member is a hidden chat of its own, which goes when the council goes. The provider's bridge (`src/bridge.ts`) runs on the chat's machine and reaches the plugin on the bb server through an internal tool (`src/wire.ts`).

Members compact like any other chat, each when its own session runs full. The rules of the room are then told again, because a folder's `AGENTS.md` comes back whole after a compaction and a summary of the rules doesn't.

Opened from an assistant's chat, nothing said in the council goes into that assistant's memory: only its main chat is logged. To take a result back, mention the council in the assistant's chat.

## Work on it

```sh
npm install
npm test
npm run typecheck
bb plugin build && bb plugin reload council
```
