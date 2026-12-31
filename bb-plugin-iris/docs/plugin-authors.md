<sub>[Iris](../README.md) / [Docs](README.md) / Plugin authors</sub>

# Plugin authors: live data in Iris cards

Any bb plugin can feed live data to Iris cards without Iris knowing about it.

**On this page**

- [Publish a feed](#publish-a-feed)
- [Read it in a card](#read-it-in-a-card)
- [Check a feed](#check-a-feed)
- [Limits](#limits)
- [What to keep out of a feed](#what-to-keep-out-of-a-feed)

## Publish a feed

Serve read-only JSON (or CSV) under the `/iris/` prefix of your plugin's HTTP routes:

```ts
bb.http.route("GET", "/iris/status", (c) => Response.json(statusFor(c.req.query("thread"))), { auth: "local" });
```

## Read it in a card

Cards read the feed with `load("plugin:<your-plugin-id>/status")`.

Iris fetches `/api/v1/plugins/<id>/http/iris/status?thread=<threadId>` from bb's own page, parses it by content type, and re-reads it every 10 seconds inside a `<Card state="live">`. Query keys pass through (`plugin:notes/today?tag=work`).

Teach your plugin's agents to draw it with a line in your own instructions. Iris needs no change.

Iris serves a sample at `plugin:iris/example`.

## Check a feed

```sh
bb iris feed check <your-plugin-id>/status
```

This checks the feed the way a card reads it: whether it answers, its content type, size and time, caching, and the fields a card can use.

## Limits

| Limit | What it is |
|---|---|
| Prefix | Only the `/iris/` prefix is ever read |
| Size | Answers are capped at 4 MB |
| Refresh | Every 10 seconds inside a live card; cards on the page share one read of the same source |
| Checks | `iris_check` and `bb iris check` wait up to 5 seconds for each feed |

## What to keep out of a feed

> [!IMPORTANT]
> Treat everything under `/iris/` as readable by any card in any thread. The `thread` parameter is a hint for scoping, not access control, so publish only what any agent may show.

Cards can't send what they read to a place of their choosing: they make no network requests of their own, and a web image or media file loads only when its full URL is written in the block.

Two caveats:

- With `webLookups` on, a map's places and a photo's search words do go to OpenStreetMap, Photon and Wikimedia Commons through Iris's server, so don't feed private data into those.
- A card choosing among several written URLs can still signal which one it picked, so don't publish secrets.

<br>

<sub>Previous: [Agents](agents.md) · Next: [Settings](settings.md)</sub>
