/**
 * Demonstração SEM IA: um servidor local imita a API e devolve um "resumo de teste"
 * feito só com as primeiras frases de cada parágrafo (a tela avisa numa faixa).
 * As partes são pequenas de propósito, para mostrar a divisão de textos longos.
 *   npm run build && npm run demo
 */
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const emitWarning = process.emitWarning;
process.emitWarning = (w, ...a) => (String(w).includes('SQLite') ? undefined : emitWarning.call(process, w, ...a));
const { startMockAi } = await import('../tests/helpers/mock-ai.js');
const { createAi } = await import('../server/ai.js');
const { createHistory } = await import('../server/history.js');
const { createSummaryServer } = await import('../server/app.js');

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const i = process.argv.indexOf('--porta');
const port = Number(i >= 0 ? process.argv[i + 1] : 3052);

const firstSentences = (doc) =>
  doc
    .split(/\n\s*\n/)
    .map((p) => p.replace(/^[#\-\d.\s]+/, '').trim())
    .filter((p) => p.length > 40 && !p.startsWith('Parte'))
    .map((p) => (p.match(/^[^.!?]+[.!?]/) ?? [p])[0].trim());

const mock = await startMockAi(({ body }) => {
  const content = body.messages.at(-1).content;
  const doc = content.split('<documento>')[1]?.split('</documento>')[0] ?? '';
  const sys = String(body.system ?? body.messages[0]?.content ?? '');
  const notice = '_Resumo de teste: sem IA, só as primeiras frases dos parágrafos._\n\n';
  if (/extrai|condensa/.test(sys)) return { text: firstSentences(doc).map((s) => `- ${s}`).join('\n'), chunkSize: 400, delayMs: 350 };
  const items = doc.split('\n').filter((l) => l.startsWith('- ')).map((l) => l.slice(2));
  const list = items.length ? items : firstSentences(doc);
  let text;
  if (content.includes('único parágrafo')) text = notice + list.slice(0, 4).join(' ');
  else if (content.includes('resumo executivo')) text = `${notice}## Em uma frase\n${list[0]}\n\n## Pontos principais\n${list.slice(1, 6).map((s) => `- ${s}`).join('\n')}\n\n## Números e datas\n- (no modo de teste, esta seção não é calculada)\n\n## Próximos passos ou decisões\nNão indicados no texto.`;
  else text = notice + list.slice(0, 8).map((s) => `- ${s}`).join('\n');
  return { text, chunkSize: 8, delayMs: 15 };
});
const ai = createAi({ ...mock.config('anthropic'), label: 'Servidor de teste', model: 'sem-ia', timeoutMs: 60_000, demo: true });
const history = createHistory(':memory:');
const dist = resolve(root, 'dist');
const server = createSummaryServer({ ai, history, chunkTokens: 450, staticDir: existsSync(dist) ? dist : null, rateLimit: { limit: 5000, windowMs: 60_000 } });
server.listen(port, '127.0.0.1', () => {
  console.log(`Demonstração (sem IA) em http://127.0.0.1:${port}`);
  process.send?.({ ready: true, port });
});
const stop = () => server.close(() => mock.close().then(() => process.exit(0)));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
