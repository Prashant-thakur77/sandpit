# bench

The scripts that produce the files in `docs/evidence/`. Every published number comes from one of
those files. The rules for every measurement are in [RULES.md](RULES.md), written before any run.

## What each file is

| File | What it is |
|---|---|
| `RULES.md` | The rules: what a wreck is, how a run goes, the three ways of recovering, what is counted, how misses are shown, when to stop. |
| `wrecks/scripted.json` | Our own list of wrecks. Each has an id, a kind, a plain name, its shell commands, whether the guest page offers it, and `expect`: what we expected before measuring. `expect` is an expectation, not a result. |
| `src/types.ts` | The shapes of the evidence lines and of the functions passed in. |
| `src/arms.ts` | The three ways of recovering: the slider (restore the checkpoint), git (`git reset --hard` plus `git clean -fd`), and git plus a reinstall script. Also the 60 second pass rule. |
| `src/run-wrecks.ts` | One run: fork the clean checkpoint, check the game plays, wreck it, check whether it broke, recover, check again, write one line, destroy the fork. |
| `src/controls.ts` | Two checks that should come out empty: the wreck that does nothing is never flagged as broken, and restoring to the current checkpoint changes no file. |
| `src/timings.ts` | The timing run: pairs of checkpoint and restore, with the time until the game plays again. |
| `src/tables.ts` | Pure functions from evidence lines to table rows. The proof page and the claims check use these, so each number is computed in one place. |
| `src/evidence.ts` | Appends and reads JSON lines under `docs/evidence/`. Adds the time, where it ran, the driver and the commit to every line. |
| `src/pit-hooks.ts` | The two things the bench needs from the pit: a clean machine to fork from and the play-test. Until the pit's own functions are passed in, these throw "pit hooks not wired". |
| `src/cli.ts` | The command line entry for the three scripts below. |
| `test/` | Offline tests: the tables on hand-made lines, the shape of the wreck list, and the whole harness on the local driver with a tiny stand-in game. |

## How to run

Install once from the repository root so the workspace packages are linked:

```sh
pnpm install
```

The tests need no account and no network:

```sh
pnpm vitest run bench
pnpm --filter @sandpit/bench typecheck
```

The scripts use the driver named by `SANDPIT_DRIVER` (`local`, the default, is the laptop
stand-in; `sprites` is real Sprites). They refuse to write while `RULES.md` differs from its
committed copy.

```sh
# The two controls. One line each in docs/evidence/controls.jsonl.
pnpm --filter @sandpit/bench controls

# The scripted wrecks: every wreck, three ways of recovering, three runs each.
# The controls run first; if one fails, nothing is scored.
pnpm --filter @sandpit/bench wrecks
pnpm --filter @sandpit/bench wrecks --only packages-gone

# Checkpoint and restore pairs.
pnpm --filter @sandpit/bench timings --n 100
```

## What gets written

| File in `docs/evidence/` | One line is |
|---|---|
| `wrecks-<where>.jsonl` | One run of one wreck under one way of recovering: whether it broke the game, whether the game came back, the seconds, what the play-test said, and an `error` if the run stopped early. |
| `timings-<where>.jsonl` | One timed step: `checkpoint`, `restore`, `restore-to-playing` or `fork`, in milliseconds. A failed step has no time and an `error`. |
| `controls.jsonl` | One control: what was expected, what was got, pass or fail. |

`<where>` is where it ran: `laptop stand-in`, `wreck fork`, `guest fork` or `child sprite`.
Results from the laptop stand-in are never described as Sprite results.

## Notes

- The play-test is the only judge of whether a game works. The bench never decides that itself.
- Runs that did not break the game are recorded and left out of recovery rates.
- Runs that stopped with an error are recorded, count as not recovered and are shown.
- The wreck commands name only paths under `$HOME` and `$SANDPIT_ROOT`. The local driver checks
  this before running a command.
- Wrecks written by a model are never run on the laptop stand-in.
