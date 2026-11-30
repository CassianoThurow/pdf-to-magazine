export type Bounds = { x: number; y: number; width: number; height: number };
export type TextSource = 'native' | 'ocr' | 'hybrid' | 'manual';
export type ReadingType = 'heading' | 'paragraph' | 'caption' | 'list' | 'quote' | 'image' | 'page-number';
export type BlockInfo = {
  id: string;
  source: TextSource;
  bounds?: Bounds;
  pageNumbers: number[];
  confidence?: number;
  fontSize?: number;
  fontName?: string;
  pendingConfirmation?: boolean;
  needsReview?: boolean;
};
export type TextBlock = BlockInfo & {
  type: ReadingType;
  text: string;
  level?: number;
  direction?: 'ltr' | 'rtl';
};
export type ReadingBlock = TextBlock
  | { type: 'title' | 'subtitle'; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'list'; items: string[]; ordered: boolean }
  | { type: 'table'; headers: string[]; rows: string[][]; caption?: string };
export type ReadingUnit = {
  pages: number[];
  blocks: TextBlock[];
  reviewed: boolean;
  edited?: boolean;
  needsReview: boolean;
  issue?: string;
};

export function publishableBlocks(unit: ReadingUnit) {
  const result: ReadingBlock[] = [];
  let indexHeader: string | undefined;
  let table: Extract<ReadingBlock, { type: 'table' }> | undefined;
  for (const block of unit.blocks.filter(block => !block.pendingConfirmation)) {
    const entry = block.type === 'list' && indexHeader && /^(.*), página (\d+)$/u.exec(block.text);
    if (entry && indexHeader) {
      if (!table) {
        table = { type: 'table', headers: [indexHeader, 'Página'], rows: [] };
        result.push(table);
      }
      table.rows.push([entry[1], entry[2]]);
      continue;
    }
    result.push(block);
    table = undefined;
    indexHeader = /^(?:sumário|índice)$/iu.test(block.text) ? 'Seção' :
      /^lista de figuras$/iu.test(block.text) ? 'Figura' :
      /^lista de (?:ilustrações|tabelas|quadros)$/iu.test(block.text) ? 'Descrição' : undefined;
  }
  return result;
}

export function readingBlockText(blocks: ReadingBlock[]): string {
  return blocks.filter(block => block.type !== 'page-number').map(block => {
    if (block.type === 'list' && 'items' in block) return block.items.join('\n');
    if (block.type === 'table') {
      return [block.caption, block.headers.join('\t'), ...block.rows.map(row => row.join('\t'))]
        .filter(line => line !== undefined).join('\n');
    }
    return 'text' in block ? block.text : '';
  }).filter(Boolean).join('\n\n');
}

export function applyExtraction(current: ReadingUnit, extracted: ReadingUnit, replaceReviewed = false): ReadingUnit {
  if (!replaceReviewed && (current.reviewed || current.edited || current.blocks.some(block => block.source === 'manual'))) return current;
  return extracted;
}

export function rangesForPages(count: number): number[][] {
  const ranges = count ? [[1]] : [];
  for (let page = 2; page <= count; page += 2) {
    ranges.push(page === count ? [page] : [page, page + 1]);
  }
  return ranges;
}

export function selectReadingContent(data: {
  pageTexts?: string[];
  spreadTexts?: Record<number, string>;
  readingBlocks?: Record<number, ReadingBlock[]>;
}, pages: number[]) {
  const index = pages[0] ?? 0;
  const text = pages.length === 2
    ? data.spreadTexts?.[index] ?? pages.map(page => data.pageTexts?.[page] ?? '').join('\n\n')
    : data.pageTexts?.[index] ?? '';
  return { text, blocks: data.readingBlocks?.[index] };
}
