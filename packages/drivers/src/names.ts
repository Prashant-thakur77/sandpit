// Validation of Sprite names and checkpoint ids, and the destroy guard.

export class DriverNameError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DriverNameError';
  }
}

export class DestroyRefusedError extends Error {
  constructor(name: string) {
    super(
      `refusing to destroy "${name}": only names starting with guest- or wreck-, or ending with -b or -ahead, may be destroyed`,
    );
    this.name = 'DestroyRefusedError';
  }
}

const SPRITE_NAME = /^[a-z0-9][a-z0-9-]*$/;
const CHECKPOINT_ID = /^[A-Za-z0-9][A-Za-z0-9-]*$/;

export const MAX_SPRITE_NAME = 63;
export const MAX_CHECKPOINT_ID = 64;

// Sprite names: lowercase letters, digits and "-". The name becomes a hostname,
// and "--" separates the service from the Sprite in service hostnames, so it is not allowed.
export function isValidSpriteName(name: unknown): name is string {
  return (
    typeof name === 'string' &&
    name.length >= 1 &&
    name.length <= MAX_SPRITE_NAME &&
    SPRITE_NAME.test(name) &&
    !name.includes('--') &&
    !name.endsWith('-')
  );
}

export function assertSpriteName(name: unknown): asserts name is string {
  if (!isValidSpriteName(name)) {
    throw new DriverNameError(
      `bad Sprite name ${JSON.stringify(name)}: use lowercase letters, digits and single "-", at most ${MAX_SPRITE_NAME} chars`,
    );
  }
}

// Checkpoint ids: letters, digits and "-", at most 64 chars.
export function isValidCheckpointId(id: unknown): id is string {
  return typeof id === 'string' && id.length >= 1 && id.length <= MAX_CHECKPOINT_ID && CHECKPOINT_ID.test(id);
}

export function assertCheckpointId(id: unknown): asserts id is string {
  if (!isValidCheckpointId(id)) {
    throw new DriverNameError(
      `bad checkpoint id ${JSON.stringify(id)}: use letters, digits and "-", at most ${MAX_CHECKPOINT_ID} chars`,
    );
  }
}

// True if the name is one of the throwaway Sprites, or the caller's env opts in to destroying anything.
export function mayDestroy(name: string, env: Record<string, string | undefined> = {}): boolean {
  if (env.SANDPIT_ALLOW_DESTROY_ANY === '1') return true;
  return name.startsWith('guest-') || name.startsWith('wreck-') || name.endsWith('-b') || name.endsWith('-ahead');
}

export function assertMayDestroy(name: string, env: Record<string, string | undefined> = {}): void {
  assertSpriteName(name);
  if (!mayDestroy(name, env)) throw new DestroyRefusedError(name);
}
