# Evidence

Every published number comes from a file in this folder. The files are written by the scripts in
`bench/` and never by hand. The rules for every measurement are in
[bench/RULES.md](../../bench/RULES.md). The commands are in [bench/README.md](../../bench/README.md).

Each file holds JSON lines: one object per line, one line per run. Every line says when it ran
(`ran_at`), where it ran (`where`), which driver was used (`driver`) and the commit of this
repository (`git_sha`).

## The files

| File | What one line is |
|---|---|
| `wrecks-laptop-stand-in.jsonl` | One run of one scripted wreck under one way of recovering (slider, git, git plus reinstall): whether the wreck broke the game, whether the game came back within 60 seconds, the seconds, and what the last play-test said. A run that stopped early has an `error` and stays in the file. |
| `controls.jsonl` | One check that should come out empty: what was expected, what was got, pass or fail. `noop-wreck` is the wreck that does nothing, run 20 times; it must never be flagged as broken. `restore-to-current` hashes every file, restores the checkpoint just taken and hashes again; no file may differ. The controls run again before every wreck run, so the file can hold more than one line per control. The newest line of each is the one shown. |
| `timings-laptop-stand-in.jsonl` | One timed step: `fork`, `checkpoint`, `restore` or `restore-to-playing` (from the restore request until a play-test passes), in milliseconds. A failed step has no time and an `error`. |
| `paths.jsonl` | One sentence said once to the change loop with no model set (`model: "none"`), on its own fresh copy of the clean game: who wrote it (`origin`: `own` is us, `outside` is a writer that saw only a short description of the product), what became of it (`outcome`), the path and the play-test's answer when a dot was made, and the seconds. Outcomes: `rule` (plain code made the change), `needs-helper` (no rule matched, so it would go to a model), `rule-said-no` (a rule matched and declined, for example nothing by that name is in the game), `refused` (the personal-detail filter), `review` (the sorter was unsure and showed a choice), `not-a-change` (the sorter put it in another `category`), `error`. The sentences are in `bench/sets/own-sentences.json` and `bench/sets/outside-sentences.json`. |
| `memory.jsonl` | One search of one go-back phrase on the kept memory line, in one of three ways (`fused`, `keyword`, `dense`): the place of the right version among the hits, what the jump rule decided, and whether it went straight to the right one. `split` is `tune` for phrases with an even number in order of arrival (they set the thresholds) and `report` for the odd ones (the only ones shown in the table). Not run yet. |

To see the tables these files produce, run `pnpm --filter @sandpit/bench report` from the
repository root.

## What the laptop stand-in is, and is not

Lines with `where: "laptop stand-in"` were made on a laptop. There a "machine" is a folder, a
checkpoint is a full copy of that folder, and a restore swaps the copy back in. It is not a
Sprite.

So the stand-in files answer one question: where does git stop? They show which kinds of damage
`git reset --hard` plus `git clean -fd` undo, which need a reinstall script as well, and which
only putting the whole machine back undoes. The slider column there shows that a whole-machine
restore reaches those cases. It does not show how fast or how reliable a Sprite restore is.
Copying a small folder on a laptop is quick and rarely fails; that says nothing about Sprites.
The timing file for the stand-in is kept for the same reason: it shows the harness works, and
its times are times of a folder copy.

`paths.jsonl` ran on the stand-in with no model. It shows how many sentences the plain-code rule
path handles by itself, for our own sentences and for an outside writer's, kept apart. It says
nothing about what a model would make of the rest, and its seconds are stand-in seconds.

Results from the laptop stand-in are never described as Sprite results and never added to them.
Sprite results will be in their own files (`wrecks-wreck-fork.jsonl`, `timings-wreck-fork.jsonl`)
once they are run.

## Runs set aside

If a fault in the harness is found and fixed, the suite may be run again. The earlier file is
then kept beside the new one as `<name>.void-<n>.jsonl`, with one line here saying why it is
void. Void files are not read by the report.

No run has been set aside.
