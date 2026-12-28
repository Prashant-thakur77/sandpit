# Sandpit

**Sandpit gives a child of 8 to 12 their own computer, a Sprite, with a game-making agent on it: the child says a change, the agent builds it and plays it, and every sentence becomes a save point of the whole machine that they can slide back to.**

Say it, play it, wreck it, slide back.

![A sample cat game above a line of dots. A sentence is typed and a new dot lands. The red button wrecks the computer and the game breaks. The line is pulled back one dot and the game plays again, while the copy that has git as its undo stays broken.](docs/assets/hero.gif)

*Recorded from the guest page of the laptop demo, on the laptop stand-in, with a sample game. Waits are cut short. Nothing in it ran on a Sprite.*

| | |
|---|---|
| Live demo | Coming: runs on a Sprite |
| Laptop demo | `pnpm demo` |
| What we measured | [docs/EVAL.md](docs/EVAL.md) |
| How it works | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| Licence | MIT, see [LICENSE](LICENSE) |

## Where this stands today

Read this before anything else on the page.

- Sandpit has not run on a real Sprite yet. The code for Sprites is written and tested against a recorded fake of the Sprites API. It is waiting for a live run.
- Every number on this page comes from a laptop stand-in. There a "machine" is a folder, a checkpoint is a copy of that folder, and a restore copies it back.
- No child has used Sandpit. The game and the line you see in the demo are a sample we made.
- The laptop demo makes no call to a model, Deepgram, Pinecone or Box. It uses a stand-in for each.

## Try it in three steps

You need Node 22 or newer and pnpm. You do not need an account or a key.

1. Clone this repository and open its folder.
2. `pnpm install && pnpm build`
3. `pnpm demo`

The demo makes a sample game, says a few sample sentences, wrecks the game, pulls the line back and leaves the page running. Open `http://localhost:8787/try`. The page has a list called "Try these":

1. Press "Try it yourself".
2. Type "make the cat jump higher" and press Go. Watch the dot land.
3. Press Wreck everything. Watch both games stop.
4. Pull the line back one dot. Yours plays again.
5. Type "go back to when the cat was purple". Open the dot that lights up.
6. Open the Family folder tab. Your versions are there.

On the laptop you type in place of talking, and the family folder is a folder on your disk.

![The guest page before a visit starts, with the list of things to try.](docs/assets/try.png)

*The guest page of the laptop demo. The "computer" in it is a folder on the laptop.*

## The problem

Think of a child of 8 to 12 with a game in their head. They type slowly. No adult at home writes code.

Parents have already tried to give children a coding agent. Here is what they report, and what the tools say:

- One parent built a record button so that a seven-year-old could speak changes to a coding agent, because he types slowly. [Source](https://maryrosecook.com/blog/post/making-a-game-with-my-son)
- A parent and son built a game with a coding agent, hit a wall, and asked how to start over. [Source](https://www.skool.com/cliefnotes/my-son-and-i-have-been-building-a-game-without-knowing-how-games-are-built-how-do-we-start-over)
- Another parent approves every file change by hand for their children. [Source](https://vanja.io/claude-code-for-kids/)
- Scratch, which is made for this age, is built for tinkering. Its blocks leave no way to make a syntax error. [Source](https://web.media.mit.edu/~mres/scratch/scratch-cacm.pdf)
- A Sprite checkpoint saves the filesystem and the services while the Sprite runs. A restore puts the whole filesystem back. [Source](https://docs.fly.io/sprites/concepts/checkpoints)

All three parent reports come from homes where a parent codes. We have no report from a home where nobody does.

A chat tool can also make a simple game. Sandpit does not claim to do that part better. Its claim is about the computer the game lives on. When an agent builds on a real machine, some breakages sit outside the project's files: the packages, the tools, the settings, the project folder itself. Undoing files does not bring those back. Putting the whole machine back does. Then "I broke it" becomes "pull the line back".

## What it does

1. The child says a change, or types it.
2. Plain code checks the sentence. A sentence that gives or asks for a personal detail is refused in words a child can read.
3. The child's Sprite (the pit) is saved before anything changes.
4. The change is made the cheapest way that works: a rule in plain code, then a small patch from the model that code checks, then a builder loop on the pit.
5. A play-test plays the game for ten pretend seconds. Its answer decides if the version "works". Nothing else does.
6. The pit is saved again. A new dot lands on the line under the game.
7. To go back, the child pulls the line to a dot. The whole machine goes back to that save.
8. The line and the child's Notebook live on a second Sprite (the Line). That one is never restored, so going back does not touch them.

Also built: going back by a spoken memory ("when the cat was purple"), trying an idea both ways side by side, a night shift that tries parked ideas on a copy, a grown-up page for approvals, and a family folder with a copy of each working version.

On the laptop demo, steps 1 to 8 run with stand-ins. The model step is not called there: the rule path does the work.

![The child's page: the game, the box to say a change, and the line of dots.](docs/assets/first-screen.png)

*The child's page in the laptop demo, with the sample game.*

## Why a Sprite

Every row is built and tested against a recorded fake of the Sprites API. Every row is waiting for a live run.

| Sprite feature | Its job here | Where to see it | State |
|---|---|---|---|
| Checkpoint | One save of the whole computer for each sentence | `apps/line/src/change.ts`, `packages/core/src/line.ts` | Built, waiting for a live run |
| Restore | Going back to a dot puts the whole machine back | `apps/line/src/moves.ts`, `packages/core/src/plan.ts` | Built, waiting for a live run |
| Fork | Two machines from one save: both ways, night shift, guest computers | `apps/line/src/both.ts`, `apps/line/src/night.ts`, `apps/line/src/guest.ts` | Built, waiting for a live run |
| Two Sprites and service grants | The line and the Notebook sit on a Sprite that is never restored | `packages/core/src/platform.ts`, `scripts/setup.ts` | Built, waiting for a live run |
| Automations | Night shift, tidy-up and the guest reset run with nobody awake | `apps/line/src/cli.ts`, `packages/core/src/platform.ts` | Built, waiting for a live run |
| Network policy | The pit may reach package registries and the gateway, and nothing else | `packages/core/src/platform.ts`, `packages/core/src/sites.ts` | Built, waiting for a live run |
| Sleep when idle, spend limit | A Sprite costs money while it is in use, up to a set ceiling | `scripts/setup.ts` | Built, waiting for a live run |
| Connector gateway | Keys stay off both Sprites | `packages/connectors/src/gateway.ts` | Built, waiting for a live run |
| Capability grants and `sprite-env` | The Line checkpoints, restores and forks the game computers with no token on it. Every platform call goes through one driver, and every command form sits in one data file | `packages/drivers/src/grants/`, `packages/drivers/src/grants/commands.json`, `packages/core/src/ops.ts` | Built, waiting for a live run |
| Sprites HTTP API | Setup and the bench call the platform from a laptop with a token | `packages/drivers/src/sprites-api/`, `scripts/setup.ts` | Built, waiting for a live run |

## Connectors

| Connector | Its job here | Where to see it | On the laptop demo | State |
|---|---|---|---|---|
| Deepgram | Hears the child. The Notebook's words are sent along so made-up names come out right | `packages/connectors/src/hearing/deepgram.ts`, `packages/core/src/keyterms.ts` | Typing | Built, waiting for a live run |
| Pinecone | Finds the dot that a spoken memory means | `packages/connectors/src/memory/pinecone.ts`, `packages/core/src/jump.ts` | A local index | Built, waiting for a live run |
| Box | Holds the family's copy of each working version | `packages/connectors/src/folder/box.ts` | A local folder | Built, waiting for a live run |
| Model | Makes the changes that no rule covers | `packages/connectors/src/model/anthropic.ts`, `apps/pit/src/builder.ts` | Not called. The rule path does the work | Built, waiting for a live run |

## What we measured

The question: when the computer that holds the game is damaged, which way of going back gets the game playing again?

We wrote <!-- claim:laptop-stand-in.wrecks.listed -->23<!-- /claim --> wrecks. A wreck is a fixed list of shell commands, such as deleting the packages or the whole project folder. Each wreck ran <!-- claim:laptop-stand-in.wrecks.runs-each -->9<!-- /claim --> times: three times for each of three ways of going back. That made <!-- claim:laptop-stand-in.wrecks.runs -->207<!-- /claim --> runs. The rules were written down before any run: [bench/RULES.md](bench/RULES.md).

<!-- claim:laptop-stand-in.wrecks.counted -->18<!-- /claim --> of the wrecks broke the game every time. This table counts those. It ran on the **laptop stand-in**, not on a Sprite.

| Kind of wreck | Wrecks | Slider (whole machine) | Git alone | Git plus a reinstall script |
|---|---|---|---|---|
| Tracked files | <!-- claim:laptop-stand-in.wrecks.kind.tracked-files.count -->4<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.kind.tracked-files.slider -->4 of 4<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.kind.tracked-files.git -->4 of 4<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.kind.tracked-files.reinstall -->4 of 4<!-- /claim --> |
| Git history | <!-- claim:laptop-stand-in.wrecks.kind.git-history.count -->1<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.kind.git-history.slider -->1 of 1<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.kind.git-history.git -->1 of 1<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.kind.git-history.reinstall -->1 of 1<!-- /claim --> |
| Built files | <!-- claim:laptop-stand-in.wrecks.kind.built-files.count -->1<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.kind.built-files.slider -->1 of 1<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.kind.built-files.git -->1 of 1<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.kind.built-files.reinstall -->1 of 1<!-- /claim --> |
| Packages | <!-- claim:laptop-stand-in.wrecks.kind.packages.count -->2<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.kind.packages.slider -->2 of 2<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.kind.packages.git -->0 of 2<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.kind.packages.reinstall -->2 of 2<!-- /claim --> |
| Tools | <!-- claim:laptop-stand-in.wrecks.kind.tools.count -->4<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.kind.tools.slider -->4 of 4<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.kind.tools.git -->0 of 4<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.kind.tools.reinstall -->4 of 4<!-- /claim --> |
| Settings | <!-- claim:laptop-stand-in.wrecks.kind.settings.count -->3<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.kind.settings.slider -->3 of 3<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.kind.settings.git -->0 of 3<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.kind.settings.reinstall -->2 of 3<!-- /claim --> |
| Project folder | <!-- claim:laptop-stand-in.wrecks.kind.project-folder.count -->1<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.kind.project-folder.slider -->1 of 1<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.kind.project-folder.git -->0 of 1<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.kind.project-folder.reinstall -->0 of 1<!-- /claim --> |
| Permissions | <!-- claim:laptop-stand-in.wrecks.kind.permissions.count -->1<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.kind.permissions.slider -->1 of 1<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.kind.permissions.git -->0 of 1<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.kind.permissions.reinstall -->0 of 1<!-- /claim --> |
| Several at once | <!-- claim:laptop-stand-in.wrecks.kind.several.count -->1<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.kind.several.slider -->1 of 1<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.kind.several.git -->0 of 1<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.kind.several.reinstall -->0 of 1<!-- /claim --> |
| **All kinds** | **<!-- claim:laptop-stand-in.wrecks.all.count -->18<!-- /claim -->** | **<!-- claim:laptop-stand-in.wrecks.all.slider -->18 of 18<!-- /claim -->** | **<!-- claim:laptop-stand-in.wrecks.all.git -->6 of 18<!-- /claim -->** | **<!-- claim:laptop-stand-in.wrecks.all.reinstall -->14 of 18<!-- /claim -->** |

In plain words, on the laptop stand-in:

- Git alone brought back <!-- claim:laptop-stand-in.wrecks.all.git -->6 of 18<!-- /claim --> wrecks. Those were damage to files that git tracks, and to built files.
- Git plus a reinstall script brought back <!-- claim:laptop-stand-in.wrecks.all.reinstall -->14 of 18<!-- /claim -->. That is most of them. A careful adult could set up such a script.
- Putting the whole machine back brought back <!-- claim:laptop-stand-in.wrecks.all.slider -->18 of 18<!-- /claim -->.
- The wrecks that the reinstall script did not bring back: <!-- claim:laptop-stand-in.wrecks.missed.reinstall.ids -->registry-poisoned, project-gone, game-folder-locked, everything<!-- /claim -->.
- <!-- claim:laptop-stand-in.wrecks.left-out -->5<!-- /claim --> wrecks never broke the game (<!-- claim:laptop-stand-in.wrecks.left-out.ids -->history-gone, history-head-broken, kit-broken, disk-junk, no-op<!-- /claim -->). They are in no count above.

What this does and does not show:

- On the stand-in, the slider copies a saved folder back. So the slider column wins by construction. It shows which damage a whole-machine restore reaches. It does not show that a Sprite restore works, or how fast it is.
- We wrote the wrecks and we wrote the check. This is a map of where each way stops. It is not an outside test.

Controls, on the laptop stand-in: <!-- claim:laptop-stand-in.controls.pass -->2 of 2<!-- /claim --> passed. The wreck that does nothing gave "<!-- claim:laptop-stand-in.control.noop-wreck.got -->0 of 20 runs flagged broken, 0 stopped with an error<!-- /claim -->". Restoring to the save just taken gave "<!-- claim:laptop-stand-in.control.restore-to-current.got -->0 files differ of 1424<!-- /claim -->".

One more result, also on the laptop stand-in and with no model: we said <!-- claim:laptop-stand-in.paths.outside.sentences -->40<!-- /claim --> sentences from an outside writer to the change loop. Plain rules made a working change for <!-- claim:laptop-stand-in.paths.outside.rule -->6 of 40<!-- /claim --> of them. <!-- claim:laptop-stand-in.paths.outside.needs-helper -->27<!-- /claim --> would need the model. So without a model, Sandpit handles a small share of what a new person asks for.

The evidence files:

- [docs/evidence/wrecks-laptop-stand-in.jsonl](docs/evidence/wrecks-laptop-stand-in.jsonl): one line for each run
- [docs/evidence/controls.jsonl](docs/evidence/controls.jsonl)
- [docs/evidence/timings-laptop-stand-in.jsonl](docs/evidence/timings-laptop-stand-in.jsonl): times of a folder copy, kept to show the harness works
- [docs/evidence/paths.jsonl](docs/evidence/paths.jsonl)
- [docs/evidence/README.md](docs/evidence/README.md): what each file means

`pnpm claims` recomputes every number on this page from those files and fails if one differs. The full write-up is [docs/EVAL.md](docs/EVAL.md). The list of claims is [docs/CLAIMS.md](docs/CLAIMS.md).

## What is not proven yet

- **A real Sprite.** No checkpoint, restore or fork has run on one. The set-up script has not run against a real account. Wreck and timing runs on Sprite forks are owed.
- **Speed.** We have no time for a Sprite checkpoint or restore. The stand-in times are times of a folder copy.
- **The model.** No model call has been made. The quick path and the builder loop are tested with a fake model.
- **Deepgram, Pinecone and Box.** No call has been made to any of them. Hearing, memory search and the family folder are tested with stand-ins.
- **Outside wrecks.** Wrecks written by a second model, and wrecks picked by visitors on a live guest page, have not run.
- **A child.** No child has used Sandpit. We do not know yet if a child of 8 to 12 can use the line.
- **Cost.** We have no cost figure for a real set-up.

## Who decides what

Plain code decides. The model reads and explains. A person approves.

| Who | Decides | Where |
|---|---|---|
| Code | If a sentence carries a personal detail | `packages/core/src/filter.ts` |
| Code | What kind of sentence it is, and when to ask the child in place of a guess | `packages/core/src/sorter.ts` |
| Code | What a rule-path sentence changes | `packages/core/src/rulepath.ts` |
| Code | If a patch from the model is allowed | `packages/core/src/patch.ts`, `packages/core/src/quickpath.ts` |
| Code | If a version works | `packages/kit/src/playtest.ts` |
| Code | Turns, seconds and spend for one change | `packages/core/src/budget.ts` |
| Code | If a spoken memory is sure enough to jump to a dot | `packages/core/src/jump.ts` |
| Code | When to go back without being asked | `packages/core/src/orders.ts` |
| Model | Writes a patch or builds on the pit, inside those limits. Says what it did in plain words | `packages/connectors/src/model/anthropic.ts`, `apps/pit/src/builder.ts` |
| Child | Picks when code is not sure. Picks which of two ways to keep | `packages/core/src/sorter.ts`, `packages/core/src/both.ts` |
| Parent | Approves anything public and any new site the pit may reach | `packages/core/src/parent.ts`, `packages/core/src/publish.ts`, `packages/core/src/sites.ts` |

Each rule in `packages/core/src/` has a test beside it in `packages/core/test/`. The full list is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## What it will not do

- Keep audio. A clip is held in memory for one request and is never written to disk.
- Hold a name, age, school, address, photo or account for the child. An alias picked by the parent is the one name it has.
- Pass on a sentence that gives or asks for a personal detail. Code stops it and says why in words a child can read.
- Let the pit browse the web. It may reach package registries and the gateway.
- Make anything public without the parent's approval. A public page shows the alias and nothing more about the child.
- Guess about the child. The Notebook holds counts from the line and the child's own sentences. It holds no guess about mood, skill or age.
- Change the child's own machine at night. Night shift works on a copy.
- Let a guest reach the child's Sprite or Notebook.
- Chat about anything but the game. There are no streaks, points or rewards for time spent, and no multiplayer.

Sandpit makes no claim about any child-privacy law. All sample data is made up and marked "sample".

## How it is put together

```
        the child's browser            a visitor's browser
                |                              |
                v                              v
  +------------------------------------------------------------+
  |  line  (never restored)                                    |
  |  pages and API    database: dots, moves, Notebook, acts    |
  |  automations: night shift, tidy-up, guest reset            |
  +----+------------------+------------------+-----------------+
       | service grant    | capability       | connector gateway
       |                  | grants: save,    |
       |                  | restore, fork    +--> hearing (Deepgram)
       v                  v                  +--> memory (Pinecone)
  +-----------------------------+            +--> family folder (Box)
  |  pit-<alias>                |
  |  the game, builder,         |
  |  play-test                  |
  +--------------+--------------+
                 | fork of a checkpoint
       +---------+----------+------------------+
       v                    v                  v
  pit-<alias>-b       pit-<alias>-ahead    guest-1, guest-2, guest-git
  (both ways, night)  (later dots)         (visitors)

  The pit and its forks reach package registries, and the model
  through the gateway. Nothing else.
```

On the laptop, each box is a folder and the same code runs. More detail: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Run it on real Sprites

[docs/STARTER.md](docs/STARTER.md) has the steps: what you need, a dry run that prints every request and sends none, the real run, the connectors and their policies, and how to take it all down.

```
pnpm setup:sprites --dry-run --alias <alias> --timezone <IANA zone>
```

That guide says so too: none of it has run against a real account yet.

## Commands

| Command | Does |
|---|---|
| `pnpm demo` | The laptop demo, left running on port 8787 |
| `pnpm test` | The test suite, offline |
| `pnpm claims` | Recomputes every published number from `docs/evidence/` and checks this page |
| `pnpm polish` | Checks the wording, the reading level, colour contrast and the pages |
| `pnpm capture` | Records the picture at the top of this page from the laptop demo |
| `pnpm --filter @sandpit/bench report` | Prints the measured tables |

## References

- Sprites checkpoints and restores: https://docs.fly.io/sprites/concepts/checkpoints
- Sprites overview: https://docs.fly.io/sprites/sprites-2/overview
- Sprites: https://fly.io/sprites/
- Scratch: Programming for All (Communications of the ACM, 2009): https://web.media.mit.edu/~mres/scratch/scratch-cacm.pdf
- A parent's record button for a seven-year-old: https://maryrosecook.com/blog/post/making-a-game-with-my-son
- A parent and son asking how to start over: https://www.skool.com/cliefnotes/my-son-and-i-have-been-building-a-game-without-knowing-how-games-are-built-how-do-we-start-over
- A parent approving each change by hand: https://vanja.io/claude-code-for-kids/
- The rules for every measurement here: [bench/RULES.md](bench/RULES.md)
