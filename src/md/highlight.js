/**
 * Destaque de sintaxe simples (sem dependências) para os blocos de código da prévia.
 * Reconhece comentários, textos, números, palavras-chave e alguns extras por linguagem.
 * Tudo é escapado: o código aparece como texto, nunca é executado.
 */
import { escapeHtml } from './inline.js';

const words = (list) => new RegExp(`\\b(?:${list.split(' ').join('|')})\\b`, 'y');

const JS_KW = words(
  'async await break case catch class const continue debugger default delete do else export extends finally for from function get if import in instanceof let new of return set static super switch this throw try typeof var void while with yield type interface enum implements private public protected readonly as',
);
const JS = [
  ['comment', /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/y],
  ['string', /`(?:\\[\s\S]|[^\\`])*`?|"(?:\\.|[^\\"\n])*"?|'(?:\\.|[^\\'\n])*'?/y],
  ['number', /\b(?:0[xX][\da-fA-F_]+|0[bB][01_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?n?)\b/y],
  ['keyword', JS_KW],
  ['literal', words('true false null undefined NaN Infinity')],
  ['function', /[A-Za-z_$][\w$]*(?=\s*\()/y],
];
const PY = [
  ['comment', /#[^\n]*/y],
  ['string', /[rbfRBF]{0,2}(?:"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:\\.|[^\\"\n])*"?|'(?:\\.|[^\\'\n])*'?)/y],
  ['number', /\b\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?j?\b/y],
  ['keyword', words('and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case')],
  ['literal', words('True False None self')],
  ['function', /[A-Za-z_]\w*(?=\s*\()/y],
];
const SQL = [
  ['comment', /--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/y],
  ['string', /'(?:''|[^'])*'?/y],
  ['number', /\b\d+(?:\.\d+)?\b/y],
  [
    'keyword',
    new RegExp(
      `\\b(?:${'select from where and or not insert into values update set delete create table alter drop index on join left right inner outer full group by order having limit offset as distinct union all case when then else end primary key foreign references null is in like between exists default unique returning with'.split(' ').join('|')})\\b`,
      'iy',
    ),
  ],
  ['function', /[A-Za-z_]\w*(?=\s*\()/y],
];
const SH = [
  ['comment', /#[^\n]*/y],
  ['string', /"(?:\\.|[^\\"])*"?|'[^']*'?/y],
  ['variable', /\$(?:\{[^}]*\}|\w+)/y],
  ['keyword', words('if then else elif fi for while do done case esac in function return export local sudo cd echo exit')],
  ['number', /\b\d+\b/y],
];
const CSS = [
  ['comment', /\/\*[\s\S]*?(?:\*\/|$)/y],
  ['string', /"(?:\\.|[^\\"\n])*"?|'(?:\\.|[^\\'\n])*'?/y],
  ['keyword', /@[\w-]+/y],
  ['number', /#[\da-fA-F]{3,8}\b|-?\b\d+(?:\.\d+)?(?:px|rem|em|%|vh|vw|s|ms|deg|fr)?\b/y],
  ['property', /[\w-]+(?=\s*:)/y],
  ['function', /[\w-]+(?=\()/y],
];
const JSON_RULES = [
  ['property', /"(?:\\.|[^\\"\n])*"(?=\s*:)/y],
  ['string', /"(?:\\.|[^\\"\n])*"?/y],
  ['number', /-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/y],
  ['literal', words('true false null')],
];
const HTML = [
  ['comment', /<!--[\s\S]*?(?:-->|$)/y],
  ['tag', /<\/?[A-Za-z][\w:-]*|\/?>/y],
  ['property', /[\w:-]+(?==)/y],
  ['string', /"[^"]*"?|'[^']*'?/y],
];

const LANGS = { js: JS, javascript: JS, jsx: JS, mjs: JS, ts: JS, typescript: JS, tsx: JS, py: PY, python: PY, sql: SQL, sh: SH, bash: SH, shell: SH, zsh: SH, css: CSS, json: JSON_RULES, html: HTML, xml: HTML, svg: HTML, vue: HTML };
export const SUPPORTED = Object.keys(LANGS);

export function highlight(code, lang) {
  const rules = LANGS[String(lang).toLowerCase()];
  if (!rules) return escapeHtml(code);
  let out = '';
  let plain = '';
  let i = 0;
  outer: while (i < code.length) {
    for (const [cls, re] of rules) {
      re.lastIndex = i;
      const m = re.exec(code);
      if (m && m[0].length) {
        out += escapeHtml(plain) + `<span class="tok-${cls}">${escapeHtml(m[0])}</span>`;
        plain = '';
        i += m[0].length;
        continue outer;
      }
    }
    // avança uma "palavra" de texto comum de uma vez (evita casar palavra-chave no meio de outra)
    const w = /[A-Za-z_$][\w$]*|\s+|./y;
    w.lastIndex = i;
    const m = w.exec(code);
    plain += m[0];
    i += m[0].length;
  }
  return out + escapeHtml(plain);
}
