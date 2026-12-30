/**
 * Histórico dos resumos (SQLite). Guarda o resumo, as opções e números do texto original,
 * mas NÃO guarda o texto original inteiro — só o começo, para reconhecer depois.
 */
import { openDatabase } from './db.js';
import { HttpError } from './http.js';

const MIGRATIONS = [
  `CREATE TABLE summaries (
     id INTEGER PRIMARY KEY,
     title TEXT NOT NULL,
     mode TEXT NOT NULL,
     language TEXT NOT NULL,
     focus TEXT NOT NULL DEFAULT '',
     source_preview TEXT NOT NULL,
     source_chars INTEGER NOT NULL,
     source_words INTEGER NOT NULL,
     parts INTEGER NOT NULL,
     calls INTEGER NOT NULL,
     result TEXT NOT NULL,
     result_words INTEGER NOT NULL,
     truncated INTEGER NOT NULL DEFAULT 0,
     model TEXT,
     input_tokens INTEGER,
     output_tokens INTEGER,
     cost REAL,
     created_at TEXT NOT NULL
   );`,
];

export function createHistory(file, { now = () => new Date(), keep = 200 } = {}) {
  const db = openDatabase(file, MIGRATIONS);
  const view = (r) => ({
    id: r.id,
    title: r.title,
    mode: r.mode,
    language: r.language,
    focus: r.focus,
    sourcePreview: r.source_preview,
    source: { chars: r.source_chars, words: r.source_words },
    parts: r.parts,
    calls: r.calls,
    result: r.result,
    resultWords: r.result_words,
    reduction: r.source_words ? 1 - r.result_words / r.source_words : 0,
    truncated: Boolean(r.truncated),
    model: r.model,
    usage: r.input_tokens == null ? null : { input: r.input_tokens, output: r.output_tokens },
    cost: r.cost,
    createdAt: r.created_at,
  });
  function add(s) {
    const r = db
      .prepare(
        `INSERT INTO summaries (title, mode, language, focus, source_preview, source_chars, source_words, parts, calls, result, result_words, truncated, model, input_tokens, output_tokens, cost, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
      )
      .get(s.title, s.mode, s.language, s.focus, s.sourcePreview, s.source.chars, s.source.words, s.parts, s.calls, s.result, s.resultWords, s.truncated ? 1 : 0, s.model, s.usage?.input ?? null, s.usage?.output ?? null, s.cost ?? null, now().toISOString());
    // mantém só os mais recentes
    db.prepare('DELETE FROM summaries WHERE id NOT IN (SELECT id FROM summaries ORDER BY id DESC LIMIT ?)').run(keep);
    return view(r);
  }
  const get = (id) => {
    const r = db.prepare('SELECT * FROM summaries WHERE id = ?').get(Number(id));
    if (!r) throw new HttpError(404, 'not_found', 'Resumo não encontrado.');
    return view(r);
  };
  const list = () => db.prepare('SELECT * FROM summaries ORDER BY id DESC LIMIT 100').all().map(view);
  const remove = (id) => (get(id), db.prepare('DELETE FROM summaries WHERE id = ?').run(Number(id)), { ok: true });
  return { add, get, list, remove, close: () => db.close() };
}
