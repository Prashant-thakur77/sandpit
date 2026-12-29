# What we measured

This page is the full account of every measurement in the repository: what was asked, how it was run, what came out, what went wrong, and what is still owed.

## Read this before the numbers

- Nothing here ran on a real Sprite. Every number is from the **laptop stand-in**.
- On the stand-in a "machine" is a folder. A checkpoint is a copy of that folder. A restore copies it back.
- So the slider wins by construction on the stand-in. Its column shows which damage a whole-machine restore reaches. It does not show that a Sprite restore works, or how fast it is.
- We wrote the wrecks and we wrote the check. This is a map of where each way of going back stops. It is not an outside test.
- No child took part in any of it.

## 1. The question

Does putting the whole machine back bring a broken game back in cases where git does not?

A chat tool can also make a simple game. This test is not about that. It asks one narrow thing: when the computer that holds the game is damaged, which way of going back gets the game playing again?

## 2. The method in short

The rules were written before any run. They are in [bench/RULES.md](../bench/RULES.md). This is a short form.

- A wreck is a fixed list of shell commands. The list is in `bench/wrecks/scripted.json`.
- Each run gets a fresh copy of one clean machine. The play-test must pass before the wreck.
- The wreck runs. The play-test runs again. If it fails, the wreck "broke" the game.
- One way of going back is tried. The game has "come back" if a play-test passes within 60 seconds.
- Each wreck gets three runs for each way of going back.
- The play-test is the one judge. The bench never decides by itself if a game works.
- A wreck counts if it broke the game in every run. A way of going back gets credit for a wreck if it brought the game back in every one of its runs.
- No run is dropped. No way of going back is tried twice in one run.

The three ways of going back:

| Name | What it does |
|---|---|
| Slider | Restores the machine to the checkpoint taken before the wreck |
| Git alone | `git reset --hard` to the commit from before the wreck, then `git clean -fd` |
| Git plus a reinstall script | The git step, then: reinstall the project's packages, reinstall the global tool from the copy kept on the machine, and write the settings file again |

The reinstall script is the kind a careful adult could set up. It was fixed before the runs and not tuned after.

## 3. What ran, and where

| Result set | File | Where it ran | Day | Commit |
|---|---|---|---|---|
| Scripted wrecks | [evidence/wrecks-laptop-stand-in.jsonl](evidence/wrecks-laptop-stand-in.jsonl) | Laptop stand-in | <!-- claim:laptop-stand-in.wrecks.ran-on -->2026-12-28<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.commit -->b59f8b6<!-- /claim --> |
| Controls | [evidence/controls.jsonl](evidence/controls.jsonl) | Laptop stand-in | <!-- claim:laptop-stand-in.controls.ran-on -->2026-12-28<!-- /claim --> | <!-- claim:laptop-stand-in.controls.commit -->b59f8b6<!-- /claim --> |
| Timings | [evidence/timings-laptop-stand-in.jsonl](evidence/timings-laptop-stand-in.jsonl) | Laptop stand-in | <!-- claim:laptop-stand-in.timing.ran-on -->2026-12-28<!-- /claim --> | <!-- claim:laptop-stand-in.timing.commit -->cea4350<!-- /claim --> |
| Sentences with no model | [evidence/paths.jsonl](evidence/paths.jsonl) | Laptop stand-in | <!-- claim:laptop-stand-in.paths.ran-on -->2026-12-29<!-- /claim --> | <!-- claim:laptop-stand-in.paths.commit -->1448933<!-- /claim --> |
| Anything on a Sprite | none | Not run yet | | |

What each file holds is in [evidence/README.md](evidence/README.md).

## 4. Results: the wrecks

Laptop stand-in. We ran <!-- claim:laptop-stand-in.wrecks.listed -->23<!-- /claim --> scripted wrecks, <!-- claim:laptop-stand-in.wrecks.runs-each -->9<!-- /claim --> runs each, <!-- claim:laptop-stand-in.wrecks.runs -->207<!-- /claim --> runs in all. <!-- claim:laptop-stand-in.wrecks.counted -->18<!-- /claim --> wrecks broke the game in every run. <!-- claim:laptop-stand-in.wrecks.left-out -->5<!-- /claim --> never broke it and are in section 7.

Git plus a reinstall script brought back most of the wrecks: <!-- claim:laptop-stand-in.wrecks.all.reinstall -->14 of 18<!-- /claim -->. The claim is about the rest.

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

Counted run by run, of the runs that broke the game:

| Way of going back | Runs brought back | All runs | Runs where the game did not break | Runs that stopped with an error |
|---|---|---|---|---|
| Slider | <!-- claim:laptop-stand-in.wrecks.runs.slider -->54 of 54<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.runs.slider.total -->69<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.runs.slider.not-broken -->15<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.runs.slider.errored -->0<!-- /claim --> |
| Git alone | <!-- claim:laptop-stand-in.wrecks.runs.git -->18 of 54<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.runs.git.total -->69<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.runs.git.not-broken -->15<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.runs.git.errored -->0<!-- /claim --> |
| Git plus a reinstall script | <!-- claim:laptop-stand-in.wrecks.runs.reinstall -->42 of 54<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.runs.reinstall.total -->69<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.runs.reinstall.not-broken -->15<!-- /claim --> | <!-- claim:laptop-stand-in.wrecks.runs.reinstall.errored -->0<!-- /claim --> |

The limit of this result: the slider column is a folder copied back. It could hardly fail. Read it as "a whole-machine restore reaches this damage", and no more.

## 5. The baselines, and where git does well

Git alone did not bring back <!-- claim:laptop-stand-in.wrecks.missed.git -->12<!-- /claim --> of the counted wrecks: <!-- claim:laptop-stand-in.wrecks.missed.git.ids -->packages-gone, package-list-broken, tool-broken, tool-gone, tool-box-gone, kit-source-gone, settings-garbage, settings-gone, registry-poisoned, project-gone, game-folder-locked, everything<!-- /claim -->.

Git alone did well on damage to files it tracks, on a bad commit, and on deleted built files. For those kinds it brought back every wreck, the same as the slider. If a child's breakages were all of that kind, git would be enough.

The reinstall script added <!-- claim:laptop-stand-in.wrecks.reinstall-adds -->8<!-- /claim --> wrecks to what git alone brought back. It did not bring back <!-- claim:laptop-stand-in.wrecks.missed.reinstall -->4<!-- /claim -->: <!-- claim:laptop-stand-in.wrecks.missed.reinstall.ids -->registry-poisoned, project-gone, game-folder-locked, everything<!-- /claim -->. In plain words those are: the package installer pointed at nowhere, the whole project folder deleted, the project folder locked, and everything wrecked at once.

The git ways got one piece of help that the slider did not need. After their commands, the pit service was stopped and started again. Without that, they could have failed just because the service was down.

The slider did not bring back <!-- claim:laptop-stand-in.wrecks.missed.slider -->0<!-- /claim --> of the counted wrecks. On the stand-in that was to be expected.

## 6. Controls

These checks should come out empty. They run before every wreck run. If one fails, nothing is scored.

Laptop stand-in: <!-- claim:laptop-stand-in.controls.pass -->2 of 2<!-- /claim --> passed.

| Control | What it does | What came out | Result |
|---|---|---|---|
| `noop-wreck` | Runs the wreck that does nothing, through the whole procedure. It must never be flagged as broken | <!-- claim:laptop-stand-in.control.noop-wreck.got -->0 of 20 runs flagged broken, 0 stopped with an error<!-- /claim --> | <!-- claim:laptop-stand-in.control.noop-wreck.result -->pass<!-- /claim --> |
| `restore-to-current` | Hashes every file, restores the checkpoint just taken, hashes again. No file may differ | <!-- claim:laptop-stand-in.control.restore-to-current.got -->0 files differ of 1424<!-- /claim --> | <!-- claim:laptop-stand-in.control.restore-to-current.result -->pass<!-- /claim --> |

The rules list six more controls: a version missing from the family folder, a search for something never made, a crossed-out standing order, the Notebook after a restore, wrong passphrases, and audio on disk. None of those has run as a control yet.

## 7. The wrecks that never broke the game

<!-- claim:laptop-stand-in.wrecks.left-out -->5<!-- /claim --> wrecks are in no rate, because the game still played after them: <!-- claim:laptop-stand-in.wrecks.left-out.ids -->history-gone, history-head-broken, kit-broken, disk-junk, no-op<!-- /claim -->. Runs of those wrecks that broke the game: <!-- claim:laptop-stand-in.wrecks.left-out.broke-runs -->0<!-- /claim -->.

- `no-op` does nothing. It is there to check the harness.
- `history-gone` and `history-head-broken` damage the git history. The game does not need git to play.
- `disk-junk` fills the disk with a junk file. On the laptop the file is capped at 50 MB, so the disk never filled.
- `kit-broken` scribbles on one file of an installed package. We expected that to break the game. It did not.

These five say nothing for or against any way of going back.

## 8. Other results

### Sentences with no model

Laptop stand-in, no model set. Each sentence was said once to the change loop, on its own fresh copy of the clean game. <!-- claim:laptop-stand-in.paths.sentences -->60<!-- /claim --> sentences in all. The two sets are never added together.

| Written by | Sentences | Rule path made a dot | Of those, play-test passed | Needs the model | Rule said no | Refused | Asked the child to pick | Not a change | Error |
|---|---|---|---|---|---|---|---|---|---|
| Us | <!-- claim:laptop-stand-in.paths.own.sentences -->20<!-- /claim --> | <!-- claim:laptop-stand-in.paths.own.rule -->20 of 20<!-- /claim --> | <!-- claim:laptop-stand-in.paths.own.rule-works -->20 of 20<!-- /claim --> | <!-- claim:laptop-stand-in.paths.own.needs-helper -->0<!-- /claim --> | <!-- claim:laptop-stand-in.paths.own.rule-said-no -->0<!-- /claim --> | <!-- claim:laptop-stand-in.paths.own.refused -->0<!-- /claim --> | <!-- claim:laptop-stand-in.paths.own.review -->0<!-- /claim --> | <!-- claim:laptop-stand-in.paths.own.not-a-change -->0<!-- /claim --> | <!-- claim:laptop-stand-in.paths.own.error -->0<!-- /claim --> |
| An outside writer | <!-- claim:laptop-stand-in.paths.outside.sentences -->40<!-- /claim --> | <!-- claim:laptop-stand-in.paths.outside.rule -->7 of 40<!-- /claim --> | <!-- claim:laptop-stand-in.paths.outside.rule-works -->7 of 7<!-- /claim --> | <!-- claim:laptop-stand-in.paths.outside.needs-helper -->25<!-- /claim --> | <!-- claim:laptop-stand-in.paths.outside.rule-said-no -->2<!-- /claim --> | <!-- claim:laptop-stand-in.paths.outside.refused -->0<!-- /claim --> | <!-- claim:laptop-stand-in.paths.outside.review -->5<!-- /claim --> | <!-- claim:laptop-stand-in.paths.outside.not-a-change -->1<!-- /claim --> | <!-- claim:laptop-stand-in.paths.outside.error -->0<!-- /claim --> |

Our own sentences all went through, which is no surprise: we wrote the rules and the sentences. The outside set is the one to read. An outside writer saw a short description of the product, and not the code or the rules. Plain rules made a working change for <!-- claim:laptop-stand-in.paths.outside.rule -->7 of 40<!-- /claim --> of those sentences. <!-- claim:laptop-stand-in.paths.outside.needs-helper -->25<!-- /claim --> would go to the model, and no model call has been made yet. So today, with no model, Sandpit handles a small share of what a new person asks for.

This is the second run of this test. The earlier run is kept in `docs/evidence/paths-first-run.jsonl`: there the rules made a working change for 6 of the 40 outside sentences. After that run we added many rules for new kinds of change, without reading the outside set. The count moved by one. More rules of our own did not help much with a stranger's words.

The middle time for a rule-path sentence was <!-- claim:laptop-stand-in.paths.outside.median-rule -->0.55<!-- /claim --> seconds for the outside set and <!-- claim:laptop-stand-in.paths.own.median-rule -->0.55<!-- /claim --> for ours. Those are laptop times.

### Timings

Laptop stand-in. These are times of a folder copy. They are kept to show that the timing harness works. They say nothing about a Sprite.

| Step | Times run | Middle (s) | 95 in 100 under (s) | Slowest (s) | Failed |
|---|---|---|---|---|---|
| Checkpoint | <!-- claim:laptop-stand-in.timing.checkpoint.runs -->100<!-- /claim --> | <!-- claim:laptop-stand-in.timing.checkpoint.median -->0.05<!-- /claim --> | <!-- claim:laptop-stand-in.timing.checkpoint.p95 -->0.08<!-- /claim --> | <!-- claim:laptop-stand-in.timing.checkpoint.worst -->0.13<!-- /claim --> | <!-- claim:laptop-stand-in.timing.checkpoint.failed -->0<!-- /claim --> |
| Restore | <!-- claim:laptop-stand-in.timing.restore.runs -->100<!-- /claim --> | <!-- claim:laptop-stand-in.timing.restore.median -->0.17<!-- /claim --> | <!-- claim:laptop-stand-in.timing.restore.p95 -->0.20<!-- /claim --> | <!-- claim:laptop-stand-in.timing.restore.worst -->0.26<!-- /claim --> | <!-- claim:laptop-stand-in.timing.restore.failed -->0<!-- /claim --> |
| Restore until the game plays | <!-- claim:laptop-stand-in.timing.restore-to-playing.runs -->100<!-- /claim --> | <!-- claim:laptop-stand-in.timing.restore-to-playing.median -->0.24<!-- /claim --> | <!-- claim:laptop-stand-in.timing.restore-to-playing.p95 -->0.29<!-- /claim --> | <!-- claim:laptop-stand-in.timing.restore-to-playing.worst -->0.32<!-- /claim --> | <!-- claim:laptop-stand-in.timing.restore-to-playing.failed -->0<!-- /claim --> |
| Fork | <!-- claim:laptop-stand-in.timing.fork.runs -->1<!-- /claim --> | <!-- claim:laptop-stand-in.timing.fork.median -->0.19<!-- /claim --> | <!-- claim:laptop-stand-in.timing.fork.p95 -->0.19<!-- /claim --> | <!-- claim:laptop-stand-in.timing.fork.worst -->0.19<!-- /claim --> | <!-- claim:laptop-stand-in.timing.fork.failed -->0<!-- /claim --> |

The fork was timed once, so its row is one time and not a spread.

### Going back by a memory

Laptop stand-in. The search here is the local index that stands in for Pinecone, so this says nothing about Pinecone. A game line of 40 versions was built, and 10 of them look the same as an earlier one, so no phrase was written for those. An outside writer saw a plain description of how each of the other 30 versions looks, and never our sentences, summaries or code, and wrote one go-back phrase for each. Phrases were numbered as they came. The <!-- claim:laptop-stand-in.memory.tune-phrases -->15<!-- /claim --> even ones were kept to set the jump rule. The <!-- claim:laptop-stand-in.memory.report-phrases -->15<!-- /claim --> odd ones are reported.

| Search | Phrases | Right version ranked at the top | Right version among the three shown | Went straight there | Went straight to the wrong one | Said nothing was found | Failed |
|---|---|---|---|---|---|---|---|
| All together (fused) | <!-- claim:laptop-stand-in.memory.fused.phrases -->15<!-- /claim --> | <!-- claim:laptop-stand-in.memory.fused.rank-one -->6 of 15<!-- /claim --> | <!-- claim:laptop-stand-in.memory.fused.in-three -->10 of 15<!-- /claim --> | <!-- claim:laptop-stand-in.memory.fused.jumped -->3 of 15<!-- /claim --> | <!-- claim:laptop-stand-in.memory.fused.jumped-wrong -->2 of 15<!-- /claim --> | <!-- claim:laptop-stand-in.memory.fused.none -->0 of 15<!-- /claim --> | <!-- claim:laptop-stand-in.memory.fused.failed -->0<!-- /claim --> |
| Exact words alone (keyword) | <!-- claim:laptop-stand-in.memory.keyword.phrases -->15<!-- /claim --> | <!-- claim:laptop-stand-in.memory.keyword.rank-one -->6 of 15<!-- /claim --> | <!-- claim:laptop-stand-in.memory.keyword.in-three -->10 of 15<!-- /claim --> | <!-- claim:laptop-stand-in.memory.keyword.jumped -->7 of 15<!-- /claim --> | <!-- claim:laptop-stand-in.memory.keyword.jumped-wrong -->3 of 15<!-- /claim --> | <!-- claim:laptop-stand-in.memory.keyword.none -->0 of 15<!-- /claim --> | <!-- claim:laptop-stand-in.memory.keyword.failed -->0<!-- /claim --> |
| Meaning alone (dense) | <!-- claim:laptop-stand-in.memory.dense.phrases -->15<!-- /claim --> | <!-- claim:laptop-stand-in.memory.dense.rank-one -->7 of 15<!-- /claim --> | <!-- claim:laptop-stand-in.memory.dense.in-three -->10 of 15<!-- /claim --> | <!-- claim:laptop-stand-in.memory.dense.jumped -->7 of 15<!-- /claim --> | <!-- claim:laptop-stand-in.memory.dense.jumped-wrong -->3 of 15<!-- /claim --> | <!-- claim:laptop-stand-in.memory.dense.none -->0 of 15<!-- /claim --> | <!-- claim:laptop-stand-in.memory.dense.failed -->0<!-- /claim --> |

This is a poor result and we are keeping it. The right version was the top answer for <!-- claim:laptop-stand-in.memory.fused.rank-one -->6 of 15<!-- /claim --> phrases and was among the three shown for <!-- claim:laptop-stand-in.memory.fused.in-three -->10 of 15<!-- /claim -->. The jump rule went straight to a version <!-- claim:laptop-stand-in.memory.fused.jumped -->3 of 15<!-- /claim --> times, and <!-- claim:laptop-stand-in.memory.fused.jumped-wrong -->2 of 15<!-- /claim --> of those were the wrong version. On the even phrases the same rule never jumped at all, so they gave no reason to change it, and it was left as it was. Searching all ways together was no better than one way alone at finding the right version. It did jump less often than either single way.

What this means for the product: a jump is a restore, every dot stays on the line, and the child can slide to another one. But a wrong jump is still a wrong answer, so until this is run against Pinecone the honest reading is that a spoken memory gives a good short list and a weak single answer.

### Not run yet

Hearing, and wrecks written by anyone but us: not run yet. Memory search has not been run against Pinecone.

## 9. What went wrong along the way

- **The rules changed once, before any run.** The note is at the end of [bench/RULES.md](../bench/RULES.md). It moved where the kit copy is kept on the machine, added the restart of the pit service after the git ways, said what a pit that is down counts as, and took our own queue out of the timed part. No result existed when it was written. The restart helps git, not the slider.
- **Two of our guesses were wrong.** Each wreck has a note of what we expected before measuring. We expected `kit-broken` to break the game; it never did. We expected the reinstall script to fail on `kit-source-gone`; it brought the game back in each run. We have not looked into why. The guesses stay in `bench/wrecks/scripted.json` as written.
- **Five wrecks did not break the game.** So the rates count fewer wrecks than we wrote.
- **The reinstall script did better than a quick reading suggests.** It brought back most wrecks. A claim that "git cannot do this" would be false for most of the list. The honest claim is the narrow one in section 5.
- **Rules alone cover little of what outsiders say.** See the sentences result above.
- **No run has been set aside.** If a fault in the harness is found and fixed, the old file is kept beside the new one and a line is added to [evidence/README.md](evidence/README.md).

## 10. What this does not show

- That a Sprite checkpoint or restore works for this product, or how long one takes.
- That the damage a child or an agent does in ordinary use looks like our wrecks. Breakage from ordinary work has its own table in the rules, and it has not been measured.
- That a child can use the line. No child has used Sandpit.
- That the model path works. No model call has been made.
- That hearing, memory search or the family folder work against Deepgram, Pinecone or Box. No call has been made to any of them.

## 11. Still owed on a real Sprite

1. The set-up script run against a real account ([STARTER.md](STARTER.md)).
2. The same scripted wrecks on Sprite forks, with a real checkpoint and a real restore.
3. Checkpoint, restore and fork timings on a Sprite, 100 pairs.
4. Wrecks written by a second model that is not told how recovery works.
5. Wrecks picked by visitors on the live guest page.
6. The six controls that have not run.
7. The table of breakage from ordinary work.
8. The sentence test with a model, the memory test and the hearing test.
9. A cost figure.

Sprite results will go in their own files and their own tables. They will never be added to the stand-in rows.

## 12. How to run it again

```
pnpm install
pnpm --filter @sandpit/pit build
pnpm --filter @sandpit/bench controls
pnpm --filter @sandpit/bench wrecks
pnpm --filter @sandpit/bench timings --n 100
pnpm --filter @sandpit/bench report
pnpm claims
```

More detail is in [bench/README.md](../bench/README.md). A suite is never run again to get a better number.
