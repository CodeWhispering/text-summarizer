import { describe, expect, it } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { pdfToText } from '../src/pdf-text.js';

async function makePdf(pages) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) {
    const page = doc.addPage([400, 400]);
    lines.forEach((l, i) => page.drawText(l, { x: 30, y: 360 - i * 20, size: 12, font }));
  }
  return doc.save();
}

describe('PDF', () => {
  it('extrai o texto com linhas e páginas', async () => {
    const bytes = await makePdf([['Relatorio anual', 'Vendas cresceram 12%'], ['Pagina dois']]);
    const r = await pdfToText(pdfjs, bytes);
    expect(r.pages).toBe(2);
    expect(r.text).toMatch(/Relatorio anual\s*\n\s*Vendas cresceram 12%/);
    expect(r.text).toMatch(/12%\n\nPagina dois$/);
  });

  it('recusa o que não é PDF e PDF sem texto', async () => {
    await expect(pdfToText(pdfjs, new TextEncoder().encode('não sou pdf'))).rejects.toThrow(/Não é um PDF/);
    await expect(pdfToText(pdfjs, await makePdf([[]]))).rejects.toThrow(/não tem texto/);
  });
});
