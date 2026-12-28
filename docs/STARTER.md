# Setting Sandpit up

Two ways: a laptop demo that needs no account, and a real set-up on Sprites.

## The laptop demo, in three steps

You need Node 22 or newer and pnpm.

1. `pnpm install`
2. `pnpm build`
3. `pnpm demo`

The demo makes a local pit, says the sample sentences, wrecks the game, pulls the line back and
leaves the Line running at `http://localhost:8787`. Everything it shows is marked "laptop
stand-in". `pnpm demo --once` runs it and exits.

Other laptop commands:

| Command | Does |
|---|---|
| `pnpm dev` | Starts the Line and one local pit for development |
| `pnpm night` | Runs night shift once against the local data (`.sandpit`), with `--force` |
| `pnpm tidy` | Runs tidy-up once |
| `pnpm test` | The whole test suite, offline |

## Real Sprites

Nothing in this section has been run against a real account yet. The script's requests are
tested against a hand-written fake of the API; spellings marked "to confirm on a real Sprite" in
`packages/core/src/platform.ts` may need a change on the day.

### Before you start

- A Fly organisation with Sprites and a plan that allows the number of Sprites you want. The
  full set-up uses the Line, the pit, three guest Sprites and short-lived spares. If your plan
  allows three Sprites, use `--max-sprites 3` (turn-taking mode, below).
- An organisation token in your shell as `SPRITES_TOKEN`. The script reads it from the
  environment and nowhere else, does not print it, and does not write it to any Sprite.
- `pnpm install && pnpm build` done, so the files the script uploads exist. The build ends by
  packing the game kit into `.sandpit/kit/`. The dry run prints `<file not built>` beside any
  file that is missing.

### Read the plan, then run it

```
pnpm setup:sprites --dry-run --alias <alias> --timezone <IANA zone>
pnpm setup:sprites --alias <alias> --timezone <IANA zone>
```

The dry run needs no token. It prints every request the real run would send (method, path and
body, with file bodies shown as a byte count) and sends nothing. The real run sends the same
plan. Each change is preceded by a read, and is skipped when the read shows it is already made,
so running it again is harmless.

The alias is the one name Sandpit has for the child. Do not use the child's real name.

What the steps do:

| Step | Does |
|---|---|
| `preflight`, `connectors` | Checks the token and lists the connections it can see |
| `line-create`, `pit-create` | Creates `line` (labels `line`, `model`) and `pit-<alias>` (labels `pit`, `model`) |
| `pit-golden` | Writes the kit tarball and the pit bundle, makes the starting game, applies the egress policy, registers the `pit` service, takes the `golden` checkpoint |
| `grants` | Service grants from the label `line`: service `pit` on pit, guest and wreck Sprites, and the capability grants the Line controls them with (`sprite.checkpoint`, `sprite.restore`, `sprite.start`, `sprite.stop`, `sprite.fork`, `sprite.destroy`). Destroy is never granted on `pit` |
| `line-app` | Writes the Line bundle and its pages and its settings (with `SANDPIT_CONTROL=grants`), registers the `http` service, makes the Line's URL public |
| `guests` | Forks `golden` to `guest-1`, `guest-2`, `guest-git`, sets the role in each one's `pit.json` to `guest` and swaps their label to `guest` |
| `spend` | Sets a monthly spend limit on each Sprite (`--spend line=..,pit=..,guest=..,wreck=..`, in cents) |
| `automations` | Creates the night, night-again, tidy, guest-reset, timing-sample and weekly automations on the Line, in your timezone |
| `verify` | Reads back what was made |

`--only <step>` runs one step. `--from <step>` resumes after a failure.

### Connectors and their policies

Create these in the Fly dashboard (Organization, Connectors). Access is denied until a policy
names a label.

| Connector | Policy label | Line setting |
|---|---|---|
| Model | `model` | `SANDPIT_CONN_ANTHROPIC` |
| Hearing | `line` | `SANDPIT_CONN_DEEPGRAM` |
| Memory | `line` | `SANDPIT_CONN_PINECONE` |
| Family folder | `line` | `SANDPIT_CONN_BOX` |

There is no connector for the Sprites API. The Line controls the other Sprites with capability
grants (next section), so no platform token is stored anywhere on a Sprite.

A connector that is missing is not an error: that feature uses its stand-in and the page says
"stand-in". The pit must never be given a partner connector.

Use a Box account made for Sandpit and nothing else. The Box connector gives the Line the
reach of the whole account, and the Line has a public address. Sandpit reads and writes one
folder, but the connector does not limit it to that folder. With a separate account there is
nothing else in it to reach.

### How the Line controls the other Sprites

The Line runs the `sprite-env` tool that is on every Sprite, under the capability grants the
`grants` step creates. This is the plan; none of it has run on a real account.

Every command form is in `packages/drivers/src/grants/commands.json`, each marked
`"verified": false`:

- Reported to work by others, not checked by us: `restore`, `destroy`.
- Documented command with guessed flags: `selfCheckpoint` (`sprite-env checkpoints create`, run by
  the pit on itself).
- Guesses: `checkpoint`, `fork`, `start`, `stop`, `listCheckpoints`, `selfListCheckpoints`,
  `deleteCheckpoint`, `get`, `list`, `help`.

When the Line starts on an account it runs `probeControl`, which tries each form that changes nothing once
and changes nothing. Read the result on the grown-up page under "How Sandpit controls its
computers", or in `ops.jsonl` in the Line's data folder (the line with `"op":"probe"`). The report
also holds the start of the tool's own help text. For a form that failed, correct its `argv` in
`commands.json`, run `pnpm build`, and run `pnpm setup:sprites --only line-app` to write the Line
again. Forms that change something are not run by the self-test: each shows as working or failed on
the same page after it is next used.

Checkpoint, start, the checkpoint list and the Sprite list each have a second way when the grant
form fails (the pit checkpoints or lists itself, a call to the pit wakes it, known names are checked
one at a time). Restore, fork and destroy have no second way.

The older plan, a Custom API connector that points at the Sprites API, is reported closed by the
platform. `SANDPIT_CONTROL=gateway` with `SANDPIT_CONN_SPRITES` still selects that code, and
nothing sets it. `SANDPIT_CONTROL=direct` with `SPRITES_TOKEN` is for a laptop.

### Allowed sites

The pit, guest and wreck Sprites may reach package registries and the gateway. When a parent
approves a site on the grown-up page, the page shows the exact command for the installer:

```
pnpm setup:sprites --allow-site <host> --alias <alias>
```

It adds one allow rule before the deny-all rule on the pit and the guest forks. Until it is run,
the page says "Approved. Not applied yet."

### Turn-taking mode

`--max-sprites 3` creates the Line and the pit and nothing else. There are no standing guest
forks (the try page shows the recording), and both ways, night shift and the "ahead" machine
share one spare place, one at a time. The guest-reset and timing-sample automations are not
created.

### Taking it down

```
pnpm setup:sprites --teardown --alias <alias>
pnpm setup:sprites --teardown --all --confirm <alias> --alias <alias>
```

The shorter form removes the automations and destroys guest Sprites, wreck Sprites and the two
spares. It leaves the child's pit and the Line alone. The longer form also destroys those two,
and runs when the alias is typed again after `--confirm`. The family folder, the memory index
and the connectors are yours to remove by hand.

## Costs

This repository holds no cost figure for a real set-up, because none has been measured. To see
yours: the grown-up page has a spend section (model spend by day, from each change's own
record, labelled as an estimate until prices are confirmed), and the Fly dashboard has the
Sprites bill. The spend limits set by the script are ceilings, not predictions. Measure with
the spend page before you rely on a number.

## Limits to know

- Not yet in the script: the one-time parent set-up link, and replaying the sample line onto the
  guest forks.
- No `sprite-env` command form is confirmed on a real Sprite. Until `restore` and one of the two
  checkpoint ways are seen to work on your account, the Line on a Sprite cannot save or go back.
- A `-b` or `-ahead` fork of the child's pit carries the label `pit`, which has no destroy grant.
  The destroy grant for spares names the label `spare`, and the Line cannot set a label. Such a
  spare stays until `--teardown` removes it, or until it is given the label with a token.
- A Sprite keeps its newest 100 checkpoints. Tidy-up archives older dots to the family folder
  before they fall off; an archived dot comes back as files, not as the whole machine.
- A fork starts stopped and copies its source's labels and network policy.
- Checkpoint, restore and fork calls are rate limited by the platform; the Line waits rather
  than fail (`packages/core/src/ops.ts`).
- A checkpoint saves files and service definitions, not memory. The pit service restarts after
  a restore.
- Night shift needs consent to be in place and a free spare. With no model connected it can
  make ideas a rule covers; the rest wait for the helper.
- Audio is held for one request and never written anywhere.
- The replay on `/replay` plays the files in `site/replay/`. `pnpm record` writes them: it runs
  one scripted guest visit on the laptop stand-in with `SANDPIT_RECORD=1` and packs the game of
  each step. The bar on the page says where and when it was recorded.
- `pnpm site:build` writes `site/dist/`: the home page, the recording and "What we measured" as
  files, for a host with no Line behind it. Its tables are built from `docs/evidence/`.
  `tsx scripts/site-serve.ts` shows that folder on this computer.
