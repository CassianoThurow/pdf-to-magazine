import { createWorker, OEM, PSM, type Worker } from 'tesseract.js';
import workerPath from 'tesseract.js/dist/worker.min.js?url';
import corePath from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url';
import modelPath from '@tesseract.js-data/por/4.0.0_best_int/por.traineddata.gz?url';
import { labelGap, numericLabel, type Fragment } from './pdf-text';

type Raster = { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D };
type OcrLine = { text: string; confidence: number; bbox: { x0: number; x1: number; y0: number; y1: number } };

function raster(width: number, height: number): Raster {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw Error('Canvas de OCR indisponível.');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  return { canvas, context };
}

function downsample(source: HTMLCanvasElement, scale: number): Raster {
  const result = raster(Math.round(source.width * scale), Math.round(source.height * scale));
  result.context.drawImage(source, 0, 0, result.canvas.width, result.canvas.height);
  return result;
}

function inkMask(context: CanvasRenderingContext2D, color: 'red' | 'white', level: number) {
  const mask = context.getImageData(0, 0, context.canvas.width, context.canvas.height);
  const pixels = mask.data;
  let count = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    const ink = color === 'red' ? r > 55 && r - Math.max(g, b) > level : Math.min(r, g, b) > level;
    if (ink) count++;
    pixels[i] = pixels[i + 1] = pixels[i + 2] = ink ? 0 : 255;
  }
  const coverage = count / (mask.width * mask.height);
  return coverage >= .0015 && coverage < .73 ? mask : undefined;
}

// Use the whole spread on artwork-only pages and retain only uncovered visual
// regions when native words are present. Poor native glyphs remain scannable.
export function prepareOcr(raster: Raster, native: Fragment[], slots: number) {
  const { canvas, context } = raster;
  const masked = native.filter(item => item.type !== 'image' && /\p{L}/u.test(item.text) && !item.text.includes('\ufffd'));
  const pageWidth = canvas.width / slots;
  const preview = context.getImageData(0, 0, canvas.width, canvas.height);
  const stepX = 9, stepY = 12;
  const columns = Math.ceil(canvas.width / stepX), rows = Math.ceil(canvas.height / stepY);
  const covered = new Uint8Array(columns * rows);
  for (const { bounds } of masked) {
    const left = Math.max(0, Math.floor((bounds.x - .012) * pageWidth / stepX));
    const right = Math.min(columns, Math.ceil((bounds.x + bounds.width + .012) * pageWidth / stepX));
    const top = Math.max(0, Math.floor((bounds.y - .01) * canvas.height / stepY));
    const bottom = Math.min(rows, Math.ceil((bounds.y + bounds.height + .01) * canvas.height / stepY));
    for (let row = top; row < bottom; row++) covered.fill(1, row * columns + left, row * columns + right);
  }
  let edges = 0, available = 0;
  for (let y = 0; (y * stepY + 5) < canvas.height - 5; y++) {
    for (let x = 0; (x * stepX + 5) < canvas.width - 5; x++) {
      if (covered[y * columns + x]) continue;
      const index = ((y * stepY + 5) * canvas.width + x * stepX + 5) * 4;
      available++;
      for (let channel = 0; channel < 3; channel++) {
        if (Math.abs(preview.data[index + channel] - preview.data[index + 12 + channel]) > 42 ||
          Math.abs(preview.data[index + channel] - preview.data[index + canvas.width * 12 + channel]) > 42) {
          edges++;
          break;
        }
      }
    }
  }
  if (edges < Math.max(8, available * .0012)) return false;
  context.fillStyle = '#c2c2c2';
  for (const { bounds: b } of masked) {
    context.fillRect(b.x * pageWidth - 2, b.y * canvas.height - 2, b.width * pageWidth + 4, b.height * canvas.height + 4);
  }
  return true;
}

export async function createOcr(signal: AbortSignal) {
  signal.throwIfAborted();
  let worker: Worker | undefined;
  let rejectInitialization: (error: unknown) => void = () => {};
  const initializationError = new Promise<never>((_, reject) => { rejectInitialization = reject; });
  const abort = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => {
      void worker?.terminate();
      reject(signal.reason);
    }, { once: true });
  });
  const startup = createWorker('por', OEM.LSTM_ONLY, {
    workerPath, corePath, langPath: modelPath.slice(0, modelPath.lastIndexOf('/')), cacheMethod: 'none',
    errorHandler: rejectInitialization,
  }).then(async instance => {
    if (signal.aborted) { await instance.terminate(); signal.throwIfAborted(); }
    return instance;
  });
  worker = await Promise.race([startup, initializationError, abort]);
  const engine = worker;
  const read = async (canvas: HTMLCanvasElement, mode: PSM, dpi = '0') => {
    signal.throwIfAborted();
    await Promise.race([engine.setParameters({ tessedit_pageseg_mode: mode, user_defined_dpi: dpi }), abort]);
    return (await Promise.race([engine.recognize(canvas, {}, { blocks: true }), abort])).data;
  };

  return {
    async recognize(canvas: HTMLCanvasElement, pages: number[], mixed: boolean, native: Fragment[] = []): Promise<Fragment[]> {
      const normalized = (line: OcrLine, width: number, height: number, offsetY = 0, offsetX = 0): Fragment => ({
        page: pages[0], source: 'ocr', text: line.text.trim(), angle: 0, size: (line.bbox.y1 - line.bbox.y0) / height,
        confidence: line.confidence, bounds: {
          x: (line.bbox.x0 + offsetX) / width * pages.length, y: (line.bbox.y0 + offsetY) / height,
          width: (line.bbox.x1 - line.bbox.x0) / width * pages.length, height: (line.bbox.y1 - line.bbox.y0) / height,
        },
      });
      const gather = (data: Awaited<ReturnType<typeof read>>, width: number, height: number, threshold: number) =>
        (data.blocks ?? []).flatMap(block => block.paragraphs.flatMap(paragraph => paragraph.lines))
          .filter(line => line.confidence >= threshold && /[\p{L}\d]/u.test(line.text))
          .map(line => normalized(line, width, height));
      const targets: HTMLCanvasElement[] = [];
      const scaled = (amount: number) => {
        const image = downsample(canvas, amount);
        targets.push(image.canvas);
        return image;
      };
      try {
        const half = scaled(.5);
        const red = inkMask(half.context, 'red', 30);
        const white = inkMask(half.context, 'white', 220);
        let lines: Fragment[] = [];
        if (red) {
          half.context.putImageData(red, 0, 0);
          const result = await read(half.canvas, PSM.SPARSE_TEXT);
          lines = gather(result, red.width, red.height, 51);
        }
        if (white) {
          half.context.putImageData(white, 0, 0);
          const result = await read(half.canvas, PSM.SPARSE_TEXT);
          lines.push(...gather(result, white.width, white.height, 79));
        }

        // Large glyphs can be rejected by regular page segmentation. Find
        // wide ink bands, crop with padding and read each as a continuous line.
        const quarter = scaled(.25);
        const mask = inkMask(quarter.context, red ? 'red' : 'white', red ? 30 : 180);
        if (mask) {
          const { width, height, data } = mask;
          const ink = (x: number, y: number) => data[(y * width + x) * 4] === 0;
          const bands: [number, number][] = [];
          let start = -1;
          for (let y = 0; y <= height; y++) {
            let density = 0;
            if (y < height) for (let x = 0; x < width; x++) if (ink(x, y)) density++;
            if (density >= width * .3) { if (start < 0) start = y; }
            else if (start >= 0) {
              if (y - start >= height * .13) bands.push([start, y]);
              start = -1;
            }
          }
          const fromSymbols = (line: { words: { text: string; symbols: { text: string; bbox: {x0:number;x1:number} }[] }[]; bbox: { y0:number;y1:number } }) => {
            return line.words.map(word => {
              if (word.symbols.length < 6 || !/^\p{Lu}+$/u.test(word.text)) return word.text;
              const gaps = word.symbols.slice(1).map((symbol, i) => symbol.bbox.x0 - word.symbols[i].bbox.x1);
              const positive = gaps.filter(gap => gap > 0).sort((a,b)=>a-b);
              const median = positive[Math.floor((positive.length - 1) / 2)] ?? 0;
              const threshold = Math.max(median * 2.4, (line.bbox.y1-line.bbox.y0) * .13);
              return word.symbols.map((symbol,index) => index >= 2 && index <= word.symbols.length-2 &&
                gaps[index-1]>=threshold ? ' '+symbol.text : symbol.text).join('');
            }).join(' ');
          };
          const readCrop = async (left: number, top: number, endX: number, endY: number, mode: PSM, fixSpaces = false, sourceMask = mask) => {
            if (endX <= left || endY <= top) return [];
            const cropped = raster(endX - left + 24, endY - top + 24);
            targets.push(cropped.canvas);
            cropped.context.putImageData(sourceMask, 12 - left, 12 - top, left, top, endX - left, endY - top);
            const data = await read(cropped.canvas, mode, '300');
            return (data.blocks ?? []).flatMap(block => block.paragraphs.flatMap(paragraph => paragraph.lines))
              .filter(line => line.confidence >= 55 && /[\p{L}\d]/u.test(line.text))
              .map(line => normalized(fixSpaces ? { ...line, text: fromSymbols(line) || line.text } : line, width, height, top - 12, left - 12));
          };
          for (const [i, [top, bottom]] of bands.entries()) {
            let end = width;
            if (!red && i === 0 && bands.length === 2) {
              let last = 0;
              for (let x = 0; x < width; x++) {
                let count = 0;
                for (let y = top; y < bottom; y++) if (ink(x, y)) count++;
                if (count > (bottom - top) * .74) last = x + 1;
              }
              if (last > width * .5 && last < width * .9) {
                end = last;
                const sidebar: [number,number][]=[];
                let sideStart=-1;
                for(let y=top;y<=bottom;y++){
                  let count=0;
                  if(y<bottom)for(let x=end;x<width;x++)if(ink(x,y))count++;
                  if(count>=(width-end)*.095){if(sideStart<0)sideStart=y;}
                  else if(sideStart>=0){
                    if(y-sideStart>=(bottom-top)*.085)sidebar.push([sideStart,y]);
                    sideStart=-1;
                  }
                }
                let alternateMask: ImageData|undefined;
                for(const [sideTop,sideBottom] of sidebar){
                  const startY = Math.max(top, sideTop-3);
                  const endY = Math.min(height, sideBottom+3);
                  let row=await readCrop(end,startY,width,endY,PSM.SINGLE_LINE,true);
                  if(!row.length){
                    alternateMask??=inkMask(quarter.context,'white',155);
                    if(alternateMask) row=await readCrop(end,Math.max(top,startY-3),width,
                      Math.min(bottom+3,endY+3),PSM.SINGLE_LINE,true,alternateMask);
                  }
                  lines.push(...row);
                }
                const topOfText=sidebar[0]?.[0]??bottom;
                if(topOfText-top>(bottom-top)*.18){
                  let furthest=end;
                  for(let x=end;x<width;x++)for(let y=top;y<topOfText-4;y++)if(ink(x,y))furthest=Math.max(x,furthest);
                  const numerals=await readCrop(end,Math.max(0,top-3),Math.min(width,furthest+4),topOfText-4,PSM.SINGLE_LINE);
                  lines.push(...numerals.filter(line=>/^\d+(?:\.\d+)+$/.test(line.text.trim())));
                }
              }
            }
            const from = Math.max(bands[i - 1]?.[1] ?? 0, top - (red ? 18 : 4));
            const to = Math.min(bands[i + 1]?.[0] ?? height, bottom + (red ? 24 : 5));
            lines.push(...await readCrop(0, from, end, to, PSM.RAW_LINE));
          }
        }

        // A color accent may yield a caption while the headline uses another ink.
        if (!lines.some(line => line.size > .12 && /\p{L}{3}/u.test(line.text))) {
          const result = await read(canvas, mixed ? PSM.SPARSE_TEXT : PSM.AUTO);
          lines.push(...gather(result, canvas.width, canvas.height, mixed ? 78 : 57));
        }
        // Facing pages can have independent headings. A spread-wide pass often
        // interleaves their words or recognizes only one side.
        if (!mixed && pages.length === 2) {
          const width = canvas.width / 2;
          for (let index = 0; index < pages.length; index++) {
            const sheet = raster(width, canvas.height);
            try {
              sheet.context.drawImage(canvas, -index * width, 0);
              const data = await read(sheet.canvas, PSM.SPARSE_TEXT);
              const local = gather(data, width, canvas.height, 75);
              for (const line of local) {
                line.bounds.x = index + line.bounds.x / 2;
                line.bounds.width /= 2;
                lines.push(line);
              }
            } finally { sheet.canvas.width = 0; }
          }
        }
        if (!lines.length && !mixed) {
          // Contrast and scale can hide oversized dark lettering from automatic
          // segmentation even on a page with no native glyphs.
          const contrast = scaled(.5);
          const dark = contrast.context.getImageData(0, 0, contrast.canvas.width, contrast.canvas.height);
          let ink = 0;
          for (let i = 0; i < dark.data.length; i += 4) {
            const on = Math.max(dark.data[i], dark.data[i + 1], dark.data[i + 2]) < 132;
            if (on) ink++;
            dark.data[i] = dark.data[i + 1] = dark.data[i + 2] = on ? 0 : 255;
          }
          const coverage = ink / (dark.width * dark.height);
          if (coverage > .002 && coverage < .40) contrast.context.putImageData(dark, 0, 0);
          const fallback = await read(contrast.canvas, PSM.SINGLE_BLOCK, '300');
          lines.push(...gather(fallback, contrast.canvas.width, contrast.canvas.height, 66));
        }

        if (!lines.length) {
          // A document may keep a sideways label as artwork without native text.
          const source = scaled(.5).canvas;
          for (const clockwise of [true, false]) {
            const rotated = raster(source.height, source.width);
            targets.push(rotated.canvas);
            if (clockwise) rotated.context.setTransform(0, 1, -1, 0, source.height, 0);
            else rotated.context.setTransform(0, -1, 1, 0, 0, source.width);
            rotated.context.drawImage(source, 0, 0);
            const data = await read(rotated.canvas, PSM.SPARSE_TEXT);
            for (const block of data.blocks ?? []) for (const paragraph of block.paragraphs) for (const line of paragraph.lines) {
              if (line.confidence < 84 || !/\p{L}{5,}/u.test(line.text)) continue;
              const { x0, x1, y0, y1 } = line.bbox;
              const x = clockwise ? y0 : source.width - y1;
              const y = clockwise ? source.height - x1 : x0;
              lines.push({
                ...normalized({ ...line, bbox: { x0: x, y0: y, x1: x + y1 - y0, y1: y + x1 - x0 } }, source.width, source.height),
                size: (y1 - y0) / source.height,
                angle: clockwise ? -Math.PI / 2 : Math.PI / 2,
              });
            }
            if (lines.length) break;
          }
        }
        // Check short numeric results on their own crop. Keep the full alphabet
        // so symbols, units and letter/digit disagreements remain visible.
        const neighbors = [...native, ...lines];
        const candidates = lines.filter(line => numericLabel(line.text) && neighbors.some(text => Number.isFinite(labelGap(line, text))));
        for (const line of candidates.slice(0, 24)) {
          const b = line.bounds;
          const scaleX = canvas.width / pages.length;
          const w = Math.ceil(b.width * scaleX), h = Math.ceil(b.height * canvas.height);
          if (!w || !h || w > h * 18) continue;
          const pad = Math.max(3, Math.round(h * .12));
          const crop = raster(w + 2 * pad, h + 2 * pad);
          try {
            crop.context.drawImage(canvas, Math.round(b.x * scaleX) - pad, Math.round(b.y * canvas.height) - pad,
              crop.canvas.width, crop.canvas.height, 0, 0, crop.canvas.width, crop.canvas.height);
            const detail = await read(crop.canvas, PSM.SINGLE_LINE, '300');
            const token = detail.text.trim().normalize('NFC');
            line.verifiedLabel = token === line.text && Math.min(detail.confidence, line.confidence ?? 0) >= 85;
          } finally { crop.canvas.width = 0; }
        }
        return lines.sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0));
      } finally {
        targets.forEach(target => { target.width = 0; target.height = 0; });
      }
    },
    close: () => engine.terminate(),
  };
}
