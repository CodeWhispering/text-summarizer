/**
 * Markdown em blocos (subconjunto do CommonMark + extensões do GitHub):
 * títulos (# e sublinhados), parágrafos, citações, listas (com tarefas [ ] / [x] e
 * aninhamento), código cercado (``` e ~~~) e recuado, linhas horizontais e tabelas.
 *
 * Cada bloco de primeiro nível sai com data-line (linha de origem, começando em 0):
 * é isso que sincroniza a rolagem do editor com a prévia.
 */
import { highlight } from './highlight.js';
import { escapeHtml, inlineText, renderInline } from './inline.js';

const RE = {
  fence: /^( {0,3})(`{3,}|~{3,})[ \t]*([^\s`]*)[^`]*$/,
  atx: /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/,
  hr: /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/,
  quote: /^ {0,3}> ?/,
  bullet: /^( {0,3})([-+*])( {1,4}|\t|$)/,
  ordered: /^( {0,3})(\d{1,9})([.)])( {1,4}|\t|$)/,
  setext: /^ {0,3}(=+|-+)[ \t]*$/,
  indented: /^(?: {4}|\t)/,
  tableDelim: /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/,
};
const blank = (t) => /^[ \t]*$/.test(t);

/** Quebra uma linha de tabela em células, respeitando "\|" e crases. */
function cells(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const out = [];
  let cur = '';
  let code = false;
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (c === '\\' && s[i + 1] === '|') {
      cur += '|';
      i += 1;
    } else if (c === '`') {
      code = !code;
      cur += c;
    } else if (c === '|' && !code) {
      out.push(cur.trim());
      cur = '';
    } else cur += c;
  }
  out.push(cur.trim());
  return out;
}

/** Linhas que interrompem um parágrafo. */
function startsBlock(t) {
  return RE.fence.test(t) || RE.atx.test(t) || RE.hr.test(t) || RE.quote.test(t) || (RE.bullet.test(t) && !blank(t.replace(RE.bullet, ''))) || (/^ {0,3}1[.)]( |\t)/.test(t) && !blank(t.replace(RE.ordered, '')));
}

/**
 * Lê blocos de uma lista de linhas { t: texto, n: número da linha original }.
 */
function parseBlocks(lines) {
  const nodes = [];
  let i = 0;
  while (i < lines.length) {
    const { t, n } = lines[i];
    if (blank(t)) {
      i += 1;
      continue;
    }
    let m;
    // código cercado
    if ((m = RE.fence.exec(t))) {
      const indent = m[1].length;
      const marker = m[2];
      const body = [];
      i += 1;
      while (i < lines.length) {
        const close = new RegExp(`^ {0,3}${marker[0] === '`' ? '`' : '~'}{${marker.length},}[ \\t]*$`);
        if (close.test(lines[i].t)) {
          i += 1;
          break;
        }
        body.push(lines[i].t.replace(new RegExp(`^ {0,${indent}}`), ''));
        i += 1;
      }
      nodes.push({ type: 'code', lang: m[3].toLowerCase(), text: body.join('\n'), line: n });
      continue;
    }
    if ((m = RE.atx.exec(t))) {
      nodes.push({ type: 'heading', level: m[1].length, text: (m[2] ?? '').trim(), line: n });
      i += 1;
      continue;
    }
    if (RE.hr.test(t)) {
      nodes.push({ type: 'hr', line: n });
      i += 1;
      continue;
    }
    // citação: tira o ">" e lê o conteúdo como blocos (continuação "preguiçosa" de parágrafo vale)
    if (RE.quote.test(t)) {
      const inner = [];
      while (i < lines.length) {
        const cur = lines[i];
        if (RE.quote.test(cur.t)) inner.push({ t: cur.t.replace(RE.quote, ''), n: cur.n });
        else if (!blank(cur.t) && inner.length && !blank(inner.at(-1).t) && !startsBlock(cur.t)) inner.push(cur);
        else break;
        i += 1;
      }
      nodes.push({ type: 'quote', children: parseBlocks(inner), line: n });
      continue;
    }
    // listas
    if ((m = RE.bullet.exec(t) ?? RE.ordered.exec(t))) {
      const res = parseList(lines, i);
      nodes.push(res.node);
      i = res.next;
      continue;
    }
    // tabela: cabeçalho + linha de alinhamento com o mesmo número de colunas
    if (t.includes('|') && i + 1 < lines.length && RE.tableDelim.test(lines[i + 1].t)) {
      const head = cells(t);
      const aligns = cells(lines[i + 1].t).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : null));
      if (aligns.length === head.length) {
        const rows = [];
        i += 2;
        while (i < lines.length && !blank(lines[i].t) && lines[i].t.includes('|') && !startsBlock(lines[i].t)) {
          const r = cells(lines[i].t);
          rows.push(head.map((_, k) => r[k] ?? ''));
          i += 1;
        }
        nodes.push({ type: 'table', head, aligns, rows, line: n });
        continue;
      }
    }
    // código recuado (4 espaços)
    if (RE.indented.test(t)) {
      const body = [];
      while (i < lines.length && (RE.indented.test(lines[i].t) || blank(lines[i].t))) {
        body.push(lines[i].t.replace(RE.indented, ''));
        i += 1;
      }
      while (body.length && blank(body.at(-1))) body.pop();
      nodes.push({ type: 'code', lang: '', text: body.join('\n'), line: n });
      continue;
    }
    // parágrafo (e título sublinhado com === ou ---)
    const para = [t];
    i += 1;
    let setext = null;
    while (i < lines.length && !blank(lines[i].t)) {
      const s = RE.setext.exec(lines[i].t);
      if (s) {
        setext = s[1][0] === '=' ? 1 : 2;
        i += 1;
        break;
      }
      if (startsBlock(lines[i].t)) break;
      para.push(lines[i].t);
      i += 1;
    }
    const text = para.map((x) => x.replace(/^[ \t]+/, '')).join('\n').replace(/[ \t]+$/, '');
    nodes.push(setext ? { type: 'heading', level: setext, text, line: n } : { type: 'paragraph', text, line: n });
  }
  return nodes;
}

function parseList(lines, start) {
  const first = RE.ordered.exec(lines[start].t);
  const ordered = Boolean(first);
  const marker = ordered ? first[3] : RE.bullet.exec(lines[start].t)[2];
  const startNum = ordered ? Number(first[2]) : 1;
  const items = [];
  let i = start;
  let loose = false;
  let sawBlankBetween = false;
  while (i < lines.length) {
    const t = lines[i].t;
    const m = ordered ? RE.ordered.exec(t) : RE.bullet.exec(t);
    if (!m || (ordered ? m[3] !== marker : m[2] !== marker)) break;
    if (RE.hr.test(t) && !ordered) break;
    if (sawBlankBetween) loose = true;
    const markerWidth = m[0].length;
    const firstContent = t.slice(markerWidth);
    // recuo do conteúdo: largura do marcador (se o conteúdo vier depois de 5+ espaços, conta como 1)
    const contentIndent = blank(firstContent) ? (ordered ? m[1].length + m[2].length + 2 : m[1].length + 2) : markerWidth;
    const body = [{ t: firstContent, n: lines[i].n }];
    i += 1;
    let lastBlank = false;
    while (i < lines.length) {
      const cur = lines[i];
      if (blank(cur.t)) {
        body.push({ t: '', n: cur.n });
        lastBlank = true;
        i += 1;
        continue;
      }
      const indent = cur.t.match(/^ */)[0].length;
      if (indent >= contentIndent) {
        body.push({ t: cur.t.slice(contentIndent), n: cur.n });
        lastBlank = false;
        i += 1;
        continue;
      }
      // continuação preguiçosa do parágrafo (linha sem recuo logo após texto)
      if (!lastBlank && !startsBlock(cur.t) && !(RE.bullet.test(cur.t) || RE.ordered.test(cur.t))) {
        body.push({ t: cur.t, n: cur.n });
        i += 1;
        continue;
      }
      break;
    }
    // linhas em branco no fim do item separam itens (lista "solta")
    let trailing = 0;
    while (body.length > 1 && blank(body.at(-1).t)) {
      body.pop();
      trailing += 1;
    }
    sawBlankBetween = trailing > 0;
    if (body.some((b, k) => k > 0 && blank(b.t) && body[k + 1] && !blank(body[k + 1].t))) loose = true;
    let task = null;
    const tm = /^\[([ xX])\][ \t]+/.exec(body[0].t);
    if (tm) {
      task = tm[1] !== ' ';
      body[0] = { t: body[0].t.slice(tm[0].length), n: body[0].n };
    }
    items.push({ children: parseBlocks(body), task, line: body[0].n });
  }
  return { node: { type: 'list', ordered, start: startNum, loose, items, line: lines[start].n }, next: i };
}

/** Âncora no estilo do GitHub: "Introdução e uso!" → "introducao-e-uso" (repetidas ganham -1, -2…). */
export function slugify(text, used) {
  const base =
    text
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-') || 'secao';
  let slug = base;
  for (let k = 1; used.has(slug); k += 1) slug = `${base}-${k}`;
  used.add(slug);
  return slug;
}

function renderBlocks(nodes, ctx, { tight = false, top = false } = {}) {
  return nodes
    .map((node) => {
      const at = top ? ` data-line="${node.line}"` : '';
      switch (node.type) {
        case 'heading': {
          const text = inlineText(node.text);
          const id = slugify(text, ctx.ids);
          ctx.headings.push({ level: node.level, text, id, line: node.line });
          return `<h${node.level} id="${id}"${at}>${renderInline(node.text)}</h${node.level}>`;
        }
        case 'paragraph':
          return tight ? renderInline(node.text) : `<p${at}>${renderInline(node.text)}</p>`;
        case 'hr':
          return `<hr${at} />`;
        case 'code': {
          const lang = node.lang.replace(/[^\w+-]/g, '');
          return `<pre${at}${lang ? ` data-lang="${escapeHtml(lang)}"` : ''}><code${lang ? ` class="language-${escapeHtml(lang)}"` : ''}>${highlight(node.text, lang)}</code></pre>`;
        }
        case 'quote':
          return `<blockquote${at}>\n${renderBlocks(node.children, ctx)}\n</blockquote>`;
        case 'list': {
          const tag = node.ordered ? 'ol' : 'ul';
          const startAttr = node.ordered && node.start !== 1 ? ` start="${node.start}"` : '';
          const isTasks = node.items.some((it) => it.task !== null);
          const items = node.items
            .map((it) => {
              const box = it.task === null ? '' : `<input type="checkbox" disabled${it.task ? ' checked' : ''} data-task-line="${it.line}" /> `;
              const content = renderBlocks(it.children, ctx, { tight: !node.loose });
              return `<li${it.task === null ? '' : ' class="task"'}>${box}${content}</li>`;
            })
            .join('\n');
          return `<${tag}${at}${startAttr}${isTasks ? ' class="tasks"' : ''}>\n${items}\n</${tag}>`;
        }
        case 'table': {
          const al = (k) => (node.aligns[k] ? ` style="text-align:${node.aligns[k]}"` : '');
          const head = node.head.map((c, k) => `<th${al(k)}>${renderInline(c)}</th>`).join('');
          const rows = node.rows.map((r) => `<tr>${r.map((c, k) => `<td${al(k)}>${renderInline(c)}</td>`).join('')}</tr>`).join('\n');
          return `<table${at}>\n<thead><tr>${head}</tr></thead>\n${rows ? `<tbody>\n${rows}\n</tbody>\n` : ''}</table>`;
        }
        default:
          return '';
      }
    })
    .join('\n');
}

/**
 * Converte o documento. Devolve o HTML (seguro: nada do texto vira marcação por conta
 * própria) e os títulos, para o sumário.
 */
export function parseMarkdown(src) {
  const text = String(src).replace(/\r\n?/g, '\n').replace(/\t/g, '    ').replace(/\u0000/g, '\ufffd');
  const lines = text.split('\n').map((t, n) => ({ t, n }));
  const ctx = { ids: new Set(), headings: [] };
  const html = renderBlocks(parseBlocks(lines), ctx, { top: true });
  return { html, headings: ctx.headings };
}

/** Palavras, caracteres e tempo de leitura (200 palavras/min). */
export function stats(src) {
  const plain = String(src)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*_`~|[\]()!]/g, ' ');
  const words = (plain.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? []).length;
  return { words, chars: String(src).length, minutes: Math.max(1, Math.round(words / 200)) };
}
