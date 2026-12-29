# Sandpit

**Sandpit gives a child of 8 to 12 their own computer, a Sprite, with a game-making agent on it: the child says a change, the agent builds it and plays it, and every sentence becomes a save point of the whole machine that they can slide back to.**

Say it, play it, wreck it, slide back.

![A sample cat game above a line of dots. A sentence is typed and a new dot lands. The red button wrecks the computer and the game breaks. The line is pulled back one dot and the game plays again, while the copy that has git as its undo stays broken.](docs/assets/hero.gif)

*Recorded from the guest page of the laptop demo, on the laptop stand-in, with a sample game. Waits are cut short. Nothing in it ran on a Sprite.*

| | |
|---|---|
| Live demo | Coming: runs on a Sprite |
| Recording and results | https://sandpit.prashantthakur.dev (a recorded laptop stand-in session; nothing there is live) |
| Laptop demo | `pnpm demo` |
| What we measured | [docs/EVAL.md](docs/EVAL.md) |
| How it works | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| Licence | MIT, see [LICENSE](LICENSE) |

## Where this stands today

- Everything measured so far ran on a laptop stand-in. There a "machine" is a folder, a checkpoint is a copy of that folder, and a restore copies it back.
- Nothing has run on a Sprite. The Sprite code is written and tested against a hand-written fake of the Sprites API. It is waiting for a live run.
- No connector call has been made. Deepgram, Pinecone, Box and the model each have a stand-in.
- No child has used Sandpit. The game and the line in the demo are a sample we made.

## Try it in three steps

You need Node 22 or newer and pnpm. You do not need an account or a key.

1. Clone this repository and open its folder.
2. `pnpm install && pnpm build`
3. `pnpm demo`

The demo makes a sample game, says a few sample sentences, wrecks the game, pulls the line back and leaves the page running. Open `http://localhost:8787/try` and follow the list called "Try these". On the laptop you type in place of talking, and the family folder is a folder on your disk.

![The guest page before a visit starts, with the list of things to try.](docs/assets/try.png)

*The guest page of the laptop demo. The "computer" in it is a folder on the laptop.*

## The problem

Think of a child of 8 to 12 with a game in their head. They type slowly. No adult at home writes code.

A chat tool can make a simple game. Sandpit does not claim to do that part better. Its claim is about the computer the game lives on. When an agent builds on a real machine, some breakages sit outside the project's files: the packages, the tools, the settings, the project folder itself. Undoing files does not bring those back. Putting the whole machine back does. Then "I broke it" becomes "pull the line back".

## What it does

1. The child says a change, or types it.
2. Plain code checks the sentence. One that gives or asks for a personal detail is refused in words a child can read.
3. The child's Sprite (the pit) is saved before anything changes.
4. The change is made the cheapest way that works: a rule in plain code, then a small patch from the model that code checks, then a builder loop on the pit.
5. A play-test plays the game for ten pretend seconds. Its answer alone decides if the version "works".
6. The pit is saved again. A new dot lands on the line under the game.
7. To go back, the child pulls the line to a dot. The whole machine goes back to that save.
8. The line and the child's Notebook live on a second Sprite (the Line). It is never restored, so going back does not touch them.

Also built: going back by a spoken memory ("when the cat was purple"), trying an idea both ways side by side, a night shift that tries parked ideas on a copy, a grown-up page for approvals, and a family folder with a copy of each working version.

Plain code decides, the model reads and explains, and a person approves. The table of who decides what, and the diagram, are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

![The child's page: the game, the box to say a change, and the line of dots.](docs/assets/first-screen.png)

*The child's page in the laptop demo, with the sample game.*

## Why a Sprite

None of this has run on a Sprite. Every row is the plan. Each is built and tested against a hand-written fake of the Sprites API, and each is waiting for a live run.

| Sprite feature | Its planned job here |
|---|---|
| Checkpoint | One save of the whole computer for each sentence |
| Restore | Going back to a dot puts the whole machine back |
| Fork | Two machines from one save: both ways, night shift, guest computers |
| Two Sprites and service grants | The line and the Notebook sit on a Sprite that is never restored |
| Capability grants | Planned and untested: the Line would checkpoint, restore and fork the game computers with no token on it. The command forms are guesses until a live run |
| Automations | Night shift, tidy-up and the guest reset are set to run with nobody awake |
| Network policy | The pit is to reach package registries and the gateway, and nothing else |
| Sleep when idle, spend limit | A Sprite should cost money while it is in use, up to a set ceiling |
| Connector gateway | Keys are to stay off both Sprites |

## Connectors

No call has been made to any of these yet. Each is built and tested with a stand-in.

| Connector | Its job here | On the laptop demo |
|---|---|---|
| Deepgram | Hears the child. The Notebook's words go along so made-up names come out right | Typing |
| Pinecone | Finds the dot that a spoken memory means | A local index |
| Box | Holds the family's copy of each working version | A local folder |
| Model | Makes the changes that no rule covers | Not called. The rule path does the work |

## What we measured

The question: when the computer that holds the game is damaged, which way of going back gets the game playing again?

We wrote <!-- claim:laptop-stand-in.wrecks.listed -->23<!-- /claim --> wrecks. A wreck is a fixed list of shell commands, such as deleting the packages or the whole project folder. <!-- claim:laptop-stand-in.wrecks.counted -->18<!-- /claim --> of them broke the game every time, and the table counts those. It ran on the **laptop stand-in**, not on a Sprite.

| Way of going back | Wrecks it brought back |
|---|---|
| Slider (whole machine) | <!-- claim:laptop-stand-in.wrecks.all.slider -->18 of 18<!-- /claim --> |
| Git alone | <!-- claim:laptop-stand-in.wrecks.all.git -->6 of 18<!-- /claim --> |
| Git plus a reinstall script | <!-- claim:laptop-stand-in.wrecks.all.reinstall -->14 of 18<!-- /claim --> |

On the stand-in the slider copies a saved folder back, so its row wins by construction. It shows which damage a whole-machine restore reaches. It does not show that a Sprite restore works, or how fast it is. We wrote the wrecks and the check, so this is not an outside test.

Going back by a memory, on the laptop stand-in with a local index in place of Pinecone: the right version was the top answer for <!-- claim:laptop-stand-in.memory.fused.rank-one -->6 of 15<!-- /claim --> outside phrases and was among the three shown for <!-- claim:laptop-stand-in.memory.fused.in-three -->10 of 15<!-- /claim -->. It went straight to a version for <!-- claim:laptop-stand-in.memory.fused.jumped -->3 of 15<!-- /claim -->, and that version was the wrong one for <!-- claim:laptop-stand-in.memory.fused.jumped-wrong -->2 of 15<!-- /claim -->. Most of its jumps were wrong. That is a poor result and we are keeping it.

Sentences with no model, on the laptop stand-in: plain rules made a working change for <!-- claim:laptop-stand-in.paths.outside.rule -->7 of 40<!-- /claim --> sentences from an outside writer, and <!-- claim:laptop-stand-in.paths.outside.needs-helper -->25<!-- /claim --> would need the model.

Everything else is in [docs/EVAL.md](docs/EVAL.md): the full tables, the controls, the timings, what went wrong and what is still owed on a real Sprite. `pnpm claims` recomputes every measured result on this page (the numbers inside claim markers) from the files in `docs/evidence/` and fails if one differs. It does not check plain facts such as the Node version or the port.

## What it will not do

- Keep audio. A clip is held in memory for one request and is never written to disk.
- Hold a name, age, school, address, photo or account for the child. An alias picked by the parent is the one name it has.
- Pass on a sentence that gives or asks for a personal detail.
- Let the pit browse the web. It may reach package registries and the gateway.
- Make anything public without the parent's approval. A public page shows the alias and nothing more about the child.
- Guess about the child's mood, skill or age.
- Change the child's own machine at night. Night shift works on a copy.
- Let a guest reach the child's Sprite or Notebook.
- Chat about anything but the game. There are no streaks, points or rewards for time spent.

Sandpit makes no claim about any child-privacy law. All sample data is made up and marked "sample".

## Run it on real Sprites

[docs/STARTER.md](docs/STARTER.md) has the steps: what you need, a dry run that prints every request and sends none, the real run, the connectors and their policies, and how to take it all down. None of it has run against a real account yet.

## Commands

| Command | Does |
|---|---|
| `pnpm demo` | The laptop demo, left running on port 8787 |
| `pnpm test` | The test suite, offline |
| `pnpm claims` | Recomputes every measured result and checks this page |
| `pnpm polish` | Checks the wording, the reading level, colour contrast and the pages |
| `pnpm checkup` | Checks that this checkout can run: Node, the build, the port, the modes and a Line that starts and stops |
| `pnpm capture` | Records the pictures on this page from the laptop demo |
