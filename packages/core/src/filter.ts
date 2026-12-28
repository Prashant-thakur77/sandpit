// The personal-detail filter. A list of patterns, each with the reason it is there.
// Source: hackathon/specs/notebook.md section 4.6, rules in data/filter.json.
// It will miss things and will sometimes refuse a harmless sentence. No page may say otherwise.
import { FILTER_DATA } from './data.js';

export interface FilterRule {
  id: string;
  reason: string;
  /** What the child is told when this rule refuses a sentence. */
  childText: string;
  patterns: string[];
  digitRun?: { pattern: string; minDigits: number };
  /** Sentences this rule must refuse. */
  examples: string[];
  /** Sentences that must pass the whole filter. */
  passes: string[];
}

export type FilterResult = { ok: true } | { ok: false; rule: string; reason: string; childText: string };

export const FILTER_RULES: readonly FilterRule[] = FILTER_DATA.rules;
/** Shown and spoken when a sentence is refused. */
export const FILTER_CHILD_TEXT: string = FILTER_DATA.childText;
/** Replaces the heard words on screen when a sentence is refused. */
export const FILTER_HEARD_TEXT: string = FILTER_DATA.heardText;

interface Compiled { rule: FilterRule; patterns: RegExp[]; run?: { re: RegExp; minDigits: number } }

const COMPILED: Compiled[] = FILTER_RULES.map((rule) => ({
  rule,
  patterns: rule.patterns.map((p) => new RegExp(p, 'iu')),
  ...(rule.digitRun ? { run: { re: new RegExp(rule.digitRun.pattern, 'gu'), minDigits: rule.digitRun.minDigits } } : {}),
}));

function tidy(text: string): string {
  return text.normalize('NFKC').replace(/[\u2018\u2019\u201b\u2032`]/gu, "'").replace(/\s+/gu, ' ');
}

/** Checks one piece of text. The first rule that matches refuses it. */
export function check(text: string): FilterResult {
  const t = tidy(text);
  for (const c of COMPILED) {
    let hit = c.patterns.some((re) => re.test(t));
    if (!hit && c.run) {
      for (const m of t.matchAll(c.run.re)) {
        if ((m[0].match(/\d/gu) ?? []).length >= c.run.minDigits) { hit = true; break; }
      }
    }
    if (hit) return { ok: false, rule: c.rule.id, reason: c.rule.reason, childText: c.rule.childText };
  }
  return { ok: true };
}

export function filterOk(text: string): boolean {
  return check(text).ok;
}

/** Checks every string inside a value (a patch value, a document bound for a connector). */
export function checkDeep(value: unknown): FilterResult {
  if (typeof value === 'string') return check(value);
  if (Array.isArray(value)) {
    for (const v of value) { const r = checkDeep(v); if (!r.ok) return r; }
  } else if (typeof value === 'object' && value !== null) {
    for (const v of Object.values(value)) { const r = checkDeep(v); if (!r.ok) return r; }
  }
  return { ok: true };
}
