// The pit's settings file, ~/.config/sandpit/pit.json. The sandpit command reads the same file.
// A pit with a broken settings file does not start: wrecking the file really takes the pit down.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SettingsSchema } from '@sandpit/kit/schema';

export interface PitSettings {
  version: 1;
  gameDir: string;
  seed: number;
  alias?: string;
  port?: number;
}

export class SettingsError extends Error {
  constructor(file: string, why: string) {
    super(`the pit cannot start: ${file} ${why}`);
    this.name = 'SettingsError';
  }
}

export function settingsFile(home: string): string {
  return join(home, '.config', 'sandpit', 'pit.json');
}

export function gameDirOf(home: string): string {
  return join(home, 'game');
}

/** Reads the settings file. Throws SettingsError when it is missing, not valid JSON, or not settings. */
export function readPitSettings(home: string): PitSettings {
  const file = settingsFile(home);
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    throw new SettingsError(file, 'is missing');
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new SettingsError(file, 'is not valid JSON');
  }
  const parsed = SettingsSchema.safeParse(json);
  if (!parsed.success) throw new SettingsError(file, 'does not hold pit settings');
  const extra = json as { alias?: unknown; port?: unknown };
  const out: PitSettings = { version: 1, gameDir: parsed.data.gameDir, seed: parsed.data.seed };
  if (typeof extra.alias === 'string') out.alias = extra.alias;
  if (typeof extra.port === 'number' && Number.isInteger(extra.port)) out.port = extra.port;
  return out;
}
