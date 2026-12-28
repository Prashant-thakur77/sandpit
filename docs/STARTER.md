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
tested against a recorded fake of the API; spellings marked "to confirm on a real Sprite" in
`packages/core/src/platform.ts` may need a change on the day.

### Before you start

- A Fly organisation with Sprites and a plan that allows the number of Sprites you want. The
  full set-up uses the Line, the pit, three guest Sprites and short-lived spares. If your plan
  allows three Sprites, use `--max-sprites 3` (turn-taking mode, below).
- An organisation token in your shell as `SPRITES_TOKEN`. The script reads it from the
  environment and nowhere else, does not print it, and does not write it to any Sprite.
- `pnpm install && pnpm build` done, so the bundles the script uploads exist.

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
| `grants` | Three service grants: the Line may call service `pit` on pit, guest and wreck Sprites |
| `line-app` | Writes the Line bundle and its pages, registers the `http` service, makes the Line's URL public |
| `guests` | Forks `golden` to `guest-1`, `guest-2`, `guest-git` and swaps their label to `guest` |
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
| Custom API to the Sprites API, for checkpoint, restore and fork from the Line | `line` | `SANDPIT_CONN_SPRITES` |

A connector that is missing is not an error: that feature uses its stand-in and the page says
"stand-in". The pit must never be given a partner connector.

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

- Not yet in the script: minting the narrowed token and creating the Custom API connector to the
  Sprites API, the one-time parent set-up link, and replaying the sample line onto the guest
  forks. Until those are done by hand, the Line on a Sprite cannot checkpoint or restore.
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
- The replay on `/replay` is a recording made with `SANDPIT_RECORD=1`; it says where it was
  recorded.
