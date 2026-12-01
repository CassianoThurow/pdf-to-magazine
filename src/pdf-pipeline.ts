import { getDocument, type PDFPageProxy } from 'pdfjs-dist';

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

function canvasAt(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(width); canvas.height = Math.ceil(height);
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw Error('Canvas indisponível.');
  context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
  return { canvas, context };
}

async function render(page: PDFPageProxy, scale: number, signal: AbortSignal) {
  signal.throwIfAborted();
  const viewport = page.getViewport({ scale });
  const image = canvasAt(viewport.width, viewport.height);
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

export async function importMagazine(file: File, quality: number, signal: AbortSignal, progress: (page: number, total: number) => void) {
  const document = await openPdf(file, signal);
  const { pdf } = document;
  try {
    if (pdf.numPages > 150) throw Error('Limite de 150 páginas por arquivo.');
    const cover = (await pdf.getPage(1)).getViewport({ scale: 1 });
    const pages: Blob[] = [];
    for (let number = 1; number <= pdf.numPages; number++) {
      progress(number, pdf.numPages);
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
    signal.throwIfAborted();
    return { pages, width: cover.width, height: cover.height };
  } finally {
    await document.close();
  }
}
