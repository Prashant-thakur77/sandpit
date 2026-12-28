// Shared connector shapes, copied from hackathon/specs/contracts.md section 5 (with the
// section 11 addendum: listen may return null when no hearing connector is set).

export interface CallRecord {
  provider: string;
  op: string;
  status: number;
  ms: number;
  standIn: boolean;
}
export type OnCall = (call: CallRecord) => void;

export interface HeardWord { word: string; confidence: number }
export interface Heard {
  text: string;
  words: HeardWord[];
  ms: number;
  keytermsSent: string[];
  standIn: boolean;
}
export interface Hearing {
  listen(audio: Uint8Array, mime: string, keyterms: string[]): Promise<Heard | null>;
  speak(text: string): Promise<{ audio: Uint8Array; mime: string } | null>;
}

export interface DotDoc {
  /** "<alias>-<dotId>" */
  id: string;
  dotId: number;
  sentence: string;
  summary: string;
  caption: string;
  sprite: string;
  checkpoint: string;
  game: string;
  at: string;
}
export interface MemoryHit {
  dotId: number;
  fusedRank: number;
  ranks: { dense?: number; sparse?: number; keyword?: number };
  score: number;
}
export type MemoryMode = 'fused' | 'keyword' | 'dense';
export interface MemorySearchResult { hits: MemoryHit[]; ms: number; standIn: boolean; raw?: unknown }
export interface Memory {
  upsert(namespace: string, doc: DotDoc): Promise<void>;
  search(namespace: string, phrase: string, mode: MemoryMode, topK?: number): Promise<MemorySearchResult>;
  remove(namespace: string, id: string): Promise<void>;
  count(namespace: string): Promise<number>;
}

export interface FolderVersion { fileId: string; name: string; version: number; at: string; bytes: number }
export interface FolderDrawing { fileId: string; name: string; at: string; bytes: number }
export type FolderMode = 'versions' | 'numbered' | 'stand-in';
export interface FamilyFolder {
  mode(): Promise<FolderMode>;
  fileDot(game: string, dotId: number, sentence: string, playable: Uint8Array): Promise<FolderVersion & { ms: number }>;
  listVersions(game: string): Promise<FolderVersion[]>;
  listDrawings(): Promise<FolderDrawing[]>;
  download(fileId: string, version?: number): Promise<Uint8Array>;
  putCard(name: string, bytes: Uint8Array, mime: string): Promise<FolderVersion>;
  archiveDot(game: string, dotId: number, tarGz: Uint8Array): Promise<FolderVersion>;
}

export interface ModelRequest {
  model: string;
  system: string;
  messages: unknown[];
  tools?: unknown[];
  max_tokens: number;
  /** Optional per-call timeout; the builder passes the seconds left in its budget. */
  timeoutMs?: number;
  /** Set false for calls that must not be retried (the quick path). */
  retry?: boolean;
  /** Extra top-level request fields, passed through unchanged. */
  extra?: Record<string, unknown>;
  /** Beta names, sent as the anthropic-beta header. */
  betas?: string[];
}
export interface ModelResponse {
  content: unknown[];
  stop_reason: string;
  usage: { input_tokens: number; output_tokens: number };
  ms: number;
}
export interface Model {
  message(req: ModelRequest): Promise<ModelResponse>;
  available(): boolean;
}
