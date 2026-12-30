import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { aiConfigFromEnv, createAi } from '../server/ai.js';
import { createHistory } from '../server/history.js';
import { createSummaryServer } from '../server/app.js';
import { startMockAi } from './helpers/mock-ai.js';

process.emitWarning = () => {};
const GUIA = readFileSync(new URL('../exemplos/guia-de-backup.md', import.meta.url), 'utf8');
const KEY = 'chave-de-acesso-resumos';
let mock, server, base, offServer, offBase;
let plan = () => ({ text: '- um\n- dois' });
const post = (b, body, key = KEY) => fetch(`${b}/api/resumos`, { method: 'POST', headers: { 'X-Api-Key': key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const ndjson = async (res) => (await res.text()).trim().split('\n').map((l) => JSON.parse(l));
const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${s.address().port}`)));

beforeAll(async () => {
  mock = await startMockAi((c) => plan(c));
  const ai = createAi(mock.config('anthropic', { prices: { input: 1, output: 5 } }), { retries: 0 });
  server = createSummaryServer({ ai, history: createHistory(':memory:'), apiKey: KEY, chunkTokens: 400, rateLimit: { limit: 10_000, windowMs: 60_000 } });
  base = await listen(server);
  offServer = createSummaryServer({ ai: createAi(aiConfigFromEnv({})), history: createHistory(':memory:'), apiKey: KEY });
  offBase = await listen(offServer);
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
  await new Promise((r) => offServer.close(r));
  await mock.close();
});

describe('API', () => {
  it('exige chave; sem IA configurada responde 503 com o motivo', async () => {
    expect((await post(base, { texto: GUIA }, '')).status).toBe(401);
    const off = await post(offBase, { texto: GUIA });
    expect([off.status, (await off.json()).error.code]).toEqual([503, 'not_configured']);
  });

  it('valida antes de abrir o fluxo', async () => {
    const r = await post(base, { texto: 'curto demais' });
    expect([r.status, Object.keys((await r.json()).error.details)]).toEqual([422, ['texto']]);
  });

  it('resumo em fluxo: plano, etapas, pedaços e o resumo salvo (sem o texto original inteiro)', async () => {
    const msgs = await ndjson(await post(base, { texto: GUIA, modo: 'topicos', titulo: 'Backup' }));
    const types = [...new Set(msgs.map((m) => m.type))];
    expect(types).toEqual(['plan', 'stage', 'delta', 'done']);
    expect(msgs[0]).toMatchObject({ type: 'plan', source: { words: 696 } });
    const done = msgs.at(-1).summary;
    expect(done).toMatchObject({ title: 'Backup', mode: 'topicos', result: '- um\n- dois', resultWords: 2, model: 'modelo-teste' });
    expect(done.parts).toBeGreaterThan(1);
    expect(done.cost).toBeGreaterThan(0);
    expect(done.sourcePreview.length).toBe(300);
    const list = await (await fetch(`${base}/api/resumos`, { headers: { 'X-Api-Key': KEY } })).json();
    expect(list[0].id).toBe(done.id);
    const md = await (await fetch(`${base}/api/resumos/${done.id}/resumo.md`, { headers: { 'X-Api-Key': KEY } })).text();
    expect(md).toMatch(/^# Resumo: Backup\n\n- um\n- dois/);
  });

  it('erro do provedor no meio vira evento "error"', async () => {
    plan = () => ({ status: 401 });
    expect((await ndjson(await post(base, { texto: GUIA }))).at(-1)).toMatchObject({ type: 'error', code: 'auth' });
  });
});
