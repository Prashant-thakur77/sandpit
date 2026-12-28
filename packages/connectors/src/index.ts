// createConnectors: picks, per partner, the real connector or its local stand-in.
// All configuration is passed in; this package never reads the environment.
import { join } from 'node:path';
import {
  DEFAULT_GATEWAY,
  directFetch,
  gatewayFetch,
  replayFetch,
  type CallInit,
  type FetchEnv,
  type FetchLike,
  type Provider,
  type Transport,
} from './gateway.js';
import { createBoxFolder, type FolderKv } from './folder/box.js';
import { createLocalFolder } from './folder/local.js';
import { createDeepgramHearing } from './hearing/deepgram.js';
import { createLocalHearing } from './hearing/local.js';
import { createLocalMemory, type MemoryStore } from './memory/local.js';
import { createPineconeMemory } from './memory/pinecone.js';
import { createAnthropicModel } from './model/anthropic.js';
import { createNoModel } from './model/none.js';
import type { Recorder } from './replay.js';
import type { FamilyFolder, Hearing, Memory, Model, OnCall } from './types.js';

export type ConnectorMode = 'gateway' | 'direct' | 'local' | 'replay';
export type StandInName = 'hearing' | 'memory' | 'folder' | 'model';

export interface ConnectorsConfig {
  mode: ConnectorMode;
  /** In gateway or direct mode, also save each answer under fixturesDir. */
  record?: boolean;
  /** Gateway base (SANDPIT_GATEWAY). */
  gatewayBase?: string;
  /** Connection ids in the gateway path (SANDPIT_CONN_*). */
  connections?: Partial<Record<Provider, string>>;
  /** Direct mode only: keys the caller read from its own configuration. */
  keys?: { anthropic?: string; deepgram?: string; pinecone?: string; pineconeIndexHost?: string; box?: string };
  /** Where recorded answers live (fixtures/replay). */
  fixturesDir?: string;
  /** SANDPIT_DATA: the local folder stand-in keeps its files under <dataDir>/family-folder. */
  dataDir?: string;
  onCall?: OnCall;
  /** The Deepgram voice (SANDPIT_SPEAK_MODEL). */
  speakModel?: string;
  anthropicVersion?: string;
  /** Storage for the local memory stand-in (the Line passes its database). */
  memoryStore?: MemoryStore;
  /** Storage for Box folder ids, the mode and version ids (the Line passes its kv table). */
  folderKv?: FolderKv;
  fetch?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export interface Connectors {
  mode: ConnectorMode;
  hearing: Hearing;
  memory: Memory;
  folder: FamilyFolder;
  model: Model;
  /** Connectors that fell back to a local stand-in. */
  standIns: StandInName[];
}

function transportFor(provider: Provider, config: ConnectorsConfig): Transport | undefined {
  const recorder: Recorder | undefined =
    config.fixturesDir && (config.mode === 'replay' || config.record)
      ? { mode: config.mode === 'replay' ? 'replay' : 'record', dir: config.fixturesDir }
      : undefined;
  const env: FetchEnv = {
    base: config.gatewayBase ?? DEFAULT_GATEWAY,
    fetch: config.fetch,
    onCall: config.onCall,
    recorder,
    sleep: config.sleep,
    now: config.now,
  };
  switch (config.mode) {
    case 'local':
      return undefined;
    case 'replay':
      return recorder ? (path: string, init: CallInit) => replayFetch(provider, path, init, env) : undefined;
    case 'gateway': {
      const id = config.connections?.[provider];
      return id ? (path: string, init: CallInit) => gatewayFetch(provider, id, path, init, env) : undefined;
    }
    case 'direct': {
      const key = config.keys?.[provider];
      const host = config.keys?.pineconeIndexHost;
      if (!key || (provider === 'pinecone' && !host)) return undefined;
      return (path: string, init: CallInit) => directFetch(provider, { key, host }, path, init, env);
    }
  }
}

export function createConnectors(config: ConnectorsConfig): Connectors {
  const standIns: StandInName[] = [];
  const pick = <T>(provider: Provider, name: StandInName, real: (t: Transport) => T, standIn: () => T): T => {
    const transport = transportFor(provider, config);
    if (transport) return real(transport);
    standIns.push(name);
    return standIn();
  };
  const { now, onCall } = config;
  const hearing = pick<Hearing>(
    'deepgram',
    'hearing',
    (transport) => createDeepgramHearing({ transport, speakModel: config.speakModel, now }),
    () => createLocalHearing(),
  );
  const memory = pick<Memory>(
    'pinecone',
    'memory',
    (transport) => createPineconeMemory({ transport, now }),
    () => createLocalMemory({ store: config.memoryStore, onCall, now }),
  );
  const folder = pick<FamilyFolder>(
    'box',
    'folder',
    (transport) => createBoxFolder({ transport, kv: config.folderKv, now }),
    () => createLocalFolder({ dir: join(config.dataDir ?? '.sandpit', 'family-folder'), onCall, now }),
  );
  const model = pick<Model>(
    'anthropic',
    'model',
    (transport) => createAnthropicModel({ transport, version: config.anthropicVersion, now }),
    () => createNoModel(),
  );
  return { mode: config.mode, hearing, memory, folder, model, standIns };
}

export * from './types.js';
export * from './gateway.js';
export * from './replay.js';
export { rrf, type FusedHit } from './rrf.js';
export { createDeepgramHearing, listenPath, parseListen, LISTEN_QUERY, type DeepgramOptions } from './hearing/deepgram.js';
export { createLocalHearing } from './hearing/local.js';
export {
  createPineconeMemory,
  SHAPES as PINECONE_SHAPES,
  fusedBody,
  singleBody,
  parseHits,
  mergeLists,
  lookOf,
  type PineconeOptions,
} from './memory/pinecone.js';
export {
  createLocalMemory,
  createInMemoryStore,
  keywordRank,
  denseRank,
  embed,
  cosine,
  tokens,
  type MemoryStore,
  type LocalMemoryOptions,
} from './memory/local.js';
export {
  createBoxFolder,
  createMemoryKv,
  buildMultipart,
  detectMode,
  folderName,
  numberedName,
  SHAPES as BOX_SHAPES,
  type BoxOptions,
  type FolderKv,
} from './folder/box.js';
export { createLocalFolder, type LocalFolderOptions } from './folder/local.js';
export { createAnthropicModel, DEFAULT_ANTHROPIC_VERSION, type AnthropicOptions } from './model/anthropic.js';
export { createNoModel, NoModelError } from './model/none.js';
