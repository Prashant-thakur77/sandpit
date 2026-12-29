# How Sandpit is put together

Sandpit gives one child a computer with a game-making agent on it. The child says a change, the
agent makes it and plays it to check it, and every sentence becomes a save point of the whole
computer, drawn as a dot on a line. Going back is a restore of that computer.

This page is the design. None of it has run on a real Sprite yet; so far it has run on the laptop
stand-in described at the end.

Nothing on this page is a measurement. Numbers live on the proof page (`/proof`) and come from
the files in `docs/evidence/`.

## Two Sprites, and why

A restore throws away everything written on a Sprite since the checkpoint. If the list of dots
and the child's Notebook lived on the same Sprite as the game, going back would erase them. So
they live on a second Sprite that is never restored.

| Sprite | Holds | May do | May not do |
|---|---|---|---|
| `line` (the Line) | The version line, the Notebook, the acts log, the grown-up page, the database, the automations, every partner connector | Serve the pages. Call the pit service on pit, guest and wreck Sprites. Checkpoint, restore and fork them under capability grants, with no token. Call hearing, memory, the family folder and the model | It is never restored, so nothing a restore does can remove a dot or a Notebook line |
| `pit-<alias>` (the pit) | The child's game project: `game.json`, `rules.js`, drawings, packages, its own git history, the built game, the builder loop | Build and serve the game, run the play-test, call the model through the gateway, reach package registries | Reach the Line, the Notebook, hearing, memory or the family folder. It has no automations and no partner connector |
| `pit-<alias>-b` | A fork of the pit for "both ways" or for night shift | The same as the pit | It is made and destroyed by the Line. One user at a time |
| `pit-<alias>-ahead` | A stopped fork that holds dots later than where the child went back to | The same as the pit | Made and destroyed by the Line |
| `guest-1`, `guest-2`, `guest-git` | Forks of the pit's `golden` checkpoint for visitors, and the git twin | The same as the pit, under the label `guest` | Reach the child's pit, line or Notebook |
| `wreck-<n>` | Short-lived forks for tests and the timing sample | The same as the pit, under the label `wreck` | Outlive their job: tidy-up destroys old ones |

How the split is enforced on the platform (set by `scripts/setup.ts`, planned in
`packages/core/src/platform.ts`):

- Labels: `line` on the Line; `pit`, `guest` or `wreck` on the others; `model` on every Sprite
  that may call the model.
- Service grants for the service `pit`, all with the Line as the source (`line -> pit`,
  `line -> guest`, `line -> wreck`).
- Capability grants, which are service grants whose service name is the capability, all with the
  Line as the source: `sprite.checkpoint`, `sprite.restore`, `sprite.start` and `sprite.stop` to
  `pit`, `guest` and `wreck`; `sprite.fork` to `pit` and `guest`; `sprite.destroy` to `guest`,
  `wreck` and `spare`. There is no destroy grant to `pit`, so the platform itself refuses to
  destroy the child's Sprite from the Line. No grant has a pit, guest or wreck as its source.
- Connector policies: the partner connectors answer to the label `line`; the model connector
  answers to the label `model`.
- Egress policy on pit, guest and wreck Sprites: package registries and the gateway, then deny
  everything else. A site is added by a parent's approval followed by one command.
- Public URL: the Line alone. Every other Sprite's URL stays private.
- Spend limits: one a Sprite.

```
                      the child's browser            a visitor's browser
                              |                              |
                              v                              v
  +--------------------------------------------------------------------------+
  |  line  (never restored)                                                  |
  |  pages + JSON API      database: dots, moves, Notebook, acts, nights     |
  |  automations: night, night-again, tidy, guest-reset, timing-sample,      |
  |               weekly                                                     |
  +----+------------------+-------------------+------------------------------+
       | service grant    | capability grants | connector gateway
       | (service `pit`)  | checkpoint,       | (label `line`)
       |                  | restore, fork     |
       v                  v                   +--> hearing
  +-----------------------------+             +--> memory
  |  pit-<alias>                |             +--> family folder
  |  ~/game, builder, play-test |             +--> another connector goes here
  +--------------+--------------+
                 | fork of a checkpoint
     +-----------+------------+----------------+
     v                        v                v
  pit-<alias>-b        pit-<alias>-ahead    guest-1, guest-2, guest-git, wreck-<n>
  (both ways, night)   (later dots)         (visitors, tests)

  pit, guest and wreck Sprites reach: package registries, and the model through the
  gateway (label `model`). Nothing else.
```

## The order of work for one change

`apps/line/src/change.ts` runs these steps. Code decides each one.

1. Filter. A sentence that gives or asks for a personal detail is refused with child words.
2. Sort. Rules decide what kind of sentence it is. The model is asked when the rules are unsure;
   if it is still unsure the child gets a choice, never a guess.
3. Budget check for this child or this visitor.
4. Checkpoint the pit as `pre<id>`: the save from before the change.
5. Make the change by the cheapest path that can do it: a rule (plain code gives a patch), then
   quick (the model gives a patch and code checks it), then the builder loop on the pit.
6. Play-test on the pit. If a rule or quick change fails it, the builder gets one try.
7. Checkpoint the pit as `d<id>` and write the dot. "Works" is the play-test's verdict.
8. If it does not work and the child's standing order says so, restore to the last dot that
   worked, write that in the acts log, and tell the child.
9. If it works, in the background: a summary, the memory index, and the playable filed in the
   family folder. What fails here is retried by tidy-up and shown as not filed yet.

## Night shift

`apps/line/src/night.ts` works on a fork (`pit-<alias>-b`) of the child's current dot and never
on the child's own pit. Each parked idea starts from the same save, is built with the night
budget, play-tested and saved as a dot of kind `night` held by the fork. In the morning the page
shows both games. Keep carries the idea's files into the child's pit as a new dot (or says the
idea again when the game has moved on). Bin destroys the copy. Every job writes a dated row,
failures included; the rows are on `/proof` and on the grown-up page. With no model connected,
ideas a rule can make are tried and the rest are marked as needing the helper.

The same file holds the other jobs: tidy-up (re-file, re-index, archive old dots to the folder,
destroy stale forks), the guest reset, the timing sample and the weekly card. `apps/line/src/cli.ts`
runs one job per call; the automations on the Line call it.

## Who decides what

Plain code decides. The model reads and explains. Each rule has one file in `packages/core/src/`
and a test beside it in `packages/core/test/`.

| Decision | File |
|---|---|
| Whether a sentence carries a personal detail | `filter.ts` |
| What kind of sentence it is, and when to ask instead of guess | `sorter.ts` |
| What a rule-path sentence changes | `rulepath.ts` |
| Whether a patch from the model is allowed | `patch.ts`, `quickpath.ts` |
| What the builder's tools may touch and run | `tools.ts` |
| Turns, seconds and spend for one change | `budget.ts` |
| Checkpoint names, when the save from before is deleted, which Sprite may be destroyed, the receipt of a move | `line.ts` |
| How a move is done: restore, the "ahead" machine, or files | `plan.ts` |
| How many platform operations a minute | `ops.ts` |
| Standing orders and when they fire | `orders.ts` |
| Habits read from the line | `habits.ts` |
| Words sent to hearing | `keyterms.ts`, `hearing.ts` |
| Whether a spoken memory is sure enough to jump | `jump.ts`, `rrf.ts` |
| Which files may be carried between machines | `carry.ts` |
| Both ways: which machine, whether the two differ, which may be kept | `both.ts` |
| Night shift: whether to run, which ideas, the budget, carry or say again, what to archive, the log words | `night.ts` |
| The weekly card, the sweater card, the parent's note | `weekly.ts` |
| Whose approval counts, sessions, passphrases | `parent.ts`, `parentpage.ts` |
| What may be public | `publish.ts` |
| Allowed sites: the host a blocked step wanted, the status of a request, the command | `sites.ts` |
| Guest limits and live or recording | `guestlimits.ts` |
| The set-up plan, egress rules, automations, tear-down targets | `platform.ts` |
| How natural breakage is counted | `natural.ts` |
| Every sentence a child sees or hears | `childwords.ts` with `data/childwords.json` |

Drivers and connectors do not decide. `packages/drivers` is the one way to the platform (a local
stand-in, the grants driver and the Sprites HTTP API behind the same interface). `packages/connectors` is the one way
to a partner, so every call is counted and can be replayed.

## How the Line controls other Sprites

This is the plan. None of it has run on a real Sprite.

The Line holds no token. It controls the pit and its forks with capability grants, by running the
`sprite-env` tool that every Sprite has. `SANDPIT_DRIVER=sprites` with `SANDPIT_CONTROL=grants`
selects this (`packages/drivers/src/grants/`); it is the default when no token is in the
environment, and setup writes it into the Line's settings.

| `SANDPIT_CONTROL` | Who uses it | How |
|---|---|---|
| `grants` | The Line on a Sprite | `sprite-env` under capability grants. No exec and no file access on another Sprite |
| `direct` | A laptop: setup, the bench | The Sprites HTTP API with `SPRITES_TOKEN` |
| `gateway` | Nobody by default | The HTTP API through a Custom API connection. Reported closed by the platform: the gateway is said to refuse a connection that targets the Sprites API itself. The code is kept and is chosen by name alone |

Every command line is built from one data file, `packages/drivers/src/grants/commands.json`. To
correct a form, change it there. No form is confirmed. Two are reported to work by others; the rest
are guesses.

| Form | Command line in the data | Standing | If it fails |
|---|---|---|---|
| `restore` | `sprite-env sprite restore <name> <checkpoint>` | Reported, unverified | The move fails and says so |
| `destroy` | `sprite-env sprite destroy <name>` | Reported, unverified | The spare stays until teardown |
| `selfCheckpoint` | `sprite-env checkpoints create --id <id> --comment <text>` | The command is documented; the two flags are guesses, unverified | See `checkpoint` |
| `checkpoint` | `sprite-env sprite checkpoint <name> <id> --comment <text>` | Guess, unverified | The Line asks the pit to checkpoint itself (`POST /checkpoint`, which runs `selfCheckpoint`) |
| `fork` | `sprite-env sprite fork <name> <checkpoint> <new name>` | Guess, unverified | No fork: both ways, night shift and the ahead machine do not run |
| `start` | `sprite-env sprite start <name>` | Guess, unverified | The Line calls the pit service, which wakes the Sprite, and waits |
| `stop` | `sprite-env sprite stop <name>` | Guess, unverified | The Sprite is left to sleep by itself when idle |
| `listCheckpoints` | `sprite-env sprite checkpoints <name>` | Guess, unverified | The Line asks the pit (`GET /checkpoints`, which runs `selfListCheckpoints`) |
| `selfListCheckpoints` | `sprite-env checkpoints list` | Guess, unverified | With both list ways failing the Line cannot start |
| `deleteCheckpoint` | `sprite-env sprite delete-checkpoint <name> <id>` | Guess, unverified | The checkpoint stays; the platform keeps the newest hundred |
| `get` | `sprite-env sprite get <name>` | Guess, unverified | A Sprite whose pit service answers is taken as there and running |
| `list` | `sprite-env sprite list` | Guess, unverified | The Line checks the names it knows, one at a time |
| `help` | `sprite-env sprite --help` | Guess, unverified | The self-test says the tool was not found |

When the Line starts it runs `probeControl`: each form that changes nothing (`help`, `get`,
`listCheckpoints`, `list`) once against the child's pit, plus the pit's `/health` and
`/checkpoints`. The report says which forms worked and keeps the start of the tool's own help text,
so a wrong guess is found in one call. It is written to `ops.jsonl` and shown on the grown-up page.
Forms that change something are never run by the self-test; each is recorded as working or failed
when it is next needed, along with the way that worked (the grant, or the pit).

Because the Line cannot run a command on another Sprite, the pit service has three routes for it.
They are reached through the service grant from the label `line`; the pit has no public URL.

| Route | Does |
|---|---|
| `POST /scripted` `{ id }` | Runs one command list from a fixed set held in the pit bundle: the terminal listings, the git twin's recovery, one build with a commit, and the scripted wrecks of `bench/wrecks/scripted.json`. Nothing in the request is run as a command. A wreck or the git reset runs when the role in `pit.json` is `guest` or `wreck`; the child's pit (role `child`, or no role) refuses. The decision is `scriptedAllowed` in `packages/core/src/scripted.ts` |
| `POST /checkpoint` `{ id, comment }` | The Sprite checkpoints itself with `sprite-env checkpoints create`. This is documented to work from a shell or a service and to be refused with a conflict through the HTTP exec API |
| `GET /checkpoints` | The Sprite lists its own checkpoints |

The Line uses the driver's `exec` where the driver has one (`supportsExec`: the stand-in and
`direct`) and `/scripted` where it does not (`grants`). When a wreck has taken the pit service
down, `/scripted` cannot answer: the terminal pane says so in plain words, and going back still
works, because restore goes through the grant and not through the pit. Under grants the boot id in
a move's receipt comes from the pit's `/health`.

Open points, all unverified:

- A fork copies its source's labels, and nothing the Line can call changes a label. A `-b` or
  `-ahead` fork of the child's pit therefore carries `pit`, which has no destroy grant. The plan
  grants destroy on the label `spare`; a spare gets that label from a call that holds a token, or
  it stays until `pnpm setup:sprites --teardown`. Whether a grant can name a Sprite instead of a
  label is not known.
- For the same reason a guest fork the Line makes from the child's pit under grants would carry
  the label `pit` and the role `child`, and its pit would refuse the wrecks. So when a guest fork
  that setup made is there (label `guest`, role `guest`), the Line uses it as it is.
- The Line cannot make the golden pit under grants. Setup makes it.

## Where another connector would attach

1. Add an interface and two implementations (the real one and a local stand-in) under
   `packages/connectors/src/<name>/`, and return it from `createConnectors` in
   `packages/connectors/src/index.ts`. Calls go through `gatewayFetch`, so they are counted.
2. Give it a connection id variable `SANDPIT_CONN_<NAME>` and read it in
   `apps/line/src/world.ts` (`connectorsFromEnv`). With no id the stand-in is used and the page
   says so.
3. On the platform, give the connection an access policy with the label `line`. The pit never
   gets it.
4. Call it from the Line in the background step of a change (step 9 above) or from a job in
   `apps/line/src/night.ts`. Any rule about when to call it goes in `packages/core/src/` with a test.

## What the laptop stand-in is

`SANDPIT_DRIVER=local` keeps each "Sprite" as a folder under `SANDPIT_DATA/sprites/`, with
checkpoints as copies of that folder. `SANDPIT_CONNECTORS=local` uses stand-ins for hearing,
memory, the folder and the model. It runs the same Line and pit code with no account. Results
from it are labelled "laptop stand-in" everywhere and say nothing about Sprites.

## Seeing what happens

The Line writes each step it takes as one event: the sentence coming in, the filter, the sort,
the budget check, each save, the path, each builder turn, the play-test, the new dot, a wreck,
a restore, a copy, a memory search, a folder upload and each partner call. An event has a time,
a kind, the machine, the dot and how long the step took. It never holds sound, a key or a
visitor id. `packages/core/src/hoodevents.ts` decides what an event may hold, who may see it
and when a step counts as slow. The newest 2000 events are kept in the Line's database.

- `/hood` shows the machines, the saves beside their dots, the saves used this minute, the
  partner calls, the last change as bars and the feed as it happens. A guest sees the events
  of their own guest machine. The child's machine and the Notebook are not in a guest's view.
- "Look inside" on a dot shows the sentence, the path, the cost, what changed in plain words
  and what the play-test looked at. `packages/core/src/gamediff.ts` words the change from the
  two settings files. A failed play-test is shown as failed.
- `/compare` puts two dots side by side with the words for what changed between them.
- `GET /api/health` gives the version, the modes, where the Line runs, the uptime and the
  counts of dots and events. `pnpm checkup` checks a checkout and prints one line a check.
- "Start a new game" lists the kinds the kit offers. Each game gets a machine and a line of
  its own, and the older games stay on the "My games" list. The rules are in
  `packages/core/src/kinds.ts`.
