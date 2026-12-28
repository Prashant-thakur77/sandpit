# Sandpit

Sandpit is one child's own game-making agent that lives on a Sprite.
The child says a change; the agent builds it on the child's Sprite (the pit) and play-tests it.
Every sentence is a checkpoint of the whole Sprite, shown as a dot on a line; going back is a restore.
A second Sprite (the Line) holds the version line and the Notebook, so no restore erases them.
Deepgram hears, Pinecone finds the dot a spoken memory means, Box holds the family's copy of every working version.

Work from `hackathon/tasks/*.md`. PLAN.md is a decision document, not instructions.

## Hard rules

- Plain code decides; the model reads and explains. Every decision lives in `packages/core/src/` with a unit test: when to checkpoint, whether a version works, budgets, whether a patch is allowed, habits, standing orders, keyterms, the memory jump margin, carry-forward paths, the personal-detail filter, whose approval counts, what may be public.
- When code is unsure it returns REVIEW (a choice shown to the child), never a guess.
- A version works only if the play-test says so. Never show "works" for a failed play-test.
- Audio is held in memory for one request and never written to disk, logs, fixtures or any connector other than the hearing call.
- The child has no name, age, school, address, photo or account in the product. The alias is the only identifier. Public pages show the alias only, and only after a parent's approval.
- The Notebook lives only on the Line. The pit holds no Notebook, no history and no partner connector access.
- Night shift and "both ways" work only on forks. Nothing changes the child's own Sprite unattended.
- Guests never reach the child's Sprite or Notebook.
- No key, token or passphrase in tracked files, logs or fixtures. Keys live in the connector gateway; laptop development reads `.env`.
- Every platform call goes through `SpriteDriver` and the rate limiter in `packages/core/src/ops.ts`. Every partner call goes through `packages/connectors` so it is counted, cached and replayable.
- Every published number comes from a file in `docs/evidence/` written by a `bench/` script, and names where it ran (laptop stand-in, wreck fork, guest fork, child sprite). `pnpm claims` must pass.
- Results from the laptop stand-in are never described as Sprite results.
- Public copy never says "first", "only", "unbreakable", "cannot break", "safe for kids" or claims compliance with any child-privacy rule.
- Child-facing copy: short words, short sentences, no emojis, no em dashes.

## Stack

TypeScript (strict, ESM), Node 22 or newer, pnpm workspaces, Hono, `node:sqlite`, zod, React with Vite for pages, vitest, esbuild.

```
packages/core        pure decision code and types
packages/kit         game engine, settings schema, play-test, the `sandpit` CLI
packages/drivers     SpriteDriver: local stand-in and the Sprites HTTP API
packages/connectors  gateway client with record and replay; hearing, memory, family folder, model
apps/line            the Line: server, database, pages, automations
apps/pit             the pit service: game, builder loop, play-test
bench                wreck suite, probes, timing runs
docs                 CLAIMS.md, EVAL.md, ARCHITECTURE.md, evidence/
scripts              setup, offline demo, claims check
```

Modes: `SANDPIT_DRIVER=local|sprites`, `SANDPIT_CONNECTORS=gateway|direct|local|replay`. `local` + `local` needs no account or network and is what the tests and `pnpm demo` use.

## Known platform facts

- Sprites API calls need the header `Sprites-Api-Version: 2026-12-01`.
- Connector gateway on a Sprite: `http://sprite.internal/v1/gateway/<provider>/<connection_id>/<path>`, no Authorization header. It returns 403 until an access policy grants the Sprite.
- A Sprite sleeps after 30 seconds idle; an open HTTP request keeps it awake. Background work alone does not.
- A checkpoint saves the filesystem, services and automations, not memory. A restore discards everything written since. Only the last 100 checkpoints are kept. At most 30 checkpoint, restore and fork operations a minute.
- A fork copies labels (and so connector and service grants), starts stopped, with private URLs.
- The Deepgram connector forwards only prerecorded `/v1/listen` and buffered `/v1/speak`. No WebSocket.
- Pinecone document and fused search need `X-Pinecone-Api-Version: 2026-10`. Indexes cannot be deleted through the connector.
- The Box connector uploads up to 50 MiB, cannot delete or change sharing. File version history needs a paid Box plan.
- HTTP exec stops after 30 seconds by default (10 minutes at most).

## Conventions

- One package per concern; `packages/core` imports nothing but zod.
- Tests sit in `<package>/test/*.test.ts` and run with `pnpm test` from the root, offline.
- Errors shown to a child come from `packages/core/src/childwords.ts`, never from a raw exception.
- Commit one finished, tested change at a time with a short plain message.

## Definition of done for any task

- Runs end to end from a clean checkout: `pnpm install && pnpm build && pnpm test`.
- Works offline from the local stand-ins or the replay cache.
- No secret in tracked files.
- Tests pass, and the new behaviour has tests.
- The task file's notes say what changed.
