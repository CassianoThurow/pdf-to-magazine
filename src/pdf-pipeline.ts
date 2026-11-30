import { getDocument, OPS, type PDFDocumentProxy, type PDFPageProxy } from 'pdfjs-dist';
import { extractNative, type Fragment } from './pdf-text';
import { createReadingUnit, nativeLines, repeatedDecorations } from './reading-order';
import { rangesForPages, type ReadingUnit } from './reading-blocks';

type Progress = (phase: 'render' | 'text' | 'ocr', first: number, last: number) => void;
type Ocr = Awaited<ReturnType<typeof import('./pdf-ocr').createOcr>>;

async function openPdf(file: File, signal: AbortSignal) {
  const bytes = await file.arrayBuffer();
  signal.throwIfAborted();
  const loading = getDocument({ data: new Uint8Array(bytes), useSystemFonts: true });
  const abort = () => { void loading.destroy().catch(() => {}); };
  signal.addEventListener('abort', abort, { once: true });
  try {
    const pdf = await loading.promise;
    return { pdf, close: async () => { signal.removeEventListener('abort', abort); await loading.destroy().catch(() => {}); } };
  } catch (error) {
    signal.removeEventListener('abort', abort);
    await loading.destroy().catch(() => {});
    signal.throwIfAborted();
    throw error;
  }
}

function canvasAt(width: number, height: number, read = false) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(width); canvas.height = Math.ceil(height);
  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: read });
  if (!context) throw Error('Canvas indisponível.');
  context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
  return { canvas, context };
}

async function render(page: PDFPageProxy, scale: number, signal: AbortSignal, glyphs?: { x: number; y: number }[]) {
  signal.throwIfAborted();
  const viewport = page.getViewport({ scale });
  const image = canvasAt(viewport.width, viewport.height);
  if (glyphs) {
    // Record baselines actually painted on the page. Invisible OCR layers
    // and glyphs rendered through paths are left alone by the visibility test.
    image.context.fillText = image.context.strokeText = (_text, x, y) => {
      const point = image.context.getTransform().transformPoint({ x, y });
      glyphs.push({ x: point.x / image.canvas.width, y: point.y / image.canvas.height });
    };
  }
  const task = page.render({ canvasContext: image.context, viewport });
  const cancel = () => task.cancel();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    await task.promise;
    signal.throwIfAborted();
    return image.canvas;
  } catch (error) {
    image.canvas.width = 0;
    signal.throwIfAborted();
    throw error;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

async function visibleFragments(page: PDFPageProxy, items: Fragment[], painted: HTMLCanvasElement, scale: number, signal: AbortSignal) {
  if (!items.some(item => /\p{L}/u.test(item.text))) return items;
  const { fnArray } = await page.getOperatorList();
  const firstText = fnArray.indexOf(OPS.showText);
  if (firstText < 0 || fnArray.lastIndexOf(OPS.paintImageXObject) <= firstText) return items;
  const baselines: { x: number; y: number }[] = [];
  const withoutText = await render(page, scale, signal, baselines);
  try {
    if (!baselines.length) return items;
    const { width, height } = painted;
    const original = painted.getContext('2d')!.getImageData(0, 0, width, height).data;
    const background = withoutText.getContext('2d')!.getImageData(0, 0, width, height).data;
    return items.filter(({ bounds: b, text }) => {
      if (!text.trim() || !baselines.some(p => p.x >= b.x - 1 / width && p.x <= b.x + b.width &&
          p.y >= b.y && p.y <= b.y + b.height + 1 / height)) return true;
      const endX = Math.min(width, Math.ceil((b.x + b.width) * width) + 1);
      const endY = Math.min(height, Math.ceil((b.y + b.height) * height) + 1);
      for (let y = Math.max(0, Math.floor(b.y * height) - 1); y < endY; y++) {
        for (let x = Math.max(0, Math.floor(b.x * width) - 1); x < endX; x++) {
          const i = (y * width + x) * 4;
          if (original[i] !== background[i] || original[i+1] !== background[i+1] || original[i+2] !== background[i+2]) return true;
        }
      }
      return false;
    });
  } finally { withoutText.width = 0; }
}

export function createTextExtractor(pdf: PDFDocumentProxy, signal: AbortSignal, progress: Progress, initialDecorations = new Set<string>()) {
  let engine: Promise<Ocr> | undefined;
  const nativeByPage = new Map<number, Fragment[]>();
  const nativeFailures=new Set<number>();
  let repeated=initialDecorations;
  return {
    async readPage(page: PDFPageProxy) {
      if (!nativeByPage.has(page.pageNumber)) {
        nativeByPage.set(page.pageNumber, await extractNative(page).catch(() => {
          nativeFailures.add(page.pageNumber);
          return [];
        }));
      }
      return nativeByPage.get(page.pageNumber)!;
    },
    async scanDocument() {
      for (let number=1;number<=pdf.numPages;number++) {
        signal.throwIfAborted();
        progress('text', number, number);
        const page=await pdf.getPage(number);
        await this.readPage(page);
        page.cleanup();
      }
      repeated=repeatedDecorations([...nativeByPage.values()]);
      return repeated;
    },
    async readUnit(pages: number[]) {
      const first = pages[0], last = pages.at(-1)!;
      progress('text', first, last);
      const sheets = await Promise.all(pages.map(number => pdf.getPage(number)));
      const raw = await Promise.all(sheets.map(page => this.readPage(page)));
      const viewports = sheets.map(page => page.getViewport({ scale: 1 }));
      const width = 1100;
      const heights = viewports.map(view => Math.ceil(width * view.height / view.width));
      const composite = canvasAt(width * pages.length, Math.max(...heights), true);
      const positionedFragments = () => raw.flatMap((items, index) => items.map(item => {
          const ratio = heights[index] / composite.canvas.height;
          return { ...item, size: item.size * ratio, bounds: {
            ...item.bounds, x: item.bounds.x + index, y: item.bounds.y * ratio, height: item.bounds.height * ratio,
          } };
        }));
      const groupByPage = (native: Fragment[]) => pages.flatMap(number => nativeLines(native.filter(item => item.page === number)));
      let nativeGrouped: ReturnType<typeof nativeLines> | undefined;
      const nativeIssue=pages.some(page=>nativeFailures.has(page)) ? 'Texto nativo indisponível em parte do trecho.' : undefined;
      try {
        for (const [i, page] of sheets.entries()) {
          const sheet = await render(page, width / viewports[i].width, signal);
          raw[i] = await visibleFragments(page, raw[i], sheet, width / viewports[i].width, signal);
          composite.context.drawImage(sheet, i * width, 0, width, heights[i]);
          sheet.width = 0;
          page.cleanup();
        }
        const native = positionedFragments();
        nativeGrouped = groupByPage(native);
        const { createOcr, prepareOcr } = await import('./pdf-ocr');
        if (!prepareOcr(composite, native, pages.length)) return createReadingUnit(pages, nativeGrouped, [], nativeIssue, repeated);
        progress('ocr', first, last);
        engine ??= createOcr(signal);
        const scanned = await (await engine).recognize(composite.canvas, pages, nativeGrouped.length > 5, nativeGrouped);
        return createReadingUnit(pages, nativeGrouped, scanned, nativeIssue, repeated);
      } catch (error) {
        signal.throwIfAborted();
        return createReadingUnit(pages, nativeGrouped ?? groupByPage(positionedFragments()), [], error instanceof Error ? error.message : 'Falha no OCR.', repeated);
      } finally {
        composite.canvas.width = 0;
      }
    },
    async close() { await engine?.then(value => value.close()).catch(() => {}); },
  };
}

export async function importMagazine(file: File, quality: number, signal: AbortSignal, progress: Progress) {
  const document = await openPdf(file, signal);
  const { pdf } = document;
  const extractor = createTextExtractor(pdf, signal, progress);
  try {
    if (pdf.numPages > 150) throw Error('Limite de 150 páginas por arquivo.');
    const cover = (await pdf.getPage(1)).getViewport({ scale: 1 });
    const decorations = await extractor.scanDocument();
    const pages: Blob[] = [];
    const units: Record<number, ReadingUnit> = {};
    for (const range of rangesForPages(pdf.numPages)) {
      for (const number of range) {
        progress('render', number, pdf.numPages);
        const page = await pdf.getPage(number);
        const view = page.getViewport({ scale: 1 });
        const image = await render(page, Math.min(quality, 2400 / Math.max(view.width, view.height)), signal);
        try {
          const blob = await new Promise<Blob>((resolve, reject) => {
            image.toBlob(value => value ? resolve(value) : reject(Error('Falha ao gerar a imagem.')), 'image/webp', .84);
          });
          pages.push(blob);
        } finally {
          image.width = 0;
        }
      }
      const unit = await extractor.readUnit(range);
      units[range[0] - 1] = unit;
    }
    signal.throwIfAborted();
    return { pages, units, decorations, width: cover.width, height: cover.height };
  } finally {
    await extractor.close();
    await document.close();
  }
}

export async function reprocessRange(file: File, pages: number[], signal: AbortSignal, progress: Progress, decorations?: Set<string>) {
  const document = await openPdf(file, signal);
  const extractor = createTextExtractor(document.pdf, signal, progress, decorations);
  try {
    return await extractor.readUnit(pages);
  } finally {
    await extractor.close();
    await document.close();
  }
}
