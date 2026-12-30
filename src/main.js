import '@fontsource/public-sans/400.css';
import '@fontsource/public-sans/600.css';
import '@fontsource/public-sans/700.css';
import '@fontsource/source-serif-4/400.css';
import '@fontsource/source-serif-4/600.css';
import './style.css';
import { $, $$, fill, h, toast } from './dom.js';
import { api, setKey, showErrors } from './api.js';
import { parseMarkdown } from './md/parse.js';
import exemplo from '../exemplos/guia-de-backup.md?raw';

const S = { config: null, ctrl: null, current: null };
const form = $('#form');
const area = $('#texto');
const words = (t) => (t.match(/[\p{L}\p{N}]+(?:[-'’][\p{L}\p{N}]+)*/gu) ?? []).length;
const n = (v) => v.toLocaleString('pt-BR');
const pct = (v) => `${Math.round(v * 100)}%`;
const fmtCost = (v) => (v == null ? null : v < 0.01 ? `US$ ${v.toFixed(4)}` : `US$ ${v.toFixed(2)}`);

// ------------------------------------------------------------------ carregar
async function boot() {
  try {
    S.config = await api('/config');
    const a = S.config.ai;
    $('#demo').hidden = !a.demo;
    fill($('#ai'), a.configured ? [h('span', { class: 'dot', 'aria-hidden': 'true' }), `${a.label} · `, h('code', {}, a.model)] : h('span', { class: 'warn', title: a.problems.join(' ') }, `IA não configurada: ${a.problems[0]}`));
    updateStats();
    document.body.dataset.state = 'pronto';
  } catch (err) {
    if (err.status !== 401) toast(err.message);
  }
}
$('#keybar').addEventListener('submit', (e) => {
  e.preventDefault();
  setKey($('#key').value.trim());
  $('#keybar').hidden = true;
  boot();
});

/** Números do texto e quantas partes ele vai virar (estimativa: ~4 caracteres por token). */
function updateStats() {
  const t = area.value.trim();
  if (!t) return fill($('#stats'), `Mínimo de ${n(S.config?.limits.minChars ?? 200)} caracteres.`);
  const tokens = Math.ceil(t.length / 4);
  const parts = Math.max(1, Math.ceil(tokens / (S.config?.limits.chunkTokens ?? 6000)));
  const over = t.length > (S.config?.limits.chars ?? Infinity);
  return fill(
    $('#stats'),
    `${n(words(t))} palavras · ${n(t.length)} caracteres · ≈${n(tokens)} tokens`,
    parts > 1 && h('strong', {}, ` · ≈${parts} partes (texto longo: resumo por etapas)`),
    over && h('strong', { class: 'bad' }, ' · grande demais'),
  );
}
area.addEventListener('input', () => {
  form.elements.titulo.value = '';
  updateStats();
});
$('#example').addEventListener('click', () => {
  area.value = exemplo;
  form.elements.titulo.value = 'Guia prático de backup para pequenos escritórios';
  updateStats();
  area.scrollTop = 0;
  area.setSelectionRange(0, 0);
  area.focus();
});

// ------------------------------------------------------------------ arquivos
async function loadFile(file) {
  if (!file) return;
  if (file.size > 30 * 1024 * 1024) return toast('Arquivo grande demais (máximo 30 MB).');
  try {
    let text;
    if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
      toast('Lendo o PDF no navegador…');
      const [{ pdfjs }, { pdfToText }] = await Promise.all([import('./pdf.js'), import('./pdf-text.js')]);
      const r = await pdfToText(pdfjs, await file.arrayBuffer());
      text = r.text;
      toast(r.read < r.pages ? `Lidas ${r.read} de ${r.pages} páginas (limite).` : `PDF lido: ${r.pages} páginas.`);
    } else {
      text = new TextDecoder('utf-8').decode(await file.arrayBuffer()).replace(/^\uFEFF/, '');
      if (text.includes('\uFFFD')) text = new TextDecoder('windows-1252').decode(await file.arrayBuffer());
    }
    area.value = text;
    form.elements.titulo.value = file.name.replace(/\.[^.]+$/, '');
    updateStats();
    area.scrollTop = 0;
  } catch (err) {
    toast(err.message);
  }
  return undefined;
}
$('#file').addEventListener('change', (e) => {
  loadFile(e.target.files[0]);
  e.target.value = '';
});
area.addEventListener('dragover', (e) => {
  e.preventDefault();
  area.classList.add('is-drop');
});
area.addEventListener('dragleave', () => area.classList.remove('is-drop'));
area.addEventListener('drop', (e) => {
  e.preventDefault();
  area.classList.remove('is-drop');
  loadFile(e.dataTransfer.files[0]);
});

// ------------------------------------------------------------------ resumir (em fluxo)
const STEP = { lendo: 'Lendo a parte', juntando: 'Juntando as anotações', escrevendo: 'Escrevendo o resumo' };
function setBusy(on) {
  $('#go').hidden = on;
  $('#stop').hidden = !on;
  $$('input, textarea, select, .file-btn, #example', form).forEach((el) => (el.disabled = on));
  document.body.classList.toggle('is-busy', on);
}
$('#stop').addEventListener('click', () => S.ctrl?.abort());

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!S.config.ai.configured) return toast('Configure a IA no arquivo .env para resumir (veja o README).');
  const f = form.elements;
  const body = { texto: area.value, modo: f.modo.value, idioma: f.idioma.value, foco: f.foco.value, titulo: f.titulo.value };
  const ctrl = new AbortController();
  S.ctrl = ctrl;
  let res;
  try {
    res = await api('/resumos', { method: 'POST', body, raw: true, signal: ctrl.signal });
  } catch (err) {
    if (err.status === 422) showErrors(form, err);
    else toast(err.message);
    return undefined;
  }
  $$('.field__err', form).forEach((x) => x.remove());
  $$('[aria-invalid]', form).forEach((x) => (x.removeAttribute('aria-invalid'), x.removeAttribute('aria-describedby')));
  setBusy(true);
  $('#out-acts').hidden = true;
  $('#numbers').hidden = true;
  const result = $('#result');
  fill(result);
  result.classList.add('is-live');
  const steps = $('#steps');
  fill(steps);
  let text = '';
  let pending = false;
  const paint = () => {
    pending = false;
    result.innerHTML = parseMarkdown(text).html;
  };
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const msg = JSON.parse(buf.slice(0, nl));
        buf = buf.slice(nl + 1);
        if (msg.type === 'plan') {
          steps.hidden = msg.parts < 2;
          fill(result, h('p', { class: 'placeholder' }, msg.parts > 1 ? `Texto longo: ${msg.parts} partes. Cada uma é lida separadamente e depois tudo é juntado.` : 'Resumindo…'));
        } else if (msg.type === 'stage') {
          $$('li.is-now', steps).forEach((li) => li.classList.replace('is-now', 'is-done'));
          steps.append(h('li', { class: 'is-now' }, msg.step === 'lendo' ? `${STEP.lendo} ${msg.part} de ${msg.total}` : msg.total > 1 ? `${STEP[msg.step]} (${msg.part} de ${msg.total})` : STEP[msg.step]));
        } else if (msg.type === 'delta') {
          text += msg.text;
          if (!pending) {
            pending = true;
            requestAnimationFrame(paint);
          }
        } else if (msg.type === 'done') {
          $$('li.is-now', steps).forEach((li) => li.classList.replace('is-now', 'is-done'));
          show(msg.summary);
        } else if (msg.type === 'error') {
          toast(msg.message);
          fill(result, h('p', { class: 'error', role: 'alert' }, msg.message));
        }
      }
    }
  } catch (err) {
    if (err.name !== 'AbortError') toast(err.message);
  }
  if (ctrl.signal.aborted) {
    fill(result, h('p', { class: 'placeholder' }, 'Resumo cancelado.'));
    steps.hidden = true;
  }
  result.classList.remove('is-live');
  setBusy(false);
  return undefined;
});

function show(s) {
  S.current = s;
  $('#result').innerHTML = parseMarkdown(s.result).html;
  $('#result').classList.remove('is-live');
  $('#out-acts').hidden = false;
  const items = [
    ['Original', `${n(s.source.words)} palavras`],
    ['Resumo', `${n(s.resultWords)} palavras`],
    ['Redução', pct(Math.max(0, s.reduction))],
    ['Chamadas', `${s.calls}${s.parts > 1 ? ` (${s.parts} partes)` : ''}`],
    s.usage && ['Tokens', `${n(s.usage.input)} → ${n(s.usage.output)}`],
    s.cost != null && ['Custo', fmtCost(s.cost)],
  ].filter(Boolean);
  fill($('#numbers'), items.map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v))));
  $('#numbers').hidden = false;
  if (s.truncated) toast('O resumo foi cortado pelo limite de tokens do modelo.');
}

$('#copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(S.current.result);
    toast('Resumo copiado.');
  } catch {
    toast('O navegador não deixou copiar.');
  }
});
$('#download').addEventListener('click', async () => {
  try {
    const res = await api(`/resumos/${S.current.id}/resumo.md`, { raw: true });
    const url = URL.createObjectURL(await res.blob());
    const a = h('a', { href: url, download: `resumo-${S.current.title.replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 50)}.md` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (err) {
    toast(err.message);
  }
});

// ------------------------------------------------------------------ histórico
const MODE = { curto: 'Curto', topicos: 'Tópicos', executivo: 'Executivo' };
async function renderHistory() {
  const list = await api('/resumos');
  fill(
    $('#hist'),
    list.length
      ? list.map((s) =>
          h(
            'li',
            {},
            h('button', { type: 'button', class: 'hist__open', onclick: () => (show(s), $('#steps').hidden = true, closeHistory()) }, h('strong', {}, s.title), h('span', { class: 'muted small' }, `${MODE[s.mode]} · ${n(s.source.words)} → ${n(s.resultWords)} palavras · ${new Date(s.createdAt).toLocaleString('pt-BR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`)),
            h(
              'button',
              {
                type: 'button',
                class: 'icon icon--sm',
                'aria-label': `Apagar o resumo “${s.title}”`,
                onclick: async () => {
                  await api(`/resumos/${s.id}`, { method: 'DELETE' });
                  renderHistory();
                },
              },
              '×',
            ),
          ),
        )
      : h('li', { class: 'muted' }, 'Nenhum resumo ainda.'),
  );
}
function closeHistory() {
  $('#history').hidden = true;
  $('#open-history').setAttribute('aria-expanded', 'false');
}
$('#open-history').addEventListener('click', async () => {
  await renderHistory().catch((err) => toast(err.message));
  $('#history').hidden = false;
  $('#open-history').setAttribute('aria-expanded', 'true');
  $('#history-close').focus();
});
$('#history-close').addEventListener('click', closeHistory);
document.addEventListener('keydown', (e) => e.key === 'Escape' && closeHistory());

boot();
