/**
 * Texto de um PDF, lido no navegador com o pdf.js (o arquivo não é enviado: só o texto
 * extraído vai para o servidor). Linhas viram quebras; páginas, parágrafos.
 */
export async function pdfToText(pdfjs, bytes, { maxPages = 300, onProgress } = {}) {
  const data = new Uint8Array(bytes);
  if (new TextDecoder('latin1').decode(data.subarray(0, 1024)).indexOf('%PDF-') === -1) throw new Error('Não é um PDF válido.');
  const task = pdfjs.getDocument({ data, isEvalSupported: false, verbosity: 0 });
  let doc;
  try {
    doc = await task.promise;
  } catch (err) {
    await task.destroy();
    throw new Error(err?.name === 'PasswordException' ? 'PDF protegido por senha: abra-o, copie o texto e cole aqui.' : 'Não foi possível abrir o PDF (arquivo corrompido?).');
  }
  try {
    const pages = [];
    const total = Math.min(doc.numPages, maxPages);
    for (let n = 1; n <= total; n += 1) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      let out = '';
      for (const it of content.items) {
        out += it.str;
        if (it.hasEOL) out += '\n';
      }
      pages.push(out.replace(/[ \t]+\n/g, '\n').trim());
      onProgress?.(n, total);
    }
    const text = pages.filter(Boolean).join('\n\n');
    if (!text) throw new Error('O PDF não tem texto (deve ser imagem escaneada). Use um PDF com texto ou cole o conteúdo.');
    return { text, pages: doc.numPages, read: total };
  } finally {
    await task.destroy();
  }
}
