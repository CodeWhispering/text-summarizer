import { defineConfig } from 'vite';

// Em desenvolvimento e no preview, /api vai para a API (porta 3052).
const proxy = { '/api': { target: 'http://127.0.0.1:3052', changeOrigin: false } };

export default defineConfig({ server: { proxy }, preview: { proxy } });
