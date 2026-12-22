import { fileURLToPath } from 'node:url';
import { extractPdfPages } from './pdf.ts';

/**
 * Text of every page, read by pdf.js. The small reader in `pdf.ts` handles simple files, but it drops lines from
 * documents laid out in design software, and a handbook with lines missing looks exactly like one that never said them.
 */
export async function readPdfPages(bytes: Uint8Array, signal?: AbortSignal): Promise<string[]> {
  signal?.throwIfAborted();
  const globals = globalThis as unknown as Record<string, unknown>;
  if (!globals['DOMMatrix']) {
    const canvas = await import('@napi-rs/canvas');
    globals['DOMMatrix'] ??= canvas.DOMMatrix;
    globals['ImageData'] ??= canvas.ImageData;
    globals['Path2D'] ??= canvas.Path2D;
  }
  const pdf = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const root = new URL('../../', import.meta.resolve('pdfjs-dist/legacy/build/pdf.mjs'));
  const task = pdf.getDocument({
    data: new Uint8Array(bytes), verbosity: pdf.VerbosityLevel.ERRORS, useSystemFonts: false,
    // Character maps ship with the package, so reading a document never fetches anything.
    cMapUrl: fileURLToPath(new URL('cmaps/', root)), cMapPacked: true, standardFontDataUrl: fileURLToPath(new URL('standard_fonts/', root)),
  });
  const abort = () => void task.destroy();
  signal?.addEventListener('abort', abort, { once: true });
  try {
    const document = await task.promise;
    const pages: string[] = [];
    for (let n = 1; n <= document.numPages; n++) {
      signal?.throwIfAborted();
      const page = await document.getPage(n);
      const { items } = await page.getTextContent();
      pages.push(layout(items as unknown as Item[]));
      page.cleanup();
    }
    return rejoined(pages.every(Boolean) ? pages : filled(pages, bytes));
  } catch (error) {
    signal?.throwIfAborted();
    if ((error as Error).name === 'PasswordException') throw new Error('Encrypted PDFs are not supported; remove the password and re-upload');
    // A damaged file that pdf.js refuses may still hold text the simple reader can find.
    return extractPdfPages(bytes);
  } finally {
    signal?.removeEventListener('abort', abort);
    await task.destroy();
  }
}

/**
 * pdf.js drops the soft hyphen where a line breaks inside a word, which leaves “bene” above “fits”. The halves are joined
 * only when the document uses the whole word elsewhere and at least one half never stands alone in it.
 */
function rejoined(pages: string[]): string[] {
  const words = new Set<string>();
  for (const page of pages) for (const line of page.split('\n')) for (const word of line.split(/\s+/).slice(1, -1)) words.add(word.toLowerCase().replace(/[^\p{L}]+$|^[^\p{L}]+/gu, ''));
  return pages.map((page) => page.replace(/(?<![\p{L}\p{N}’'-])(\p{L}{2,})\n(\p{Ll}{2,})(\S*)[ \t]?/gu, (both, a: string, b: string, rest: string) => {
    const [first, second] = [a.toLowerCase(), b];
    return words.has(first + second) && !(words.has(first) && words.has(second)) ? `${a}${b}${rest}\n` : both;
  }));
}

/** A few unusual fonts are empty to pdf.js and readable to the simple reader. A scanned page stays empty in both. */
function filled(pages: string[], bytes: Uint8Array): string[] {
  try {
    const simple = extractPdfPages(bytes);
    return simple.length === pages.length ? pages.map((page, i) => page || simple[i]!) : pages;
  } catch {
    return pages;
  }
}

interface Item { str?: string; transform?: number[]; height?: number; hasEOL?: boolean }

/** Joins the runs of a page into lines, with a blank line where the page leaves extra space. */
function layout(items: Item[]): string {
  const lines: { text: string; y: number | undefined; height: number }[] = [];
  let text = '';
  let y: number | undefined;
  let height = 0;
  const end = () => {
    const line = text.replace(/[\u0000-\u0008\u000b-\u001f\u00ad]/g, '').replace(/\s+/g, ' ').trim();
    if (line) lines.push({ text: line, y, height });
    text = '';
    y = undefined;
    height = 0;
  };
  for (const item of items) {
    if (typeof item.str !== 'string') continue;
    text += item.str;
    if (item.str.trim()) {
      y ??= item.transform?.[5];
      height = Math.max(height, item.height ?? 0);
    }
    if (item.hasEOL) end();
  }
  end();
  // Handbooks set their paragraphs apart by a little space, so a gap is compared with the page's own line spacing.
  const gaps = lines.map((line, i) => (i && line.y !== undefined && lines[i - 1]!.y !== undefined ? lines[i - 1]!.y! - line.y : 0));
  const usual = gaps.filter((g, i) => g > 0 && g < Math.max(lines[i]!.height, 1) * 3).sort((a, b) => a - b);
  const spacing = usual[Math.floor((usual.length - 1) / 2)] ?? 0;
  return lines.map((line, i) => `${i ? (spacing && gaps[i]! > spacing * 1.25 ? '\n\n' : '\n') : ''}${line.text}`).join('');
}
