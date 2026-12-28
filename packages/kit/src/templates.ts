// The three starter games, read from the templates folder next to the code.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const TEMPLATE_NAMES = ['cat', 'space', 'maze'] as const;
export type TemplateName = (typeof TEMPLATE_NAMES)[number];

export function templateFile(name: TemplateName): string {
  return fileURLToPath(new URL(`../templates/${name}.json`, import.meta.url));
}

// The text of a template file, as it is written into a new project.
export function templateText(name: TemplateName): string {
  return readFileSync(templateFile(name), 'utf8');
}

function load(name: TemplateName): unknown {
  return JSON.parse(templateText(name)) as unknown;
}

// Each template as plain settings (what game.json holds, before defaults are filled).
export const TEMPLATES: Record<TemplateName, unknown> = {
  cat: load('cat'),
  space: load('space'),
  maze: load('maze'),
};

export function isTemplateName(name: string): name is TemplateName {
  return (TEMPLATE_NAMES as readonly string[]).includes(name);
}

export function kitVersion(): string {
  const file = fileURLToPath(new URL('../package.json', import.meta.url));
  const pkg = JSON.parse(readFileSync(file, 'utf8')) as { version?: string };
  return pkg.version ?? '0.0.0';
}
