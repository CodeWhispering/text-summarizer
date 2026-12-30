// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { spawnTestServer } from './helpers/spawn-server.js';

// o exemplo vem como "?raw" no Vite; aqui, lido do disco
vi.mock('../exemplos/guia-de-backup.md?raw', () => ({ default: readFileSync(path.resolve(__dirname, '../exemplos/guia-de-backup.md'), 'utf8') }));

const nodeFetch = globalThis.fetch;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const text = (el) => (typeof el === 'string' ? $(el) : el)?.textContent.replace(/\s+/g, ' ').trim();
const until = async (fn, ms = 6000) => {
  const end = Date.now() + ms;
  for (;;) {
    try {
      const v = fn();
      if (v) return v;
    } catch {}
    if (Date.now() > end) throw new Error('tempo esgotado');
    await new Promise((r) => setTimeout(r, 20));
  }
};
const submit = () => $('#form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
let server;

beforeAll(async () => {
  server = await spawnTestServer(path.resolve(__dirname, 'helpers/test-server.mjs'));
  globalThis.fetch = (u, o) => nodeFetch(server.base + u, o);
  globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  document.documentElement.innerHTML = readFileSync(path.resolve(__dirname, '../index.html'), 'utf8').replace(/<script[\s\S]*?<\/script>/, '');
  await import('../src/main.js');
  await until(() => document.body.dataset.state === 'pronto');
});
afterAll(async () => {
  await new Promise((r) => setTimeout(r, 200));
  globalThis.fetch = nodeFetch;
  await server?.stop();
});

describe('interface', () => {
  it('texto curto demais: erro no campo', async () => {
    $('#texto').value = 'pouco texto';
    submit();
    await until(() => $('#texto').getAttribute('aria-invalid') === 'true');
    expect(text('.field__err')).toMatch(/curto demais/);
  });

  it('exemplo longo: números do texto, etapas por parte e resumo formatado sem executar HTML', async () => {
    $('#example').click();
    expect(text('#stats')).toMatch(/^696 palavras · 4\.216 caracteres · ≈1\.054 tokens · ≈3 partes/);
    submit();
    await until(() => !$('#numbers').hidden);
    expect($$('#steps li').map(text)).toEqual(['Lendo a parte 1 de 3', 'Lendo a parte 2 de 3', 'Lendo a parte 3 de 3', 'Escrevendo o resumo']);
    expect($$('#steps li.is-done')).toHaveLength(4);
    expect(text($('#result li'))).toBe('primeiro ponto');
    // o <img> da resposta vira texto, não elemento
    expect(text($$('#result li')[1])).toBe('segundo ponto <img src=x onerror=alert(1)>');
    expect($('#result img')).toBeNull();
    expect(text('#numbers')).toMatch(/Original ?696 palavras/);
    expect(text('#numbers')).toMatch(/Chamadas ?4 \(3 partes\)/);
    expect(text('#numbers')).toMatch(/Custo ?US\$ 0\.00/);
    expect($('#out-acts').hidden).toBe(false);
  });

  it('histórico guarda o resumo e reabre', async () => {
    $('#open-history').click();
    await until(() => $$('.hist__open').length === 1);
    expect(text('.hist__open')).toMatch(/^Guia prático de backup/);
    $('#result').textContent = '';
    $('.hist__open').click();
    expect($$('#result li')).toHaveLength(2);
    expect($('#history').hidden).toBe(true);
  });

  it('erro do provedor aparece no lugar do resumo', async () => {
    $('#texto').value = `FALHA ${'texto de teste '.repeat(30)}`;
    submit();
    await until(() => text('#result .error'));
    expect(text('#result .error')).toMatch(/Limite de uso/);
    expect($('#go').hidden).toBe(false);
  });
});
