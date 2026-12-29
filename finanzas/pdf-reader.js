/**
 * pdf-reader.js — Lector local de extractos bancarios (PDF y CSV/TSV/TXT).
 * Usa pdfjs-dist@4.10.38 vendored en `./vendor/` (funciona 100% offline en navegador y en Node).
 * Extrae texto preservando coordenadas (x, y) agrupadas en líneas visuales para parsear
 * correctamente tablas con descripciones multilínea (BCP, Banco Ganadero, BNB, BMSC, etc.).
 */

let pdfjsModulePromise = null;

async function loadPdfJs() {
  if (!pdfjsModulePromise) {
    pdfjsModulePromise = import('./vendor/pdf.min.mjs').then((mod) => {
      if (mod?.GlobalWorkerOptions) {
        mod.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', import.meta.url).href;
      }
      return mod;
    });
  }
  return pdfjsModulePromise;
}

function toUint8Array(input) {
  if (input instanceof Uint8Array && !(typeof Buffer !== 'undefined' && Buffer.isBuffer(input))) {
    return input;
  }
  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  if (input instanceof ArrayBuffer) {
    return new Uint8Array(input);
  }
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  throw new Error('Formato de archivo PDF no válido.');
}

function joinLineItems(items) {
  const sorted = items.slice().sort((a, b) => a.x - b.x);
  let text = '';
  let prevEndX = null;
  for (const it of sorted) {
    const str = String(it.str || '');
    if (!str) continue;
    if (prevEndX !== null) {
      const gap = it.x - prevEndX;
      const needsSpace = gap > 1.5 && !text.endsWith(' ') && !str.startsWith(' ');
      if (needsSpace) text += ' ';
    }
    text += str;
    prevEndX = it.x + Math.max(0, Number(it.width) || 0);
  }
  return text.replace(/\s+/g, ' ').trim();
}

function groupItemsIntoLines(items) {
  const cleaned = items
    .map((it) => ({
      str: String(it.str || '').replace(/\u00A0/g, ' '),
      x: Number(it.x) || 0,
      y: Number(it.y) || 0,
      width: Number(it.width) || 0,
      height: Number(it.height) || 8,
    }))
    .filter((it) => it.str.trim().length > 0);

  cleaned.sort((a, b) => {
    if (Math.abs(b.y - a.y) > 0.5) return b.y - a.y;
    return a.x - b.x;
  });

  const rows = [];
  for (const item of cleaned) {
    const tol = Math.max(2.5, Math.min(5, (item.height || 8) * 0.45));
    let target = null;
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      if (Math.abs(item.y - rows[i].y) <= tol) {
        target = rows[i];
        break;
      }
      if (rows[i].y - item.y > tol * 2) break;
    }
    if (!target) {
      target = { y: item.y, items: [] };
      rows.push(target);
    }
    target.items.push(item);
  }

  return rows
    .map((row) => {
      row.items.sort((a, b) => a.x - b.x);
      return {
        y: row.y,
        items: row.items,
        text: joinLineItems(row.items),
      };
    })
    .filter((row) => row.text.length > 0)
    .sort((a, b) => b.y - a.y);
}

/**
 * Extrae texto y coordenadas de todas las páginas de un PDF.
 * @param {ArrayBuffer|Uint8Array|Buffer} input
 * @param {{ password?: string }} [opts]
 */
export async function extractPdfDocument(input, opts = {}) {
  const pdfjsLib = await loadPdfJs();
  const data = toUint8Array(input);
  const isBrowser = typeof window !== 'undefined';

  const loadingTask = pdfjsLib.getDocument({
    data: data.slice(),
    password: opts.password || undefined,
    isEvalSupported: false,
    useSystemFonts: true,
    verbosity: 0,
    ...(isBrowser ? {} : { disableWorker: true }),
  });

  const pdf = await loadingTask.promise;
  const pages = [];

  try {
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent({ includeMarkedContent: false });
      const rawItems = (content.items || []).map((it) => {
        const tx = Array.isArray(it.transform) ? it.transform : [1, 0, 0, 1, 0, 0];
        const height = Math.abs(it.height || tx[3] || tx[0] || 8);
        return {
          str: it.str || '',
          x: tx[4] || 0,
          y: tx[5] || 0,
          width: Math.abs(it.width || 0),
          height,
        };
      });
      const lines = groupItemsIntoLines(rawItems);
      pages.push({
        pageNumber,
        width: viewport.width,
        height: viewport.height,
        items: rawItems,
        lines,
      });
    }
  } finally {
    if (typeof pdf.destroy === 'function') await pdf.destroy();
  }

  return { numPages: pages.length, pages };
}

/**
 * Convierte un documento PDF extraído a texto plano ordenado por página y línea.
 */
export function linesToPlainText(pdfDoc) {
  if (!pdfDoc || !Array.isArray(pdfDoc.pages)) return '';
  return pdfDoc.pages
    .map((p) => p.lines.map((l) => l.text).join('\n'))
    .join('\n\n--- PÁGINA ---\n\n');
}

function decodeTextBytes(bytes) {
  try {
    const utf8 = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return utf8.replace(/^\uFEFF/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(bytes).replace(/^\uFEFF/, '');
  }
}

/**
 * Lee un archivo `File` (PDF, CSV, TSV o TXT) subido por el usuario en el navegador.
 */
export async function readStatementFile(file) {
  if (!file) throw new Error('Archivo no válido.');
  const fileName = String(file.name || 'extracto');
  const lower = fileName.toLowerCase();
  const isPdf = lower.endsWith('.pdf') || file.type === 'application/pdf';
  const arrayBuffer = await file.arrayBuffer();
  const rawBytes = new Uint8Array(arrayBuffer);

  if (isPdf) {
    const pdfDoc = await extractPdfDocument(rawBytes);
    const text = linesToPlainText(pdfDoc);
    return { fileName, fileType: 'pdf', text, pdfDoc, rawBytes };
  }

  const text = decodeTextBytes(rawBytes);
  return { fileName, fileType: 'text', text, pdfDoc: null, rawBytes };
}
