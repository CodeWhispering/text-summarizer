// Servidor para os testes de interface: resumidor ligado ao servidor de IA de teste.
process.emitWarning = () => {};
const { startMockAi } = await import('./mock-ai.js');
const { createAi } = await import('../../server/ai.js');
const { createHistory } = await import('../../server/history.js');
const { createSummaryServer } = await import('../../server/app.js');

const mock = await startMockAi(({ body }) => {
  const sys = String(body.system ?? '');
  if (sys.includes('extrai')) return { text: '- nota' };
  if (body.messages.at(-1).content.includes('FALHA')) return { status: 429 };
  return { text: '## Pontos\n- **primeiro** ponto\n- segundo ponto\n<img src=x onerror=alert(1)>', chunkSize: 6, delayMs: 2, usage: { input: 1000, output: 40 } };
});
const ai = createAi(mock.config('anthropic', { prices: { input: 3, output: 15 } }), { retries: 0 });
const server = createSummaryServer({ ai, history: createHistory(':memory:'), chunkTokens: 400, rateLimit: { limit: 10_000, windowMs: 60_000 } });
server.listen(0, '127.0.0.1', () => console.log(`PORT=${server.address().port}`));
process.on('SIGTERM', () => server.close(() => mock.close().then(() => process.exit(0))));
