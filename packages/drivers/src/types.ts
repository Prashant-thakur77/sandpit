// The shared SpriteDriver shapes. Every driver implements SpriteDriver exactly.

export interface SpriteInfo {
  name: string;
  labels: string[];
  status: 'running' | 'stopped' | 'suspended' | 'unknown';
  createdAt: string;
  forkOf?: { sprite: string; checkpoint: string };
}

export interface CheckpointInfo {
  id: string;
  comment?: string;
  createdAt: string;
}

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
  ms: number;
  timedOut: boolean;
}

export interface OpReceipt {
  ms: number;
  where: 'laptop stand-in' | 'sprites';
  requestId?: string;
}

export interface SpriteDriver {
  readonly kind: 'local' | 'sprites';
  readonly where: 'laptop stand-in' | 'sprites';
  /**
   * True when `exec`, `writeFile` and `readFile` work on another Sprite. False under control by grants:
   * the caller asks the pit service's own routes instead, and these three throw.
   */
  readonly supportsExec: boolean;
  create(name: string, opts: { labels: string[]; template?: 'pit' | 'line' }): Promise<SpriteInfo>;
  get(name: string): Promise<SpriteInfo | null>;
  list(prefix?: string): Promise<SpriteInfo[]>;
  destroy(name: string): Promise<OpReceipt>;
  start(name: string): Promise<OpReceipt>;
  stop(name: string): Promise<OpReceipt>;
  checkpoint(name: string, id: string, comment?: string): Promise<OpReceipt & { id: string }>;
  listCheckpoints(name: string): Promise<CheckpointInfo[]>;
  /** Deletes one checkpoint. A checkpoint that is not there is an error. */
  deleteCheckpoint(name: string, id: string): Promise<OpReceipt>;
  restore(name: string, checkpointId: string): Promise<OpReceipt>;
  fork(name: string, checkpointId: string, newName: string): Promise<OpReceipt & { sprite: SpriteInfo }>;
  exec(
    name: string,
    command: string,
    opts?: { timeoutMs?: number; env?: Record<string, string>; dir?: string },
  ): Promise<ExecResult>;
  writeFile(name: string, path: string, bytes: Uint8Array): Promise<void>;
  /** Returns null if the file is missing. */
  readFile(name: string, path: string): Promise<Uint8Array | null>;
  /** Base URL the Line uses to reach the pit service. */
  serviceUrl(name: string, service: 'pit'): string;
  /** Changes on every restore or cold start. */
  bootId(name: string): Promise<string>;
}
