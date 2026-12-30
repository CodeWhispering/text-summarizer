/**
 * Cliente de IA com três provedores, sem SDK (só fetch):
 *
 * - anthropic: API Messages da Anthropic (POST /v1/messages, eventos SSE);
 * - openai:    qualquer API compatível com Chat Completions da OpenAI (SSE "data:");
 * - ollama:    modelos locais pelo Ollama (POST /api/chat, uma linha JSON por pedaço).
 *
 * Tudo em streaming: `onText` recebe cada pedaço assim que chega. A chave fica só no
 * servidor (nunca vai para o navegador nem para o log). Erros viram `AiError` com um
 * código que a interface sabe explicar; falhas passageiras (429, 5xx, sobrecarga) são
 * repetidas até 2 vezes, mas só se nenhum texto tiver saído ainda.
 */

export const PROVIDERS = {
  anthropic: { label: 'Anthropic', url: 'https://api.anthropic.com', needsKey: true, defaultModel: 'claude-haiku-5-5' },
  openai: { label: 'Compatível com OpenAI', url: 'https://api.openai.com/v1', needsKey: true, defaultModel: null },
  ollama: { label: 'Ollama (local)', url: 'http://127.0.0.1:11434', needsKey: false, defaultModel: null },
};

export class AiError extends Error {
  constructor(code, message, { status = 502, retryAfter = null, cause } = {}) {
    super(message, { cause });
    this.code = code;
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

const MESSAGES = {
  not_configured: 'A IA não está configurada. Defina IA_PROVEDOR, IA_MODELO e a chave no arquivo .env (veja o README).',
  auth: 'O provedor recusou a chave de API. Confira IA_CHAVE no .env.',
  rate_limit: 'Limite de uso do provedor atingido. Espere um pouco e tente de novo.',
  overloaded: 'O provedor está sobrecarregado ou fora do ar agora. Tente de novo em instantes.',
  bad_request: 'O provedor recusou o pedido',
  model: 'Modelo não encontrado no provedor. Confira IA_MODELO.',
  timeout: 'O provedor demorou demais para responder.',
  network: 'Não foi possível falar com o provedor (rede, endereço ou provedor fora do ar).',
  provider_error: 'O provedor devolveu um erro',
  too_long: 'Texto grande demais para enviar.',
};

/** Lê a configuração das variáveis de ambiente. Sem provedor válido, `configured` é false. */
export function aiConfigFromEnv(env = process.env) {
  const provider = String(env.IA_PROVEDOR ?? '').trim().toLowerCase();
  const def = PROVIDERS[provider];
  const key = String(env.IA_CHAVE ?? (provider === 'anthropic' ? env.ANTHROPIC_API_KEY : provider === 'openai' ? env.OPENAI_API_KEY : '') ?? '').trim();
  const model = String(env.IA_MODELO ?? '').trim() || def?.defaultModel || '';
  const price = (v) => (v === undefined || v === '' ? null : Number(String(v).replace(',', '.')));
  const problems = [];
  if (!def) problems.push(provider ? `IA_PROVEDOR "${provider}" não existe (use anthropic, openai ou ollama).` : 'IA_PROVEDOR não definido.');
  else {
    if (def.needsKey && !key) problems.push('IA_CHAVE não definida.');
    if (!model) problems.push('IA_MODELO não definido.');
  }
  const url = String(env.IA_URL ?? '').trim().replace(/\/+$/, '') || def?.url || '';
  if (url && !/^https?:\/\//.test(url)) problems.push('IA_URL precisa começar com http:// ou https://.');
  return {
    provider: def ? provider : null,
    label: def?.label ?? null,
    model,
    url,
    key,
    maxTokens: Number(env.IA_MAX_TOKENS || 1024),
    timeoutMs: Number(env.IA_TIMEOUT_MS || 60_000),
    prices: { input: price(env.IA_PRECO_ENTRADA), output: price(env.IA_PRECO_SAIDA) },
    configured: problems.length === 0,
    problems,
  };
}

/** Configuração sem segredo, para mostrar na tela. */
export const publicConfig = (c) => ({ provider: c.provider, label: c.label, model: c.model, configured: c.configured, problems: c.problems, prices: c.prices, maxTokens: c.maxTokens, demo: Boolean(c.demo) });

/** Custo estimado em dólares, se os preços por milhão de tokens estiverem configurados. */
export function cost(usage, prices) {
  if (prices?.input == null || prices?.output == null || !usage) return null;
  return (usage.input * prices.input + usage.output * prices.output) / 1e6;
}

// ------------------------------------------------------------------ leitura do fluxo
async function* lines(body) {
  const dec = new TextDecoder();
  let buf = '';
  for await (const chunk of body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      yield buf.slice(0, i).replace(/\r$/, '');
      buf = buf.slice(i + 1);
    }
  }
  buf += dec.decode();
  if (buf) yield buf;
}

/** Eventos SSE: { event, data } (data já em JSON quando dá). */
async function* sse(body) {
  let event = null;
  let data = [];
  for await (const line of lines(body)) {
    if (line === '') {
      if (data.length) {
        const raw = data.join('\n');
        let parsed = raw;
        try {
          parsed = JSON.parse(raw);
        } catch {
          // "[DONE]" e afins ficam como texto
        }
        yield { event, data: parsed };
      }
      event = null;
      data = [];
    } else if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
  }
  if (data.length) yield { event, data: JSON.parse(data.join('\n')) };
}

// ------------------------------------------------------------------ provedores
function request(cfg, { system, messages, maxTokens, temperature }) {
  const max = Math.min(maxTokens ?? cfg.maxTokens, 32_000);
  if (cfg.provider === 'anthropic') {
    return {
      url: `${cfg.url}/v1/messages`,
      headers: { 'content-type': 'application/json', 'x-api-key': cfg.key, 'anthropic-version': '2023-06-01' },
      body: { model: cfg.model, max_tokens: max, stream: true, ...(system ? { system } : {}), ...(temperature !== undefined ? { temperature } : {}), messages },
    };
  }
  const all = system ? [{ role: 'system', content: system }, ...messages] : messages;
  if (cfg.provider === 'openai') {
    return {
      url: `${cfg.url}/chat/completions`,
      headers: { 'content-type': 'application/json', ...(cfg.key ? { authorization: `Bearer ${cfg.key}` } : {}) },
      body: { model: cfg.model, messages: all, max_tokens: max, stream: true, stream_options: { include_usage: true }, ...(temperature !== undefined ? { temperature } : {}) },
    };
  }
  return {
    url: `${cfg.url}/api/chat`,
    headers: { 'content-type': 'application/json' },
    body: { model: cfg.model, messages: all, stream: true, options: { num_predict: max, ...(temperature !== undefined ? { temperature } : {}) } },
  };
}

/** Lê o fluxo do provedor, chamando onText a cada pedaço; devolve uso de tokens e motivo de parada. */
async function readStream(cfg, body, onText) {
  const usage = { input: 0, output: 0 };
  let stop = null;
  let text = '';
  const emit = (t) => {
    if (!t) return;
    text += t;
    onText?.(t);
  };
  if (cfg.provider === 'anthropic') {
    for await (const { data } of sse(body)) {
      if (data?.type === 'message_start') usage.input = data.message?.usage?.input_tokens ?? 0;
      else if (data?.type === 'content_block_delta' && data.delta?.type === 'text_delta') emit(data.delta.text);
      else if (data?.type === 'message_delta') {
        stop = data.delta?.stop_reason ?? stop;
        usage.output = data.usage?.output_tokens ?? usage.output;
      } else if (data?.type === 'error') throw providerError(data.error?.type === 'overloaded_error' ? 529 : 500, data.error?.message, text);
    }
  } else if (cfg.provider === 'openai') {
    for await (const { data } of sse(body)) {
      if (data === '[DONE]') break;
      if (data?.error) throw providerError(500, data.error.message, text);
      const ch = data?.choices?.[0];
      if (ch?.delta?.content) emit(ch.delta.content);
      if (ch?.finish_reason) stop = ch.finish_reason;
      if (data?.usage) {
        usage.input = data.usage.prompt_tokens ?? 0;
        usage.output = data.usage.completion_tokens ?? 0;
      }
    }
  } else {
    for await (const line of lines(body)) {
      if (!line.trim()) continue;
      const data = JSON.parse(line);
      if (data.error) throw providerError(500, data.error, text);
      emit(data.message?.content);
      if (data.done) {
        stop = data.done_reason ?? 'stop';
        usage.input = data.prompt_eval_count ?? 0;
        usage.output = data.eval_count ?? 0;
      }
    }
  }
  // "max_tokens" (Anthropic) e "length" (OpenAI/Ollama) = cortado pelo limite
  return { text, usage, stopReason: stop, truncated: ['max_tokens', 'length'].includes(stop) };
}

function providerError(status, detail, partial = '') {
  const d = String(detail ?? '').slice(0, 300);
  let code = 'provider_error';
  if (status === 401 || status === 403) code = 'auth';
  else if (status === 404) code = 'model';
  else if (status === 429) code = 'rate_limit';
  else if (status === 529 || status === 503 || status === 502) code = 'overloaded';
  else if (status === 400 || status === 413 || status === 422) code = 'bad_request';
  const base = MESSAGES[code];
  const err = new AiError(code, code === 'bad_request' || code === 'provider_error' ? `${base}${d ? `: ${d}` : '.'}` : base, { status: code === 'rate_limit' ? 429 : 502 });
  err.partial = partial;
  return err;
}

const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => (clearTimeout(t), reject(signal.reason)), { once: true });
  });

/**
 * Cria o cliente. `fetchImpl` existe para os testes; no uso normal é o fetch do Node.
 * complete({ system, messages: [{ role: 'user'|'assistant', content }], maxTokens, temperature, signal, onText })
 *   → { text, usage: { input, output }, stopReason, truncated, model }
 */
export function createAi(cfg, { fetchImpl = fetch, retries = 2, retryBaseMs = 800 } = {}) {
  async function complete(opts) {
    if (!cfg.configured) throw new AiError('not_configured', MESSAGES.not_configured, { status: 503 });
    const req = request(cfg, opts);
    for (let attempt = 0; ; attempt += 1) {
      const timeout = AbortSignal.timeout(cfg.timeoutMs);
      const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
      let emitted = false;
      try {
        let res;
        try {
          res = await fetchImpl(req.url, { method: 'POST', headers: req.headers, body: JSON.stringify(req.body), signal });
        } catch (err) {
          if (opts.signal?.aborted) throw err;
          if (timeout.aborted) throw new AiError('timeout', MESSAGES.timeout, { status: 504, cause: err });
          throw new AiError('network', MESSAGES.network, { status: 502, cause: err });
        }
        if (!res.ok) {
          let detail = '';
          try {
            const j = await res.json();
            detail = j?.error?.message ?? j?.error ?? j?.message ?? '';
          } catch {
            // corpo não é JSON
          }
          const err = providerError(res.status, typeof detail === 'string' ? detail : JSON.stringify(detail));
          const ra = Number(res.headers.get('retry-after'));
          if (Number.isFinite(ra) && ra > 0) err.retryAfter = ra;
          throw err;
        }
        const out = await readStream(cfg, res.body, (t) => {
          emitted = true;
          opts.onText?.(t);
        });
        return { ...out, model: cfg.model };
      } catch (err) {
        if (opts.signal?.aborted) throw new AiError('aborted', 'Cancelado.', { status: 499, cause: err });
        if (timeout.aborted && !(err instanceof AiError && err.code !== 'network')) throw new AiError('timeout', MESSAGES.timeout, { status: 504, cause: err });
        const passing = err instanceof AiError && ['rate_limit', 'overloaded', 'network'].includes(err.code);
        if (!passing || emitted || attempt >= retries) throw err;
        const wait = err.retryAfter ? Math.min(err.retryAfter * 1000, 20_000) : retryBaseMs * 2 ** attempt;
        await sleep(wait, opts.signal);
      }
    }
  }
  return { config: cfg, complete };
}

/** Estimativa grosseira de tokens (≈ 4 caracteres por token) para cortar contexto antes de enviar. */
export const estimateTokens = (s) => Math.ceil(String(s).length / 4);
