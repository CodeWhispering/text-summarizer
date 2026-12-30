/**
 * Servidor de teste que imita as APIs de IA (Anthropic, compatível com OpenAI e Ollama)
 * no formato de streaming de cada uma. Serve para testar o cliente e o app sem gastar
 * chamada real — não é usado pelo app em funcionamento normal.
 *
 * `respond(req)` decide a resposta: { text, chunkSize, delayMs, status, error,
 * retryAfter, usage, stopReason, midError }. Os pedidos recebidos ficam em `calls`.
 */
import { createServer } from 'node:http';

const split = (s, n) => (s.length ? s.match(new RegExp(`[\\s\\S]{1,${n}}`, 'g')) : []);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function startMockAi(respond) {
  const calls = [];
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : {};
    const path = req.url;
    const kind = path.endsWith('/v1/messages') ? 'anthropic' : path.endsWith('/chat/completions') ? 'openai' : path.endsWith('/api/chat') ? 'ollama' : null;
    const call = { kind, path, headers: req.headers, body };
    calls.push(call);
    if (!kind) return res.writeHead(404).end();
    const r = (await respond(call)) ?? {};
    if (r.status && r.status !== 200) {
      const headers = { 'content-type': 'application/json', ...(r.retryAfter ? { 'retry-after': String(r.retryAfter) } : {}) };
      const msg = r.error ?? 'erro simulado';
      return res.writeHead(r.status, headers).end(JSON.stringify(kind === 'ollama' ? { error: msg } : { error: { type: 'error', message: msg } }));
    }
    const text = r.text ?? '';
    const chunks = split(text, r.chunkSize ?? 7);
    const usage = r.usage ?? { input: 12, output: Math.max(1, Math.ceil(text.length / 4)) };
    const stop = r.stopReason ?? (kind === 'anthropic' ? 'end_turn' : 'stop');
    let closed = false;
    res.on('close', () => (closed = true));
    const send = async (s) => {
      if (closed) return;
      res.write(s);
      if (r.delayMs) await wait(r.delayMs);
    };
    if (kind === 'ollama') {
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      for (const [i, c] of chunks.entries()) {
        if (r.midError && i === 1) return res.end(`${JSON.stringify({ error: r.midError })}\n`);
        await send(`${JSON.stringify({ model: body.model, message: { role: 'assistant', content: c }, done: false })}\n`);
      }
      return res.end(`${JSON.stringify({ model: body.model, message: { role: 'assistant', content: '' }, done: true, done_reason: stop, prompt_eval_count: usage.input, eval_count: usage.output })}\n`);
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    if (kind === 'anthropic') {
      const ev = (type, data) => send(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      await ev('message_start', { message: { id: 'msg_teste', model: body.model, usage: { input_tokens: usage.input, output_tokens: 1 } } });
      await ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
      await ev('ping', {});
      for (const [i, c] of chunks.entries()) {
        if (r.midError && i === 1) {
          await ev('error', { error: { type: 'overloaded_error', message: r.midError } });
          return res.end();
        }
        await ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: c } });
      }
      await ev('content_block_stop', { index: 0 });
      await ev('message_delta', { delta: { stop_reason: stop }, usage: { output_tokens: usage.output } });
      await ev('message_stop', {});
      return res.end();
    }
    const data = (obj) => send(`data: ${JSON.stringify(obj)}\n\n`);
    for (const [i, c] of chunks.entries()) {
      if (r.midError && i === 1) {
        await data({ error: { message: r.midError } });
        return res.end();
      }
      await data({ id: 'cmpl', choices: [{ index: 0, delta: { content: c }, finish_reason: null }] });
    }
    await data({ id: 'cmpl', choices: [{ index: 0, delta: {}, finish_reason: stop }] });
    await data({ id: 'cmpl', choices: [], usage: { prompt_tokens: usage.input, completion_tokens: usage.output } });
    await send('data: [DONE]\n\n');
    return res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  return {
    url,
    calls,
    /** Configuração pronta para o provedor pedido apontando para este servidor. */
    config: (provider, extra = {}) => ({ provider, label: provider, model: 'modelo-teste', url: provider === 'anthropic' ? url : provider === 'openai' ? `${url}/v1` : url, key: provider === 'ollama' ? '' : 'chave-de-teste', maxTokens: 512, timeoutMs: 5000, prices: { input: null, output: null }, configured: true, problems: [], ...extra }),
    close: () => new Promise((r) => server.close(r)),
  };
}
