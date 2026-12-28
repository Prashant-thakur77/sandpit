import { createOpsLimiter } from '@sandpit/core';
import type { OpsLimiter } from '@sandpit/core';
import { createGrantsDriver } from './grants/index.js';
import type { RunCommand } from './grants/index.js';
import { createLocalDriver } from './local/index.js';
import type { ServiceCommand } from './local/index.js';
import { createSpritesDriver, directTransport, gatewayTransport } from './sprites-api/index.js';
import type { Transport } from './sprites-api/index.js';
import type { SpriteDriver } from './types.js';

export type { CheckpointInfo, ExecResult, OpReceipt, SpriteDriver, SpriteInfo } from './types.js';
export {
  DestroyRefusedError,
  DriverNameError,
  MAX_CHECKPOINT_ID,
  MAX_SPRITE_NAME,
  assertCheckpointId,
  assertMayDestroy,
  assertSpriteName,
  isValidCheckpointId,
  isValidSpriteName,
  mayDestroy,
} from './names.js';
export { LocalDriverError, PathEscapeError, createLocalDriver } from './local/index.js';
export type { LocalDriver, LocalDriverOptions, ServiceCommand, ServiceContext } from './local/index.js';
export {
  CUSTOM_API_PROVIDER,
  SPRITES_API_VERSION,
  SPRITES_API_VERSION_HEADER,
  SpritesApiError,
  createSpritesDriver,
  directTransport,
  gatewayTransport,
  parseEvents,
  parseExecEvents,
} from './sprites-api/index.js';
export type { SpritesDriverOptions, Transport, TransportOptions } from './sprites-api/index.js';
export {
  COMMANDS,
  COMMAND_NAMES,
  ExecUnsupportedError,
  GrantsError,
  buildArgv,
  createGrantsDriver,
  looksNotFound,
  parseCheckpointId,
  parseCheckpointList,
  parseJson,
  parseSpriteInfo,
  parseSpriteNames,
  spawnRun,
  unverifiedCommands,
} from './grants/index.js';
export type { CommandForm, CommandName, CommandSet, ControlReport, ControlWay, GrantsDriver, GrantsDriverOptions, ProbedForm, RunCommand, RunResult } from './grants/index.js';

export interface DriverDeps {
  /** The shared rate limiter. Default: a new one with the standard limits. */
  limiter?: OpsLimiter;
  /** Local driver only: the command that runs the pit service for a Sprite. */
  serviceCommand?: ServiceCommand | null;
  /** Sprites driver only: use this transport instead of building one from the env. */
  transport?: Transport;
  /** Grants control only: runs `sprite-env`. Default: the real program. */
  run?: RunCommand;
  /** Grants control only: reaches the pit service. Default: the global fetch. */
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  /** Grants control only: the Sprite names the caller knows, checked one at a time when the list form fails. */
  known?: () => string[];
}

export type ControlMode = 'grants' | 'direct' | 'gateway';

/**
 * How a `sprites` driver controls other Sprites, from SANDPIT_CONTROL.
 * With nothing set: `direct` when a token is in the environment (a laptop running setup or bench),
 * otherwise `grants`, which is what a Line on a Sprite uses. `gateway` is never picked by default.
 */
export function controlMode(env: Record<string, string | undefined>): ControlMode {
  const asked = env.SANDPIT_CONTROL;
  if (asked === 'grants' || asked === 'direct' || asked === 'gateway') return asked;
  if (asked !== undefined && asked !== '') throw new Error(`unknown SANDPIT_CONTROL ${JSON.stringify(asked)}: use "grants", "direct" or "gateway"`);
  return env.SPRITES_TOKEN ? 'direct' : 'grants';
}

// Picks the driver by SANDPIT_DRIVER (default "local").
// For "sprites": a transport given in deps is used as it is. Otherwise SANDPIT_CONTROL picks
// `grants` (the preinstalled sprite-env tool under capability grants, no token; the default on a Sprite),
// `direct` (the HTTP API with SPRITES_TOKEN; laptops, setup and bench) or
// `gateway` (the HTTP API through a Custom API connection; reported closed by the platform).
export function createDriverFromEnv(env: Record<string, string | undefined>, deps: DriverDeps = {}): SpriteDriver {
  const which = env.SANDPIT_DRIVER || 'local';
  const dataDir = env.SANDPIT_DATA || '.sandpit';
  const limiter = deps.limiter ?? createOpsLimiter();
  const guardEnv = { SANDPIT_ALLOW_DESTROY_ANY: env.SANDPIT_ALLOW_DESTROY_ANY };

  if (which === 'local') {
    return createLocalDriver({ dataDir, limiter, serviceCommand: deps.serviceCommand ?? null, env: guardEnv });
  }
  if (which === 'sprites') {
    if (deps.transport) return createSpritesDriver({ transport: deps.transport, limiter, dataDir, env: guardEnv });
    const control = controlMode(env);
    if (control === 'grants') {
      return createGrantsDriver({ limiter, dataDir, env: guardEnv, ...(deps.run ? { run: deps.run } : {}), ...(deps.fetch ? { fetch: deps.fetch } : {}), ...(deps.known ? { known: deps.known } : {}) });
    }
    if (control === 'direct') {
      if (!env.SPRITES_TOKEN) throw new Error('SANDPIT_CONTROL=direct needs SPRITES_TOKEN');
      return createSpritesDriver({ transport: directTransport({ token: env.SPRITES_TOKEN }), limiter, dataDir, env: guardEnv });
    }
    if (!env.SANDPIT_CONN_SPRITES) throw new Error('SANDPIT_CONTROL=gateway needs SANDPIT_CONN_SPRITES');
    const transport = gatewayTransport({
      gatewayBase: env.SANDPIT_GATEWAY || 'http://sprite.internal/v1/gateway',
      connectionId: env.SANDPIT_CONN_SPRITES,
    });
    return createSpritesDriver({ transport, limiter, dataDir, env: guardEnv });
  }
  throw new Error(`unknown SANDPIT_DRIVER ${JSON.stringify(which)}: use "local" or "sprites"`);
}
