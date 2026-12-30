import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AiError, aiConfigFromEnv, cost, createAi, publicConfig } from '../server/ai.js';
import { startMockAi } from './helpers/mock-ai.js';

let mock;
let plan = () => ({ text: 'Olá! Posso ajudar com isso.' });
beforeAll(async () => {
  mock = await startMockAi((call) => plan(call));
});
afterAll(() => mock.close());

describe('configuração', () => {
  it('aponta o que falta e nunca expõe a chave', () => {
    expect(aiConfigFromEnv({}).problems).toEqual(['IA_PROVEDOR não definido.']);
    expect(aiConfigFromEnv({ IA_PROVEDOR: 'openai' }).problems).toEqual(['IA_CHAVE não definida.', 'IA_MODELO não definido.']);
    const c = aiConfigFromEnv({ IA_PROVEDOR: 'anthropic', ANTHROPIC_API_KEY: 'sk-secreta', IA_PRECO_ENTRADA: '1', IA_PRECO_SAIDA: '5' });
    expect(c).toMatchObject({ configured: true, model: 'claude-haiku-5-5', url: 'https://api.anthropic.com' });
    expect(JSON.stringify(publicConfig(c))).not.toContain('sk-secreta');
    expect(aiConfigFromEnv({ IA_PROVEDOR: 'ollama', IA_MODELO: 'llama3.2' }).configured).toBe(true);
    expect(cost({ input: 1_000_000, output: 200_000 }, c.prices)).toBe(2);
    expect(cost({ input: 1, output: 1 }, { input: null, output: 5 })).toBeNull();
  });

  it('sem configuração, recusa antes de chamar a rede', async () => {
    const err = await createAi(aiConfigFromEnv({})).complete({ messages: [] }).catch((e) => e);
    expect([err.code, err.status]).toEqual(['not_configured', 503]);
  });
});

describe.each(['anthropic', 'openai', 'ollama'])('provedor %s', (provider) => {
  it('streaming: pedaços em ordem, texto completo e uso de tokens', async () => {
    plan = () => ({ text: 'Resposta em vários pedaços, com acentuação: ção, é, ü.', usage: { input: 30, output: 14 } });
    const parts = [];
    const r = await createAi(mock.config(provider)).complete({ system: 'Seja breve.', messages: [{ role: 'user', content: 'Oi' }], onText: (t) => parts.push(t) });
    expect(parts.length).toBeGreaterThan(3);
    expect(parts.join('')).toBe(r.text);
    expect(r).toMatchObject({ text: 'Resposta em vários pedaços, com acentuação: ção, é, ü.', usage: { input: 30, output: 14 }, truncated: false });
    const call = mock.calls.at(-1);
    if (provider === 'anthropic') {
      expect(call.headers).toMatchObject({ 'x-api-key': 'chave-de-teste', 'anthropic-version': '2023-06-01' });
      expect(call.body).toMatchObject({ system: 'Seja breve.', stream: true, messages: [{ role: 'user', content: 'Oi' }] });
    } else {
      expect(call.body.messages[0]).toEqual({ role: 'system', content: 'Seja breve.' });
      if (provider === 'openai') expect(call.headers.authorization).toBe('Bearer chave-de-teste');
    }
  });

  it('avisa quando a resposta foi cortada pelo limite de tokens', async () => {
    plan = () => ({ text: 'Começo de uma resposta', stopReason: provider === 'anthropic' ? 'max_tokens' : 'length' });
    expect((await createAi(mock.config(provider)).complete({ messages: [{ role: 'user', content: 'x' }] })).truncated).toBe(true);
  });

  it('erros: chave recusada, modelo inexistente e erro no meio do fluxo', async () => {
    const ai = createAi(mock.config(provider), { retries: 0 });
    const code = async () => (await ai.complete({ messages: [{ role: 'user', content: 'x' }] }).catch((e) => e)).code;
    plan = () => ({ status: 401, error: 'invalid x-api-key' });
    expect(await code()).toBe('auth');
    plan = () => ({ status: 404, error: 'model not found' });
    expect(await code()).toBe('model');
    plan = () => ({ text: 'abcdefghijklmnopqrstuvwxyz', chunkSize: 5, midError: 'Overloaded' });
    expect(['overloaded', 'provider_error']).toContain(await code());
  });
});

describe('repetição, tempo limite e cancelamento', () => {
  it('repete após 429 (respeitando retry-after) e 529, e desiste depois de 2', async () => {
    let n = 0;
    plan = () => (++n < 3 ? { status: n === 1 ? 429 : 529, retryAfter: n === 1 ? 0.05 : undefined } : { text: 'deu certo' });
    const r = await createAi(mock.config('anthropic'), { retryBaseMs: 10 }).complete({ messages: [{ role: 'user', content: 'x' }] });
    expect([r.text, n]).toEqual(['deu certo', 3]);
    n = 0;
    plan = () => (++n, { status: 503 });
    const err = await createAi(mock.config('openai'), { retryBaseMs: 10 }).complete({ messages: [{ role: 'user', content: 'x' }] }).catch((e) => e);
    expect([err.code, n]).toEqual(['overloaded', 3]);
  });

  it('não repete erro de pedido (400) nem de chave', async () => {
    let n = 0;
    plan = () => (++n, { status: 400, error: 'messages: campo obrigatório' });
    const err = await createAi(mock.config('anthropic'), { retryBaseMs: 10 }).complete({ messages: [] }).catch((e) => e);
    expect([err.code, n, err.message]).toEqual(['bad_request', 1, 'O provedor recusou o pedido: messages: campo obrigatório']);
  });

  it('tempo limite e cancelamento pelo chamador', async () => {
    plan = () => ({ text: 'lento '.repeat(20), chunkSize: 3, delayMs: 60 });
    const slow = await createAi(mock.config('ollama', { timeoutMs: 200 }), { retries: 0 }).complete({ messages: [{ role: 'user', content: 'x' }] }).catch((e) => e);
    expect(slow.code).toBe('timeout');
    const ctrl = new AbortController();
    const got = [];
    const p = createAi(mock.config('openai')).complete({ messages: [{ role: 'user', content: 'x' }], signal: ctrl.signal, onText: (t) => (got.push(t), got.length === 2 && ctrl.abort()) });
    const err = await p.catch((e) => e);
    expect(err).toBeInstanceOf(AiError);
    expect(err.code).toBe('aborted');
  });

  it('provedor fora do ar vira erro de rede', async () => {
    const cfg = { ...mock.config('ollama'), url: 'http://127.0.0.1:9' };
    expect((await createAi(cfg, { retries: 0 }).complete({ messages: [] }).catch((e) => e)).code).toBe('network');
  });
});
