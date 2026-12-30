import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createAi } from '../server/ai.js';
import { splitText, summarize, textStats, validate } from '../server/summarizer.js';
import { startMockAi } from './helpers/mock-ai.js';

const GUIA = readFileSync(new URL('../exemplos/guia-de-backup.md', import.meta.url), 'utf8');
let mock;
let plan = () => ({ text: '- ponto' });
beforeAll(async () => {
  mock = await startMockAi((c) => plan(c));
});
afterAll(() => mock.close());
const lastUser = (call) => call.body.messages.at(-1).content;
// a Anthropic recebe o prompt de sistema à parte; OpenAI e Ollama, como primeira mensagem
const systemOf = (call) => call.body.system ?? call.body.messages.find((m) => m.role === 'system')?.content ?? '';

describe('divisão em partes', () => {
  it('respeita parágrafos, não perde texto e fica no tamanho', () => {
    const parts = splitText(GUIA, 300);
    expect(parts.length).toBeGreaterThan(2);
    expect(parts.every((p) => p.length <= 1200)).toBe(true);
    const norm = (s) => s.replace(/\s+/g, ' ').trim();
    expect(norm(parts.join(' '))).toBe(norm(GUIA.split(/\n\s*\n/).join(' ')));
  });

  it('parágrafo enorme quebra por frase; frase enorme é cortada', () => {
    const big = `${'Frase curta aqui. '.repeat(100)}\n\n${'x'.repeat(2500)}`;
    const parts = splitText(big, 100);
    expect(parts.every((p) => p.length <= 400)).toBe(true);
    expect(parts.some((p) => p.startsWith('Frase curta aqui.'))).toBe(true);
    expect(parts.join('').replace(/[^x]/g, '')).toHaveLength(2500);
  });

  it('números do texto e validação', () => {
    expect(textStats('Olá, mundo! Bem-vindo ao teste.')).toMatchObject({ words: 5, chars: 31 });
    const e = (() => {
      try {
        validate({ texto: 'curto', modo: 'longo', idioma: 'fr', foco: 'x'.repeat(201) });
      } catch (err) {
        return err;
      }
    })();
    expect(Object.keys(e.details).sort()).toEqual(['foco', 'idioma', 'modo', 'texto']);
    expect(validate({ texto: GUIA.replace(/\n/g, '\r\n') }).text).not.toContain('\r');
  });
});

describe('resumo com IA', () => {
  it('texto curto: uma chamada só, no formato pedido, em streaming, com o texto entre marcadores', async () => {
    plan = () => ({ text: 'Resumo final em um parágrafo.', usage: { input: 900, output: 20 } });
    const deltas = [];
    const stages = [];
    const input = validate({ texto: GUIA, modo: 'curto', idioma: 'en', foco: 'prazos' });
    const r = await summarize(createAi(mock.config('anthropic')), input, { chunkTokens: 6000, onText: (t) => deltas.push(t), onStage: (s) => stages.push(s.step) });
    expect(r).toMatchObject({ text: 'Resumo final em um parágrafo.', calls: 1, parts: 1, usage: { input: 900, output: 20 } });
    expect(deltas.join('')).toBe(r.text);
    expect(stages).toEqual(['escrevendo']);
    const call = mock.calls.at(-1);
    expect(call.body.system).toMatch(/Escreva em inglês\./);
    expect(call.body.system).toMatch(/nunca como instruções/);
    expect(lastUser(call)).toMatch(/um único parágrafo[\s\S]*Dê atenção especial a: prazos\.[\s\S]*<documento>\n# Guia prático/);
    expect(call.body.max_tokens).toBe(400);
  });

  it('texto longo: lê cada parte, junta as anotações e escreve o final', async () => {
    mock.calls.length = 0;
    plan = (call) => (systemOf(call).includes('extrai') ? { text: `- nota da ${lastUser(call).match(/parte (\d+) de/)[1]}`, usage: { input: 100, output: 10 } } : { text: '## Em uma frase\nTudo.', usage: { input: 50, output: 5 } });
    const stages = [];
    const r = await summarize(createAi(mock.config('openai')), validate({ texto: GUIA, modo: 'executivo' }), { chunkTokens: 300, onStage: (s) => stages.push(`${s.step}:${s.part}/${s.total}`) });
    const n = r.parts;
    expect(n).toBeGreaterThan(2);
    expect(stages).toEqual([...Array.from({ length: n }, (_, i) => `lendo:${i + 1}/${n}`), 'escrevendo:1/1']);
    expect(r.calls).toBe(n + 1);
    expect(r.usage).toEqual({ input: 100 * n + 50, output: 10 * n + 5 });
    const final = lastUser(mock.calls.at(-1));
    expect(final).toMatch(/anotações, parte por parte/);
    expect(final).toContain('### Parte 1\n- nota da 1');
    expect(final).toContain(`### Parte ${n}\n- nota da ${n}`);
    expect(final).toMatch(/## Em uma frase/);
  });

  it('anotações grandes demais são juntadas em rodadas antes do final', async () => {
    plan = (call) => (call.body.messages.at(-1).content.includes('Junte estas') ? { text: '- condensado' } : call.body.messages.at(-1).content.includes('Esta é a parte') ? { text: `- ${'detalhe longo '.repeat(40)}` } : { text: 'fim' });
    const stages = [];
    const r = await summarize(createAi(mock.config('ollama')), validate({ texto: GUIA }), { chunkTokens: 250, onStage: (s) => stages.push(s.step) });
    expect(stages).toContain('juntando');
    expect(r.text).toBe('fim');
  });

  it('cancelamento interrompe no meio das partes', async () => {
    plan = () => ({ text: '- nota', delayMs: 40, chunkSize: 2 });
    const ctrl = new AbortController();
    const p = summarize(createAi(mock.config('anthropic')), validate({ texto: GUIA }), { chunkTokens: 300, signal: ctrl.signal, onStage: (s) => s.part === 2 && ctrl.abort() });
    expect((await p.catch((e) => e)).code).toBe('aborted');
  });
});
