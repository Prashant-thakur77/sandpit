// The pit's settings file, ~/.config/sandpit/pit.json. The sandpit command reads the same file.
// A pit with a broken settings file does not start: wrecking the file really takes the pit down.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pitRole } from '@sandpit/core';
import type { PitRole } from '@sandpit/core';
import { SettingsSchema } from '@sandpit/kit/schema';

export interface PitSettings {
  version: 1;
  gameDir: string;
  seed: number;
  alias?: string;
  port?: number;
  /** Whose machine this is. Decides which scripted lists the service will run; a file with no role is the child's. */
  role?: PitRole;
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
  const extra = json as { alias?: unknown; port?: unknown; role?: unknown };
  const out: PitSettings = { version: 1, gameDir: parsed.data.gameDir, seed: parsed.data.seed };
  if (typeof extra.alias === 'string') out.alias = extra.alias;
  if (typeof extra.port === 'number' && Number.isInteger(extra.port)) out.port = extra.port;
  if (extra.role !== undefined) out.role = pitRole(extra.role);
  return out;
}

/** The role the settings file gives now, or null when the file cannot be read (a wreck may have broken it). */
export function readRole(home: string): PitRole | null {
  try {
    const json: unknown = JSON.parse(readFileSync(settingsFile(home), 'utf8'));
    if (typeof json !== 'object' || json === null || Array.isArray(json)) return null;
    return pitRole((json as { role?: unknown }).role);
  } catch {
    return null;
  }
}
