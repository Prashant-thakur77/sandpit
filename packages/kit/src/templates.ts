// The starter games, read from the templates folder next to the code. Each is one kind of game.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const TEMPLATE_NAMES = ['cat', 'space', 'maze', 'runner', 'catcher', 'bounce'] as const;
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
  runner: load('runner'),
  catcher: load('catcher'),
  bounce: load('bounce'),
};

export function isTemplateName(name: string): name is TemplateName {
  return (TEMPLATE_NAMES as readonly string[]).includes(name);
}

export interface GameKind {
  kind: TemplateName;
  title: string;
  // One line a child can read. Short words, short sentences.
  line: string;
}

// Every kind of game a child can start, with one line each.
export const GAME_KINDS: readonly GameKind[] = [
  { kind: 'cat', title: 'Cat game', line: 'Run and jump. Get to the flag.' },
  { kind: 'space', title: 'Space game', line: 'Float in space. Stay away from the aliens.' },
  { kind: 'maze', title: 'Maze game', line: 'Climb up and find every coin.' },
  { kind: 'runner', title: 'Runner game', line: 'You run and run. Jump over things. It gets faster.' },
  { kind: 'catcher', title: 'Catcher game', line: 'Things fall from the sky. Catch the good ones. Miss the bad ones.' },
  { kind: 'bounce', title: 'Bounce game', line: 'Keep the ball up. Hit every star.' },
];

// The same lines by kind name.
export const KIND_LINES: Readonly<Record<TemplateName, string>> = Object.fromEntries(
  GAME_KINDS.map((k) => [k.kind, k.line]),
) as Record<TemplateName, string>;

export function kitVersion(): string {
  const file = fileURLToPath(new URL('../package.json', import.meta.url));
  const pkg = JSON.parse(readFileSync(file, 'utf8')) as { version?: string };
  return pkg.version ?? '0.0.0';
}
