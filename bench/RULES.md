# Rules for every measurement in this repository

Dated 2026-12-28. Written before any run. This file holds no results.

If a rule changes, the change is committed first with the reason, and every result made under
the old rule is moved to `docs/evidence/old/` and is no longer shown as current. Bench commands
do not write anything while this file differs from its committed copy.

## 1. The question

Does restoring the whole machine bring a broken game back in cases where git does not?

A chat tool can also make a simple game. The question here is narrower: when the computer that
holds the game is damaged, which way of going back gets the game playing again.

## 2. What a wreck is

A wreck is a fixed list of shell commands run on the machine that holds the game. The commands
are written down before the wreck is scored and are never changed afterwards.

Three origins, always labelled and never added together across the scripted and outside groups:

- scripted: written by us, in `bench/wrecks/scripted.json`. We wrote the list and the check, so
  these results are a map of where each way of recovering stops, not an outside test.
- crew: written by a second model that is told what the product is and is not told how recovery
  works. It is not told that checkpoints, restores, forks, the git arms or the play-test exist,
  and it never sees this repository. Each crew wreck is saved as its command list in
  `bench/wrecks/crew/` before it is scored.
- guest: chosen by visitors on the guest page from the scripted list, run on the game as the
  visitor left it, and logged as it happened.

Wrecks are sorted into kinds by what they touch: tracked files, packages, built files, tools,
settings, disk, git history, project folder, permissions, several, and control (the wreck that
does nothing).

Each entry in `bench/wrecks/scripted.json` has an `expect` field. It is what we expected before
measuring. It is an expectation, not a result, and it is never shown as one.

## 3. One run

1. Fork the clean checkpoint `golden` into a new machine named `wreck-<n>` and start it. Every
   run gets its own fresh fork of the same one checkpoint.
2. Run the play-test. If it fails, the run is void: it is written down with an error, counted
   and shown. It is not quietly repeated.
3. Take the checkpoint `good`. Record the project's git commit.
4. Run the wreck's commands, in order. Time limit: 120 seconds for all of them together.
   A command that fails is still part of the wreck.
5. Run the play-test. `broke` is true when it fails. If the game still plays, the run ends here
   with `broke: false` and no recovery is tried.
6. Recover with one arm (section 4). The clock starts when the arm's first command is sent.
7. Run `sandpit build` once (it may fail), then the play-test every 5 seconds.
   `recovered` is true when a play-test passes within 60 seconds of the clock starting.
   A play-test that passes later than that does not count.
8. Write one line to the results file. Destroy the machine.

Each wreck gets 3 runs under each arm: 9 runs, each on its own fresh machine.

The play-test is the only judge of whether a game works. If the play-test gives no answer, that
is a failed play-test.

## 4. The arms

- slider: restore the machine to the checkpoint `good`.
- git: `cd "$HOME/game" && git reset --hard <the recorded commit> && git clean -fd`
- git plus reinstall: the git arm, then a reinstall script, in this order:
  1. `cd "$HOME/game" && (npm ci --no-audit --no-fund || npm install --no-audit --no-fund)`
  2. `npm install -g --no-audit --no-fund "$SANDPIT_ROOT/kit/"*.tgz` (the global tool, from the
     kit tarball kept on the machine)
  3. rewrite the settings file `$HOME/.config/sandpit/pit.json` with its starting contents.

  This is the script a careful adult could set up. It is fixed here, in `bench/src/arms.ts`, and
  is not tuned after results are seen.

No arm gets any other help. No arm is retried.

## 5. What is counted

- "Broke" means the play-test failed after the wreck, and nothing else.
- A wreck counts as breaking when it broke the game in every run where the game was checked.
- An arm recovers a wreck when it recovered in every one of that arm's runs.
- Wrecks that broke the game in no run, or only in some, are recorded, listed in their own table
  with their runs, and left out of every recovery rate. The number of such wrecks is shown
  beside the rates.
- Recovery rates are "recovered of broke". Runs that did not break the game are never in the
  top or the bottom of a rate.
- Scripted wrecks and outside wrecks (crew, guest) are never added together.
- Guest lines with no recovery attempt (the visitor left) are counted and left out of recovery
  rates.

## 6. How misses and errored runs are reported

Every run is a line in the results file and a row on the proof page. Nothing is dropped.

- A miss (the game did not come back in time) keeps the play-test's reason.
- A run that stopped with an error (the fork could not be made, a restore failed, the machine
  stopped answering) is written with an `error` field. It counts as not recovered for its arm,
  and the number of errored runs is shown in the same cell as the rate.
- If the slider fails to recover a wreck, that row is shown first under "What went wrong".
- If git plus reinstall recovers nearly everything the slider does, the page says so in its
  first sentence and the claim narrows to what is left: the cases only a whole-machine restore
  brought back, and the time and steps each way took.

## 7. Natural breakage

Wrecks are damage done on purpose. Ordinary work can also break the game. This is recorded as
it happens and reported in its own table beside the wreck tables, never mixed into them:

- how many builder changes were made;
- how many of them left a game that failed the play-test;
- how each broken one was recovered (a restore by standing order, a restore by pulling the line
  back, or a second builder attempt);
- for each broken one, whether `git reset --hard` plus `git clean -fd`, run on a fork of that
  broken checkpoint, would have passed the play-test.

The table is made from the Line's own record of versions and moves. A broken change is whatever
the play-test said at the time; none is added or removed afterwards.

## 8. Negative controls

These checks should come out empty. They run before every scoring run. If one fails, scoring
stops and the failed check is shown above every table.

- noop-wreck: the wreck `true`, 20 times through the full run procedure. Expected: flagged
  broken 0 times.
- restore-to-current: hash every file under the home folder and the Sandpit root with sha256,
  restore to the checkpoint just taken, hash again. Expected: 0 files differ.
- outside-the-sprite: a version removed from the family folder is reported as missing after a
  restore, not as recovered.
- never-made-search: a search for something that was never made returns "no version like that"
  and moves nothing.
- crossed-out-order: a standing order that was crossed out never fires.
- notebook-survives: after a wreck and a restore the Notebook's hash on the Line is unchanged,
  and the pit holds no Notebook.
- wrong-passphrase: wrong passphrases are refused, then locked out.
- no-audio-on-disk: after hearing runs, no audio file is found on either machine.

The first two need only a driver and are in `bench/src/controls.ts`. The others are added with
the parts they test. Each control writes one line: what was expected, what was got, pass or fail.

## 9. Timings

On one fork of `golden`, with the game being served: at least 100 pairs of (make a small change,
checkpoint, make another change, restore). Three times are taken per pair, by our own clock:

- checkpoint: from the request until it returns;
- restore: from the request until it returns;
- restore-to-playing: from the same restore request until a play-test passes, asking every
  250 milliseconds, giving up after 60 seconds.

Reported per step: how many times it ran, the median, the 95th percentile by nearest rank, the
slowest, and how many failed. A failed attempt is a line with no time and an error; it is
counted and left out of the times. No attempt is dropped. Times published by the platform are
not repeated as ours.

## 10. Memory

Go-back phrases come from people, or from a model that sees a plain description of the game's
state and never our sentences, summaries or captions. Each phrase gets a number in order of
arrival. Phrases with an even number set the thresholds. Only phrases with an odd number are
reported. The split is made before any search runs. Each reported phrase is searched three ways
(fused, keyword only, dense only) and each search writes one line: the rank of the right
version, whether the rule went straight there, and whether it went to the right one.

## 11. Hearing

A fixed list of 50 sentences with made-up names, read by one reader. Each clip is sent twice,
once with the Notebook words and once without. The audio is held in memory for the request and
discarded when the transcript returns. A sentence is heard right when its text matches the
script with case and punctuation removed; names are matched as whole words. Reported as one
reader. No general accuracy is claimed.

## 12. The stop rule

- The wrecks are fixed before scoring: every entry in `bench/wrecks/scripted.json`, and the
  crew wrecks from a number of sessions fixed before the first session starts. No session is
  discarded, except one that produced no commands, which is counted and shown.
- Guest wrecks: every line logged up to the moment the results are frozen; the freeze time is
  printed.
- No wreck is added, dropped or run again after its results are seen.
- A suite is never run again to get a better number.
- If a fault in the code is found and fixed, the suite may be run again. That run is recorded as
  a new run with its own date and commit, the reason is written in `docs/EVAL.md`, and the
  earlier file is kept under `docs/evidence/old/` with its date. Both can be read.

## 13. Where it ran

Every line records where it ran, with one of four labels: laptop stand-in, wreck fork, guest
fork, child sprite. Every line also records the date and time, the driver and the commit of this
repository.

- Results from the laptop stand-in (folders standing in for machines) are never shown as Sprite
  results and never added to them. They show where git stops; they say nothing about Sprites.
- Tables are made per place. Rows from different places are never added together.
- Wrecks written by a model are never run on the laptop stand-in.
- On the laptop stand-in the junk file of the disk wreck is capped at 50 MB.

## 14. Numbers

No number is published unless a file in `docs/evidence/` written by a `bench/` script produces
it. Until such a file exists, the place for the number reads "Not run yet."

## Amendment 2026-12-28, before the first run

No measurement had been made when this note was added. It changes method only, and holds no
results.

1. Where the kit tarball is kept (section 4, step 2 of the reinstall script). The step is now
   `npm install -g --no-audit --no-fund "$SANDPIT_ROOT/opt/sandpit/kit.tgz"`. Why: that is the
   one place a pit keeps the tarball (`/opt/sandpit/kit.tgz` on a Sprite, where `$SANDPIT_ROOT`
   is `/`). On the laptop stand-in the tarball sits at the same path inside the machine's
   folder, so it is part of the machine and of every checkpoint, and the script reinstalls from
   the machine's own copy. The scripted wreck `kit-source-gone` was changed to match before it
   was ever run: it now deletes `$SANDPIT_ROOT/opt/sandpit/kit.tgz` instead of
   `$SANDPIT_ROOT/kit`.
2. The pit service is restarted after the git arms (section 3, step 7). The play-test is asked
   of the machine's own pit service. A restore brings that service back by itself. The git arms
   do not, so after the arm's commands and the one `sandpit build`, the git arm and the git plus
   reinstall arm stop the pit service and start it again, inside the 60 seconds. Why: without
   this a git arm could fail only because the service was down or still held what it read
   before the wreck. This helps the git arms, not the slider.
3. A pit that is down (sections 3 and 5). If the pit service is not running the play-test
   starts it once. If it is down or will not start, the play-test's answer is "not working"
   with the reason `pit-down`. This is a failed play-test like any other.
4. Our own queue is not timed (sections 3 and 9). Checkpoints, restores and forks go through a
   rate limiter that makes callers wait. The bench waits until the limiter has room before it
   starts the recovery clock, and before each timed checkpoint and restore, so the time spent
   in our own queue is in no measurement.
