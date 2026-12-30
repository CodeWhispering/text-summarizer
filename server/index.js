/**
 * Inicia o resumidor de textos. Variáveis em .env (veja .env.example e o README).
 */
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const emitWarning = process.emitWarning;
process.emitWarning = (w, ...a) => (String(w).includes('SQLite') ? undefined : emitWarning.call(process, w, ...a));

const { loadEnvFile } = await import('./http.js');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
await loadEnvFile(resolve(root, '.env'));
const { aiConfigFromEnv, createAi } = await import('./ai.js');
const { createHistory } = await import('./history.js');
const { createSummaryServer } = await import('./app.js');

const env = process.env;
const fail = (m) => {
  console.error(m);
  process.exit(1);
};
const port = Number(env.PORT || 3052);
const host = env.HOST || '127.0.0.1';
const apiKey = (env.API_KEY ?? '').trim();
if (apiKey && apiKey.length < 16) fail('API_KEY precisa ter pelo menos 16 caracteres.');
if (!['127.0.0.1', 'localhost', '::1'].includes(host) && !apiKey) fail('HOST não é local: defina API_KEY (16+ caracteres). Sem ela, qualquer um na rede gastaria a sua cota de IA.');
const cfg = aiConfigFromEnv(env);
const ai = createAi(cfg);
const history = createHistory(resolve(root, env.DATABASE_FILE || 'data/resumos.db'));
const dist = resolve(root, 'dist');
const staticDir = env.SERVE_STATIC === 'false' ? null : existsSync(dist) ? dist : null;
const server = createSummaryServer({ ai, history, apiKey, chunkTokens: Number(env.IA_PARTE_TOKENS || 6000), staticDir, corsOrigins: (env.CORS_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean) });
server.listen(port, host, () => {
  console.log(cfg.configured ? `IA: ${cfg.label}, modelo ${cfg.model}` : `IA não configurada: ${cfg.problems.join(' ')} (o app abre, mas não responde até configurar)`);
  console.log(`Resumidor em http://${host}:${port}${staticDir ? '' : ' (só a API; a interface roda com npm run dev)'}`);
  process.send?.({ ready: true, port });
});
const stop = () => server.close(() => (history.close(), process.exit(0)));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
