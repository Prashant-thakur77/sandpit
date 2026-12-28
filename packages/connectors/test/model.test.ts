import { describe, expect, it } from 'vitest';
import { ConnectorError, DEFAULT_ANTHROPIC_VERSION, NoModelError, createConnectors, createNoModel } from '../src/index.js';
import { bodyJson, calls, fakeFetch, headerNames, noSleep, type Reply, type Seen } from './helpers.js';

const BASE = 'http://gw.test/v1/gateway';
const MODEL = 'model-under-test';
const ANSWER = {
  id: 'msg_1',
  type: 'message',
  role: 'assistant',
  content: [{ type: 'text', text: 'The cat is purple now.' }],
  stop_reason: 'end_turn',
  usage: { input_tokens: 42, output_tokens: 9 },
};
const REQ = { model: MODEL, system: 'You explain.', messages: [{ role: 'user', content: 'What changed?' }], max_tokens: 800 };

function setup(handler: (req: Seen, n: number) => Reply, extra: Record<string, unknown> = {}) {
  const f = fakeFetch(handler);
  const c = calls();
  const { model } = createConnectors({ mode: 'gateway', gatewayBase: BASE, connections: { anthropic: 'an1' }, fetch: f.fetch, onCall: c.onCall, sleep: noSleep, ...extra });
  return { model, seen: f.seen, calls: c.list };
}

describe('anthropic model', () => {
  it('posts to v1/messages with the version header and the exact body', async () => {
    const s = setup(() => ({ json: ANSWER }));
    await s.model.message(REQ);
    expect(s.seen).toHaveLength(1);
    expect(s.seen[0]?.url).toBe(`${BASE}/anthropic/an1/v1/messages`);
    expect(s.seen[0]?.method).toBe('POST');
    expect(s.seen[0]?.headers).toEqual({ 'content-type': 'application/json', 'anthropic-version': DEFAULT_ANTHROPIC_VERSION });
    expect(bodyJson(s.seen[0]!)).toEqual({ model: MODEL, max_tokens: 800, system: 'You explain.', messages: [{ role: 'user', content: 'What changed?' }] });
    expect(headerNames(s.seen[0]!)).not.toContain('authorization');
    expect(headerNames(s.seen[0]!)).not.toContain('x-api-key');
  });

  it('returns content, stop_reason, usage and ms', async () => {
    let t = 0;
    const s = setup(() => ({ json: ANSWER }), { now: () => (t += 5) });
    const out = await s.model.message(REQ);
    expect(out.content).toEqual(ANSWER.content);
    expect(out.stop_reason).toBe('end_turn');
    expect(out.usage).toEqual({ input_tokens: 42, output_tokens: 9 });
    expect(out.ms).toBeGreaterThan(0);
    expect(s.calls[0]).toMatchObject({ provider: 'anthropic', op: 'message', status: 200, standIn: false });
  });

  it('sends tools when given, and passes tool_use blocks back untouched', async () => {
    const tools = [{ name: 'read_file', description: 'Read a file', input_schema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } }];
    const reply = { ...ANSWER, content: [{ type: 'tool_use', id: 'tu_1', name: 'read_file', input: { path: 'game.json' } }], stop_reason: 'tool_use' };
    const s = setup(() => ({ json: reply }));
    const out = await s.model.message({ ...REQ, tools });
    expect((bodyJson(s.seen[0]!) as { tools: unknown }).tools).toEqual(tools);
    expect(out.stop_reason).toBe('tool_use');
    expect(out.content).toEqual(reply.content);
  });

  it('passes extra fields and beta names through, and takes the version from config', async () => {
    const s = setup(() => ({ json: ANSWER }), { anthropicVersion: '2023-06-01' });
    await s.model.message({ ...REQ, extra: { output_config: { effort: 'low' } }, betas: ['beta-a', 'beta-b'] });
    expect(s.seen[0]?.headers['anthropic-version']).toBe('2023-06-01');
    expect(s.seen[0]?.headers['anthropic-beta']).toBe('beta-a,beta-b');
    expect((bodyJson(s.seen[0]!) as { output_config: unknown }).output_config).toEqual({ effort: 'low' });
  });

  it('holds no model id of its own: the request model is the one sent', async () => {
    const s = setup(() => ({ json: ANSWER }));
    await s.model.message({ ...REQ, model: 'another-model' });
    expect((bodyJson(s.seen[0]!) as { model: string }).model).toBe('another-model');
  });

  it('a refusal or a cut-off answer comes back with its stop_reason, not as an error', async () => {
    const s = setup(() => ({ json: { ...ANSWER, content: [], stop_reason: 'refusal' } }));
    expect(await s.model.message(REQ)).toMatchObject({ content: [], stop_reason: 'refusal' });
  });

  it('a malformed answer gives empty content and zero usage', async () => {
    const s = setup(() => ({ json: {} }));
    expect(await s.model.message(REQ)).toMatchObject({ content: [], stop_reason: 'unknown', usage: { input_tokens: 0, output_tokens: 0 } });
  });

  it('maps a 400 to ConnectorError with the trimmed body', async () => {
    const s = setup(() => ({ status: 400, json: { type: 'error', error: { type: 'invalid_request_error', message: 'max_tokens: required' } } }));
    const err = await s.model.message(REQ).catch((e) => e);
    expect(err).toBeInstanceOf(ConnectorError);
    expect(err).toMatchObject({ provider: 'anthropic', op: 'message', status: 400 });
    expect(err.body).toContain('invalid_request_error');
  });

  it('retries 529 once by default, and not at all when retry is false', async () => {
    const s = setup((_, n) => (n === 1 ? { status: 529, json: { type: 'error', error: { type: 'overloaded_error' } } } : { json: ANSWER }));
    expect((await s.model.message(REQ)).stop_reason).toBe('end_turn');
    expect(s.seen).toHaveLength(2);
    const once = setup(() => ({ status: 529, json: {} }));
    await expect(once.model.message({ ...REQ, retry: false })).rejects.toMatchObject({ status: 529 });
    expect(once.seen).toHaveLength(1);
  });

  it('honours the per-call timeout', async () => {
    const s = setup(() => ({ hang: true }));
    await expect(s.model.message({ ...REQ, timeoutMs: 10, retry: false })).rejects.toMatchObject({ kind: 'timeout' });
  });

  it('direct mode sends x-api-key to the API host', async () => {
    const f = fakeFetch(() => ({ json: ANSWER }));
    const { model } = createConnectors({ mode: 'direct', keys: { anthropic: 'ak' }, fetch: f.fetch });
    await model.message(REQ);
    expect(f.seen[0]?.url).toBe('https://api.anthropic.com/v1/messages');
    expect(f.seen[0]?.headers['x-api-key']).toBe('ak');
    expect(model.available()).toBe(true);
  });
});

describe('no model', () => {
  it('is not available and refuses to answer', async () => {
    const model = createNoModel();
    expect(model.available()).toBe(false);
    await expect(model.message(REQ)).rejects.toBeInstanceOf(NoModelError);
  });
});
