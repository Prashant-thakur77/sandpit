# bench

The scripts that produce the files in `docs/evidence/`. Every published number comes from one of
those files. The rules for every measurement are in [RULES.md](RULES.md), written before any run.

## What each file is

| File | What it is |
|---|---|
| `RULES.md` | The rules: what a wreck is, how a run goes, the three ways of recovering, what is counted, how misses are shown, when to stop. |
| `wrecks/scripted.json` | Our own list of wrecks. Each has an id, a kind, a plain name, its shell commands, whether the guest page offers it, and `expect`: what we expected before measuring. `expect` is an expectation, not a result. |
| `src/types.ts` | The shapes of the evidence lines and of the functions passed in. |
| `src/arms.ts` | The three ways of recovering: the slider (restore the checkpoint), git (`git reset --hard` plus `git clean -fd`), and git plus a reinstall script. After the git arms the pit service is restarted. Also the 60 second pass rule. |
| `src/run-wrecks.ts` | One run: fork the clean checkpoint, check the game plays, wreck it, check whether it broke, recover, check again, write one line, destroy the fork. |
| `src/controls.ts` | Two checks that should come out empty: the wreck that does nothing is never flagged as broken, and restoring to the current checkpoint changes no file. |
| `src/timings.ts` | The timing run: pairs of checkpoint and restore, with the time until the game plays again. |
| `src/tables.ts` | Pure functions from evidence lines to table rows. The proof page and the claims check use these, so each number is computed in one place. |
| `src/evidence.ts` | Appends and reads JSON lines under `docs/evidence/`. Adds the time, where it ran, the driver and the commit to every line. |
| `src/pit-hooks.ts` | The two things the bench needs from the pit. `makeGolden` makes the clean machine: it packs the kit, writes the tarball and the pit bundle into the machine at `/opt/sandpit/` (`$SANDPIT_ROOT/opt/sandpit/` on the laptop stand-in), runs `pit golden` on the machine, starts the pit service, checks the play-test passes and takes the checkpoint `golden`. `playtest` asks the machine's pit service (`POST /playtest`); a pit that is down or will not start is "not working" with the reason `pit-down`. |
| `sets/own-sentences.json` | 20 sentences written by us: the 12 of the guest sample line and 8 example sentences of the rule shapes. |
| `sets/outside-sentences.json` | 40 sentences from a writer that saw only a short description of the product. |
| `sets/memory-line-sentences.json` | The candidates the memory line is made from, in the order they are said. |
| `sets/memory-line-captions.json`, `sets/memory-line-truth.json` | Written by `memory-line`: each dot's caption and summary with no sentence, and each dot's sentence apart. |
| `src/line.ts` | Opens a Line of the bench's own in this process: local driver, local connectors, no model. |
| `src/paths.ts` | The paths run: each sentence of the two sets is said once to the Line's change loop on its own fresh fork of the clean checkpoint, and what became of it is one line. |
| `sets/memory-line-looks.json` | Written by `memory-looks`: what each dot of the memory line looks like on screen, made from that dot's `game.json` alone. This is the one file the writer of the go-back phrases sees. |
| `src/looks.ts` | `describeState`: a plain description of one version from its `game.json` (the hero's shape, colour and size, the sky and the ground, how many things of which kind, the words the game shows, how it is won). It reads no sentence, summary or caption. |
| `src/memory-line.ts` | Makes one line of 40 working dots by the rule path alone and keeps it on disk for the memory run. |
| `src/memory.ts` | The memory run: each go-back phrase is searched on the kept line three ways through the Line's own search, one line each. |
| `src/report.ts` | Prints the tables of `tables.ts` for whatever evidence files exist, each headed by where it ran. |
| `src/cli.ts` | The command line entry for the scripts below. |
| `test/` | Tests: the tables and the report on hand-made lines, the shape of the wreck list, the whole harness on the local driver with a tiny stand-in game, and the pit hooks against a real golden pit (one tracked-file wreck, one `node_modules` wreck, one global-tool wreck, a wrecked settings file and a locked folder). |

## How to run

Install once from the repository root so the workspace packages are linked:

```sh
pnpm install
```

The tests need no account. The pit hook tests need the pit bundle (they are skipped without
it) and install the kit from this machine's npm cache:

```sh
pnpm --filter @sandpit/pit build
pnpm vitest run bench
pnpm --filter @sandpit/bench typecheck
```

One more test runs the git plus reinstall arm against the real pit. It needs the package
registry, so it runs only when asked:

```sh
SANDPIT_BENCH_NET=1 pnpm vitest run bench/test/pit-hooks.test.ts
```

The scripts use the driver named by `SANDPIT_DRIVER` (`local`, the default, is the laptop
stand-in; `sprites` is real Sprites). They refuse to write while `RULES.md` differs from its
committed copy. Run them from the repository root, one after the other:

```sh
# Once: the pit bundle the machines run.
pnpm --filter @sandpit/pit build

# The two controls. One line each in docs/evidence/controls.jsonl.
pnpm --filter @sandpit/bench controls

# The scripted wrecks: every wreck, three ways of recovering, three runs each.
# The controls run first; if one fails, nothing is scored.
pnpm --filter @sandpit/bench wrecks
pnpm --filter @sandpit/bench wrecks --only packages-gone

# Checkpoint and restore pairs.
pnpm --filter @sandpit/bench timings --n 100

# Every sentence of bench/sets/ said once with no model. Refuses when paths.jsonl already holds a run.
pnpm --filter @sandpit/bench paths

# The line the memory run searches: 40 working dots, kept in .sandpit/bench/memory-line/.
pnpm --filter @sandpit/bench memory-line

# What each of those dots looks like on screen, from its game.json alone. The go-back phrases
# are written from this file by a writer that sees nothing else.
pnpm --filter @sandpit/bench memory-looks

# The go-back phrases, searched three ways on that line. A phrases file is a list of
# { "id", "text", "dot" }; even numbers in order of arrival tune, odd numbers are reported.
pnpm --filter @sandpit/bench memory --phrases bench/sets/<phrases file>.json

# The tables for whatever evidence files exist. Writes nothing.
pnpm --filter @sandpit/bench report
```

On the laptop stand-in:

- The machines are folders under `.sandpit/bench/` in this repository (ignored by git), or under
  `SANDPIT_DATA` if it is set. One machine runs at a time: the clean machine `pit-golden` is
  stopped once it is saved, and each run's fork is destroyed when the run ends.
- The first command makes `pit-golden` and reuses it afterwards. It packs the kit once into
  `.sandpit/bench/kit/` and installs it on the machine with npm; the machine's own npm cache
  starts empty, so that first install needs the package registry. To start from a fresh clean
  machine, remove `.sandpit/bench/`.
- A machine is about 50 MB and every checkpoint is a full copy. The timing run keeps its 100
  checkpoints until it ends, so it needs about 5 GB of free disk for a few minutes.
- Checkpoints, restores and forks go through the rate limiter (25 a minute). The bench waits
  for room before it starts a clock, so that wait is in no measurement, but it sets how long a
  suite takes: about an hour and a half for the scripted wrecks, about ten minutes for the
  timing run.

## What gets written

| File in `docs/evidence/` | One line is |
|---|---|
| `wrecks-<where>.jsonl` | One run of one wreck under one way of recovering: whether it broke the game, whether the game came back, the seconds, what the play-test said, and an `error` if the run stopped early. |
| `timings-<where>.jsonl` | One timed step: `checkpoint`, `restore`, `restore-to-playing` or `fork`, in milliseconds. A failed step has no time and an `error`. |
| `controls.jsonl` | One control: what was expected, what was got, pass or fail. |
| `paths.jsonl` | One sentence said with no model: who wrote it, what became of it (`rule`, `needs-helper`, `rule-said-no`, `refused`, `review`, `not-a-change`, `error`), whether the dot works, the seconds. |
| `memory.jsonl` | One search of one go-back phrase in one way: the place of the right version, what the jump rule decided, and `split` (`tune` or `report`). |

`<where>` is where it ran, with hyphens for spaces: `laptop-stand-in`, `wreck-fork`, `guest-fork`
or `child-sprite`. Every line also carries the place in its `where` field. Results from the
laptop stand-in are never described as Sprite results. What each file means is in
[docs/evidence/README.md](../docs/evidence/README.md).

## Notes

- The play-test is the only judge of whether a game works. The bench never decides that itself.
- Runs that did not break the game are recorded and left out of recovery rates.
- Runs that stopped with an error are recorded, count as not recovered and are shown.
- The wreck commands name only paths under `$HOME` and `$SANDPIT_ROOT`. The local driver checks
  this before running a command.
- Wrecks written by a model are never run on the laptop stand-in.
