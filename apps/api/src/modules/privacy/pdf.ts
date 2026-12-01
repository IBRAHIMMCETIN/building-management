import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, type PDFFont, type PDFPage, rgb } from 'pdf-lib';
import { PDF_PRODUCER } from '../documents/brand.js';
import { type PdfFonts, loadPdfFonts } from '../documents/fonts.js';
import { BOARD_NOTICE } from './catalog.js';

/**
 * Adim 8 - KVKK PDF'leri (A4 dikey). Saf: ayni girdi ayni icerik (olusturma zamani girdiden gelir).
 * Gomulu Noto Sans alt kumesinde olmayan karakterler (kivrik tirnak, madde isareti) kullanilmaz;
 * serbest metin girdiler `pdfSafe` ile temizlenir.
 */

const A4: [number, number] = [595.28, 841.89];
const M = 48;
const INK = rgb(0.09, 0.09, 0.11);
const MUTED = rgb(0.44, 0.44, 0.48);
const LINE = rgb(0.85, 0.85, 0.87);
const ACCENT = rgb(0.15, 0.39, 0.92);

/** Fontta olmayabilecek karakterleri guvenli esdegerine cevirir. */
export function pdfSafe(text: string): string {
  return text
    .replace(/[‘’ʼ]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/…/g, '...')
    .replace(/→/g, '>')
    .replace(/[•·]/g, '-')
    .replace(/[^ -~ -ÿĞğİıŞş₺\n]/g, '?');
}

/** Metni verilen genislige gore satirlara boler. */
export function wrap(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const paragraph of pdfSafe(text).split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= maxWidth) {
        line = next;
        continue;
      }
      if (line) lines.push(line);
      line = word;
    }
    lines.push(line);
  }
  return lines;
}

type Writer = { page: PDFPage; y: number };

async function newDoc(title: string, author: string, generatedAt: Date, fonts?: PdfFonts) {
  const { regular, bold } = fonts ?? (await loadPdfFonts());
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const f = await doc.embedFont(regular, { subset: false });
  const fb = await doc.embedFont(bold, { subset: false });
  doc.setTitle(pdfSafe(title));
  doc.setAuthor(pdfSafe(author));
  doc.setCreator(PDF_PRODUCER);
  doc.setProducer(PDF_PRODUCER);
  doc.setLanguage('tr-TR');
  doc.setCreationDate(generatedAt);
  doc.setModificationDate(generatedAt);
  return { doc, f, fb };
}

function paragraph(doc: PDFDocument, w: Writer, text: string, font: PDFFont, size: number, color = INK, gap = 4): Writer {
  const [W, H] = A4;
  let { page, y } = w;
  for (const line of wrap(text, font, size, W - 2 * M)) {
    if (y < M + size) {
      page = doc.addPage(A4);
      y = H - M;
    }
    page.drawText(line, { x: M, y, size, font, color });
    y -= size + gap;
  }
  return { page, y };
}

export type BoardNoticeData = { siteName: string; generatedAt: string };

/** K7: panoya asilacak aydinlatma duyurusu. Isim, borc veya daire bilgisi icermez. */
export async function renderBoardNoticePdf(data: BoardNoticeData, fonts?: PdfFonts): Promise<Uint8Array> {
  const generated = new Date(data.generatedAt);
  const { doc, f, fb } = await newDoc('KVKK Aydınlatma Duyurusu', data.siteName, generated, fonts);
  const [W, H] = A4;
  const page = doc.addPage(A4);
  page.drawRectangle({ x: 0, y: H - 6, width: W, height: 6, color: ACCENT });
  let w: Writer = { page, y: H - M - 8 };
  w = paragraph(doc, w, data.siteName, fb, 20, INK, 8);
  w = paragraph(doc, w, BOARD_NOTICE.title, fb, 13, ACCENT, 10);
  w.page.drawLine({ start: { x: M, y: w.y + 4 }, end: { x: W - M, y: w.y + 4 }, thickness: 0.8, color: LINE });
  w.y -= 14;
  w = paragraph(doc, w, BOARD_NOTICE.intro.replace('{site}', data.siteName), f, 12, INK, 5);
  for (const s of BOARD_NOTICE.sections) {
    w.y -= 12;
    w = paragraph(doc, w, s.heading, fb, 13, INK, 6);
    w = paragraph(doc, w, s.text, f, 12, INK, 5);
  }
  w.y -= 18;
  w = paragraph(doc, w, BOARD_NOTICE.footer, f, 9.5, MUTED, 4);
  paragraph(doc, w, `Hazırlanma tarihi: ${generated.toLocaleDateString('tr-TR', { timeZone: 'Europe/Istanbul' })}`, f, 9.5, MUTED, 4);
  return doc.save({ useObjectStreams: false });
}

export type ExportSection = { heading: string; rows: { label: string; value: string }[]; empty?: string };
export type PersonalExportPdfData = { siteName: string; generatedAt: string; intro: string; sections: ExportSection[] };

/** K5: kisinin kendi verisinin sade PDF ozeti (site basina). */
export async function renderPersonalExportPdf(data: PersonalExportPdfData, fonts?: PdfFonts): Promise<Uint8Array> {
  const generated = new Date(data.generatedAt);
  const { doc, f, fb } = await newDoc('Kişisel Verilerim', data.siteName, generated, fonts);
  const [W, H] = A4;
  const first = doc.addPage(A4);
  first.drawRectangle({ x: 0, y: H - 5, width: W, height: 5, color: ACCENT });
  let w: Writer = { page: first, y: H - M - 6 };
  w = paragraph(doc, w, 'KİŞİSEL VERİLERİM', fb, 16, ACCENT, 6);
  w = paragraph(doc, w, data.siteName, fb, 12, INK, 6);
  w = paragraph(doc, w, `Oluşturma: ${generated.toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' })}`, f, 9.5, MUTED, 4);
  w.y -= 6;
  w = paragraph(doc, w, data.intro, f, 10.5, INK, 4);
  for (const s of data.sections) {
    w.y -= 12;
    w = paragraph(doc, w, s.heading, fb, 12, INK, 6);
    if (s.rows.length === 0) {
      w = paragraph(doc, w, s.empty ?? 'Kayıt yok.', f, 10, MUTED, 4);
      continue;
    }
    for (const r of s.rows) w = paragraph(doc, w, `${r.label}: ${r.value}`, f, 10, INK, 3);
  }
  return doc.save({ useObjectStreams: false });
}
