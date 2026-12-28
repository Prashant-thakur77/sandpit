// The Notebook's fingerprint: sha256 of its canonical JSON, shown on restore receipts.
// Source: hackathon/specs/contracts.md section 7 and hackathon/specs/notebook.md section 3.
import { createHash } from 'node:crypto';

/** JSON with object keys sorted, no spaces, nulls kept. Undefined values are left out. */
export function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
  }
  if (typeof value === 'number' && !Number.isFinite(value)) return 'null';
  return JSON.stringify(value);
}

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

type Row = Record<string, unknown>;

function byKey(rows: readonly Row[], key: string): Row[] {
  return [...rows].sort((a, b) => {
    const x = a[key];
    const y = b[key];
    if (typeof x === 'number' && typeof y === 'number') return x - y;
    return String(x) < String(y) ? -1 : String(x) > String(y) ? 1 : 0;
  });
}

/** The canonical form of the three Notebook tables, each ordered by its primary key. */
export function notebookCanonical(tables: { words: readonly Row[]; orders: readonly Row[]; parked: readonly Row[] }): string {
  return canonicalJson({
    orders: byKey(tables.orders, 'id'),
    parked: byKey(tables.parked, 'id'),
    words: byKey(tables.words, 'word'),
  });
}

/** sha256, lower-case hex, of the Notebook. The same rows in any order give the same hash. */
export function notebookHash(tables: { words: readonly Row[]; orders: readonly Row[]; parked: readonly Row[] }): string {
  return sha256Hex(notebookCanonical(tables));
}

/** The 8 leading characters, as shown in "Before: 3fa9c1d2. After: 3fa9c1d2. Same." */
export function shortHash(hash: string): string {
  return hash.replace(/^sha256:/u, '').slice(0, 8);
}
