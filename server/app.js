/**
 * API do resumidor. A chave da IA fica só no servidor. Com API_KEY, toda rota exige o
 * cabeçalho X-Api-Key (chave de acesso a este app).
 *
 * POST /api/resumos responde em NDJSON: plan → stage… → delta… → done (ou error).
 * Se o navegador desistir, as chamadas à IA são canceladas.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { HttpError, SECURITY_HEADERS, createHttpServer, createRouter, readJson, sendJson, sendText } from './http.js';
import { AiError, cost, publicConfig } from './ai.js';
import { LANGUAGES, LIMITS, MODES, summarize, textStats, validate } from './summarizer.js';

const digest = (s) => createHash('sha256').update(String(s)).digest();
const titleOf = (t, text) => t || text.split('\n').find((l) => l.trim())?.replace(/^#+\s*/, '').trim().slice(0, 80) || 'Sem título';

export function createSummaryServer({ ai, history, apiKey = '', chunkTokens = 6000, staticDir = null, corsOrigins = [], rateLimit = { limit: 300, windowMs: 60_000 } }) {
  const expected = apiKey ? digest(apiKey) : null;
  const guard = (handler) => async (ctx) => {
    if (expected) {
      const given = ctx.req.headers['x-api-key'];
      if (!given) throw new HttpError(401, 'missing_key', 'Informe a chave de acesso (cabeçalho X-Api-Key).');
      if (!timingSafeEqual(digest(given), expected)) throw new HttpError(401, 'invalid_key', 'Chave de acesso inválida.');
    }
    return handler(ctx);
  };
  const json = (status, fn) => guard(async (ctx) => sendJson(ctx.res, status, await fn(ctx)));

  async function create({ req, res }) {
    const input = validate(await readJson(req, { limit: 2 * 1024 * 1024 }));
    if (!ai.config.configured) throw new HttpError(503, 'not_configured', 'A IA não está configurada. Defina IA_PROVEDOR, IA_MODELO e a chave no arquivo .env (veja o README).');
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', ...res.extraHeaders });
    const send = (o) => !res.writableEnded && res.write(`${JSON.stringify(o)}\n`);
    const ctrl = new AbortController();
    res.on('close', () => !res.writableFinished && ctrl.abort());
    const source = textStats(input.text);
    try {
      const r = await summarize(ai, input, {
        chunkTokens,
        signal: ctrl.signal,
        onPlan: (p) => send({ type: 'plan', ...p, source }),
        onStage: (s) => send({ type: 'stage', ...s }),
        onText: (text) => send({ type: 'delta', text }),
      });
      const saved = history.add({
        title: titleOf(input.title, input.text),
        mode: input.mode,
        language: input.language,
        focus: input.focus,
        sourcePreview: input.text.slice(0, 300),
        source,
        parts: r.parts,
        calls: r.calls,
        result: r.text,
        resultWords: textStats(r.text).words,
        truncated: r.truncated,
        model: ai.config.model,
        usage: r.usage,
        cost: cost(r.usage, ai.config.prices),
      });
      send({ type: 'done', summary: saved });
    } catch (err) {
      if (err.code !== 'aborted') send({ type: 'error', code: err.code ?? 'error', message: err.message });
    }
    res.end();
  }

  const router = createRouter()
    .get('/api/config', json(200, () => ({ ai: publicConfig(ai.config), modes: Object.fromEntries(Object.entries(MODES).map(([k, v]) => [k, v.label])), languages: LANGUAGES, limits: { ...LIMITS, chunkTokens }, keyRequired: Boolean(expected) })))
    .get('/api/resumos', json(200, () => history.list()))
    .post('/api/resumos', guard(async (ctx) => {
      try {
        return await create(ctx);
      } catch (err) {
        throw err instanceof AiError ? new HttpError(err.status, err.code, err.message) : err;
      }
    }))
    .get('/api/resumos/:id', json(200, ({ params }) => history.get(params.id)))
    .delete('/api/resumos/:id', json(200, ({ params }) => history.remove(params.id)))
    .get(
      '/api/resumos/:id/resumo.md',
      guard(({ res, params }) => {
        const s = history.get(params.id);
        const md = `# Resumo: ${s.title}\n\n${s.result}\n\n---\n_${MODES[s.mode].label} · ${s.source.words} palavras resumidas em ${s.resultWords} · ${new Date(s.createdAt).toLocaleString('pt-BR')}${s.model ? ` · ${s.model}` : ''}_\n`;
        return sendText(res, 200, md, 'text/markdown; charset=utf-8', { 'Content-Disposition': `attachment; filename="resumo-${s.id}.md"` });
      }),
    );
  return createHttpServer({ router, staticDir, corsOrigins, rateLimit });
}
