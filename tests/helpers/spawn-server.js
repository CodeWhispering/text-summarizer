import { spawn } from 'node:child_process';

/** Inicia o script do servidor de teste (caminho absoluto) e devolve { base, output, stop }. */
export function spawnTestServer(script, env = {}) {
  const child = spawn(process.execPath, [script], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((resolve, reject) => {
    let out = '';
    child.stdout.on('data', (chunk) => {
      out += chunk;
      const m = /PORT=(\d+)[^\n]*\n/.exec(out);
      if (m) resolve({ output: m[0], base: `http://127.0.0.1:${m[1]}`, stop: () => new Promise((r) => (child.once('exit', r), child.kill('SIGTERM'))) });
    });
    child.once('exit', (code) => reject(new Error(`servidor de teste saiu com código ${code}`)));
  });
}
