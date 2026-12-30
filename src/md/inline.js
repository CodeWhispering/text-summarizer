/**
 * Markdown em linha: ênfase, negrito, tachado, código, links, imagens, autolinks,
 * quebras de linha e escapes. Tudo que não é sintaxe vira texto escapado — HTML
 * digitado no documento aparece como texto, nunca como marcação.
 */

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);

const PUNCT = /[!-/:-@[-`{-~\p{P}\p{S}]/u;
const isSpace = (c) => c === undefined || /\s/.test(c);
const isPunct = (c) => c !== undefined && PUNCT.test(c);
const ESCAPABLE = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/;

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', copy: '©', reg: '®', hellip: '…', mdash: '—', ndash: '–', laquo: '«', raquo: '»', deg: '°', euro: '€' };
/** Converte entidades HTML (&amp;, &#39;, &#x2F;) no caractere. Desconhecidas ficam como estão. */
export function decodeEntities(s) {
  return String(s).replace(/&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]{1,31});/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '\ufffd';
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

/**
 * Só deixa passar endereços seguros: http(s), mailto, tel, âncoras e caminhos relativos.
 * Bloqueia javascript:, vbscript:, data: (exceto imagens comuns em base64) etc.,
 * mesmo disfarçados com entidades, maiúsculas, espaços ou caracteres de controle.
 */
export function safeUrl(raw, { image = false } = {}) {
  const u = decodeEntities(String(raw)).replace(/[\u0000-\u001f\u007f-\u009f]+/g, '').trim();
  // para descobrir o esquema, ignora qualquer espaço ("java script:" também é bloqueado)
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(u.replace(/\s+/g, ''));
  if (m) {
    const scheme = m[1].toLowerCase();
    if (['http', 'https', 'mailto', 'tel'].includes(scheme)) return u;
    if (image && /^data:image\/(png|gif|jpe?g|webp);base64,[a-z0-9+/=]+$/i.test(u.replace(/\s+/g, ''))) return u.replace(/\s+/g, '');
    return null;
  }
  return u;
}
const encodeUrl = (u) => escapeHtml(u.replace(/ /g, '%20'));

/** Converte Markdown em linha para HTML. `refs` ainda não é usado (links de referência ficam como texto). */
export function renderInline(src) {
  const tokens = tokenize(String(src));
  processEmphasis(tokens);
  return tokens.map((t) => (t.type === 'delim' ? escapeHtml(t.char.repeat(t.count)) : t.value)).join('');
}

/** Texto puro (sem marcação) de um trecho em linha — usado em títulos para o sumário e âncoras. */
export function inlineText(src) {
  return decodeEntities(renderInline(src).replace(/<[^>]+>/g, ''));
}

function tokenize(s) {
  const out = [];
  let text = '';
  const flush = () => {
    if (text) out.push({ type: 'text', value: text });
    text = '';
  };
  const push = (value) => {
    flush();
    out.push({ type: 'html', value });
  };
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    // escape com barra invertida
    if (c === '\\') {
      if (s[i + 1] === '\n') {
        push('<br />\n');
        i += 2;
        continue;
      }
      if (ESCAPABLE.test(s[i + 1] ?? '')) {
        text += escapeHtml(s[i + 1]);
        i += 2;
        continue;
      }
      text += '\\';
      i += 1;
      continue;
    }
    // código em linha: sequência de crases fecha com outra do mesmo tamanho
    if (c === '`') {
      let n = 1;
      while (s[i + n] === '`') n += 1;
      const ticks = '`'.repeat(n);
      let j = i + n;
      let end = -1;
      while ((j = s.indexOf(ticks, j)) !== -1) {
        if (s[j + n] !== '`' && s[j - 1] !== '`') {
          end = j;
          break;
        }
        while (s[j] === '`') j += 1;
      }
      if (end === -1) {
        text += escapeHtml(ticks);
        i += n;
        continue;
      }
      let code = s.slice(i + n, end).replace(/\n/g, ' ');
      if (code.length > 2 && code[0] === ' ' && code.at(-1) === ' ' && code.trim()) code = code.slice(1, -1);
      push(`<code>${escapeHtml(code)}</code>`);
      i = end + n;
      continue;
    }
    // imagem e link
    if (c === '[' || (c === '!' && s[i + 1] === '[')) {
      const image = c === '!';
      const link = parseLink(s, image ? i + 1 : i);
      if (link) {
        if (image) {
          const src = safeUrl(link.dest, { image: true });
          const alt = escapeHtml(inlineText(link.label));
          push(src === null ? `<span class="blocked" title="Imagem bloqueada: endereço não permitido">[imagem: ${alt}]</span>` : `<img src="${encodeUrl(src)}" alt="${alt}"${link.title ? ` title="${escapeHtml(link.title)}"` : ''} loading="lazy" />`);
        } else {
          const href = safeUrl(link.dest);
          const inner = renderInline(link.label);
          push(href === null ? `<span class="blocked" title="Link bloqueado: endereço não permitido">${inner}</span>` : `<a href="${encodeUrl(href)}"${link.title ? ` title="${escapeHtml(link.title)}"` : ''}>${inner}</a>`);
        }
        i = link.end;
        continue;
      }
      text += escapeHtml(c);
      i += 1;
      continue;
    }
    // autolink <https://…> e <email@…>
    if (c === '<') {
      const m = /^<([a-z][a-z0-9+.-]{1,31}:[^\s<>]*)>/i.exec(s.slice(i)) ?? null;
      const mail = /^<([a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*)>/i.exec(s.slice(i));
      if (m) {
        const href = safeUrl(m[1]);
        push(href === null ? escapeHtml(m[0]) : `<a href="${encodeUrl(href)}">${escapeHtml(m[1])}</a>`);
        i += m[0].length;
        continue;
      }
      if (mail) {
        push(`<a href="mailto:${escapeHtml(mail[1])}">${escapeHtml(mail[1])}</a>`);
        i += mail[0].length;
        continue;
      }
      text += '&lt;';
      i += 1;
      continue;
    }
    // endereço solto (estilo GitHub): https://… ou www.…
    if ((c === 'h' || c === 'w') && (i === 0 || /[\s*_~(]/.test(s[i - 1]))) {
      const m = /^(?:https?:\/\/|www\.)[^\s<]*[^\s<?!.,:*_~'"\]]/i.exec(s.slice(i));
      if (m) {
        let url = m[0];
        // parêntese final só faz parte do link se estiver balanceado
        while (url.endsWith(')') && (url.match(/\)/g) ?? []).length > (url.match(/\(/g) ?? []).length) url = url.slice(0, -1);
        const href = url.startsWith('www.') ? `http://${url}` : url;
        push(`<a href="${encodeUrl(href)}">${escapeHtml(url)}</a>`);
        i += url.length;
        continue;
      }
    }
    // delimitadores de ênfase
    if (c === '*' || c === '_' || c === '~') {
      let n = 1;
      while (s[i + n] === c) n += 1;
      const before = s[i - 1];
      const after = s[i + n];
      const left = !isSpace(after) && (!isPunct(after) || isSpace(before) || isPunct(before));
      const right = !isSpace(before) && (!isPunct(before) || isSpace(after) || isPunct(after));
      let canOpen = left;
      let canClose = right;
      if (c === '_') {
        canOpen = left && (!right || isPunct(before));
        canClose = right && (!left || isPunct(after));
      }
      if (c === '~' && n > 2) {
        text += '~'.repeat(n);
        i += n;
        continue;
      }
      flush();
      out.push({ type: 'delim', char: c, count: n, orig: n, canOpen, canClose });
      i += n;
      continue;
    }
    // quebra de linha: dois espaços antes = quebra forçada; senão, quebra suave
    if (c === '\n') {
      if (/ {2,}$/.test(text)) {
        text = text.replace(/ +$/, '');
        push('<br />\n');
      } else {
        text = text.replace(/ +$/, '');
        text += '\n';
      }
      i += 1;
      while (s[i] === ' ') i += 1;
      continue;
    }
    if (c === '&') {
      const m = /^&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]{1,31});/i.exec(s.slice(i));
      if (m) {
        // entidade vira o caractere, escapado de novo: &lt;script&gt; continua sendo texto
        text += escapeHtml(decodeEntities(m[0]));
        i += m[0].length;
        continue;
      }
    }
    text += escapeHtml(c);
    i += 1;
  }
  flush();
  return out;
}

/** [rótulo](destino "título") começando em `start` (no "["). Devolve null se não for link. */
function parseLink(s, start) {
  let depth = 0;
  let j = start;
  for (; j < s.length; j += 1) {
    const ch = s[j];
    if (ch === '\\') {
      j += 1;
      continue;
    }
    if (ch === '`') {
      let n = 1;
      while (s[j + n] === '`') n += 1;
      const close = s.indexOf('`'.repeat(n), j + n);
      if (close !== -1) j = close + n - 1;
      else j += n - 1;
      continue;
    }
    if (ch === '[') depth += 1;
    if (ch === ']') {
      depth -= 1;
      if (depth === 0) break;
    }
  }
  if (j >= s.length || s[j + 1] !== '(') return null;
  const label = s.slice(start + 1, j);
  let k = j + 2;
  while (s[k] === ' ' || s[k] === '\n') k += 1;
  let dest = '';
  if (s[k] === '<') {
    const close = s.indexOf('>', k);
    if (close === -1 || s.slice(k, close).includes('\n')) return null;
    dest = s.slice(k + 1, close);
    k = close + 1;
  } else {
    let parens = 0;
    const st = k;
    for (; k < s.length; k += 1) {
      const ch = s[k];
      if (ch === '\\' && ESCAPABLE.test(s[k + 1] ?? '')) {
        k += 1;
        continue;
      }
      if (/\s/.test(ch)) break;
      if (ch === '(') parens += 1;
      if (ch === ')') {
        if (parens === 0) break;
        parens -= 1;
      }
    }
    dest = s.slice(st, k).replace(/\\([!-/:-@[-`{-~])/g, '$1');
  }
  while (s[k] === ' ' || s[k] === '\n') k += 1;
  let title = '';
  if (s[k] === '"' || s[k] === "'" || s[k] === '(') {
    const closeCh = s[k] === '(' ? ')' : s[k];
    const close = s.indexOf(closeCh, k + 1);
    if (close === -1) return null;
    title = decodeEntities(s.slice(k + 1, close));
    k = close + 1;
    while (s[k] === ' ' || s[k] === '\n') k += 1;
  }
  if (s[k] !== ')') return null;
  return { label, dest, title, end: k + 1 };
}

/** Algoritmo de delimitadores do CommonMark (simplificado): casa * _ ~~ de dentro para fora. */
function processEmphasis(tokens) {
  for (let ci = 0; ci < tokens.length; ci += 1) {
    const closer = tokens[ci];
    if (closer.type !== 'delim' || !closer.canClose) continue;
    let matched = false;
    for (let oi = ci - 1; oi >= 0; oi -= 1) {
      const opener = tokens[oi];
      if (opener.type !== 'delim' || opener.char !== closer.char || !opener.canOpen) continue;
      if (closer.char !== '~' && (opener.canClose || closer.canOpen) && (opener.orig + closer.orig) % 3 === 0 && !(opener.orig % 3 === 0 && closer.orig % 3 === 0)) continue;
      if (closer.char === '~' && opener.count !== closer.count) continue;
      const use = closer.char === '~' ? closer.count : closer.count >= 2 && opener.count >= 2 ? 2 : 1;
      const tag = closer.char === '~' ? 'del' : use === 2 ? 'strong' : 'em';
      // o que está entre os dois vira conteúdo (delimitadores soltos no meio viram texto)
      const inner = tokens
        .slice(oi + 1, ci)
        .map((t) => (t.type === 'delim' ? escapeHtml(t.char.repeat(t.count)) : t.value))
        .join('');
      opener.count -= use;
      closer.count -= use;
      const wrapped = { type: 'html', value: `<${tag}>${inner}</${tag}>` };
      const removeOpener = opener.count === 0;
      const removeCloser = closer.count === 0;
      tokens.splice(oi + 1, ci - oi - 1, wrapped);
      ci = oi + 1;
      if (removeOpener) {
        tokens.splice(oi, 1);
        ci -= 1;
      }
      if (removeCloser) tokens.splice(ci + 1, 1);
      else ci -= 1; // o fechador ainda tem delimitadores: tenta de novo
      matched = true;
      break;
    }
    if (!matched) closer.canClose = false; // sem abridor: vira texto (mas ainda pode abrir)
  }
}
