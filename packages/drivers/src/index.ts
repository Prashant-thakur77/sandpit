import { createOpsLimiter } from '@sandpit/core';
import type { OpsLimiter } from '@sandpit/core';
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

export interface DriverDeps {
  /** The shared rate limiter. Default: a new one with the standard limits. */
  limiter?: OpsLimiter;
  /** Local driver only: the command that runs the pit service for a Sprite. */
  serviceCommand?: ServiceCommand | null;
  /** Sprites driver only: use this transport instead of building one from the env. */
  transport?: Transport;
}

// Picks the driver by SANDPIT_DRIVER (default "local").
// For "sprites" the transport is, in order: deps.transport, the gateway connection SANDPIT_CONN_SPRITES,
// or a direct connection with SPRITES_TOKEN (laptop setup and bench only).
export function createDriverFromEnv(env: Record<string, string | undefined>, deps: DriverDeps = {}): SpriteDriver {
  const which = env.SANDPIT_DRIVER || 'local';
  const dataDir = env.SANDPIT_DATA || '.sandpit';
  const limiter = deps.limiter ?? createOpsLimiter();
  const guardEnv = { SANDPIT_ALLOW_DESTROY_ANY: env.SANDPIT_ALLOW_DESTROY_ANY };

  if (which === 'local') {
    return createLocalDriver({ dataDir, limiter, serviceCommand: deps.serviceCommand ?? null, env: guardEnv });
  }
  if (which === 'sprites') {
    let transport = deps.transport;
    if (!transport && env.SANDPIT_CONN_SPRITES) {
      transport = gatewayTransport({
        gatewayBase: env.SANDPIT_GATEWAY || 'http://sprite.internal/v1/gateway',
        connectionId: env.SANDPIT_CONN_SPRITES,
      });
    }
    if (!transport && env.SPRITES_TOKEN) transport = directTransport({ token: env.SPRITES_TOKEN });
    if (!transport) {
      throw new Error('SANDPIT_DRIVER=sprites needs SANDPIT_CONN_SPRITES (gateway) or SPRITES_TOKEN (direct)');
    }
    return createSpritesDriver({ transport, limiter, dataDir, env: guardEnv });
  }
  throw new Error(`unknown SANDPIT_DRIVER ${JSON.stringify(which)}: use "local" or "sprites"`);
}
