import type { Bounds, ReadingUnit, TextBlock } from './reading-blocks';
import { labelGap, numericLabel, type Fragment } from './pdf-text.ts';

type Line = Fragment & { pages: number[] };
const right = (box: Bounds) => box.x + box.width;
const bottom = (box: Bounds) => box.y + box.height;
const center = (box: Bounds) => box.y + box.height / 2;
const clean = (text: string) => text.normalize('NFC').trim().replace(/[\t ]+/g, ' ');
const comparable = (text: string) => text.toLocaleLowerCase('pt-BR').replace(/[^\p{L}\d]/gu, '');
const union = (a: Bounds, b: Bounds): Bounds => {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(right(a), right(b)) - x, height: Math.max(bottom(a), bottom(b)) - y };
};
const horizontal = (fragment: Fragment) => Math.abs(Math.sin(fragment.angle)) < .3;
const sameRow = (a: Fragment, b: Fragment) => horizontal(a) && horizontal(b) &&
  Math.abs(center(a.bounds) - center(b.bounds)) < Math.min(a.size, b.size) * .62;

function appendLine(a: Line, b: Line, join: string): Line {
  return { ...a, text: a.text + join + b.text, bounds: union(a.bounds, b.bounds),
    pages: [...new Set([...a.pages, ...b.pages])], font: a.font === b.font ? a.font : undefined,
    confidence: a.confidence === undefined ? b.confidence : b.confidence === undefined ? a.confidence : Math.min(a.confidence, b.confidence),
    source: a.source === b.source ? a.source : 'hybrid', eol: b.eol };
}

export function nativeLines(source: Fragment[]): Line[] {
  const lines: Line[] = [];
  for (const fragment of source) {
    const previous = lines.at(-1);
    const gap = previous ? fragment.bounds.x - right(previous.bounds) : 0;
    const reverseGap = previous ? previous.bounds.x - right(fragment.bounds) : 0;
    const tagged = !!previous?.paragraphId && previous.paragraphId === fragment.paragraphId;
    const justifiedGap = previous && !previous.eol && /\s$/u.test(previous.text) &&
      gap >= Math.max(.014, fragment.size * 1.5) && gap <= fragment.size * 4 && (tagged || source.some(neighbor =>
        !neighbor.paragraphId && neighbor.page === fragment.page && Math.abs(neighbor.size - fragment.size) < fragment.size * .2 &&
        Math.abs(neighbor.bounds.y - fragment.bounds.y) < fragment.size * 2.5 &&
        neighbor.bounds.width > right(fragment.bounds) - previous.bounds.x - fragment.size * .5 &&
        Math.abs(neighbor.bounds.x - previous.bounds.x) < fragment.size * .5 &&
        Math.abs(right(neighbor.bounds) - right(fragment.bounds)) < fragment.size * .5));
    if (previous && previous.type !== 'image' && fragment.type !== 'image' && previous.paragraphId === fragment.paragraphId &&
      !previous.eol && sameRow(previous, fragment) &&
      Math.abs(fragment.size - previous.size) <= previous.size * .3 &&
      (Math.abs(fragment.direction === 'rtl' ? reverseGap : gap) < Math.max(.014, previous.size * 1.5) || justifiedGap)) {
      const space = (fragment.direction === 'rtl' ? reverseGap : gap) > previous.size * .12 &&
        !/\s$/.test(previous.text) && !/^[\s.,;:!?)]/.test(fragment.text);
      lines[lines.length - 1] = appendLine(previous, { ...fragment, pages: [fragment.page] }, space ? ' ' : '');
    } else if (fragment.text.trim()) lines.push({ ...fragment, pages: [fragment.page] });
  }
  // Recover tracking only on a whole line of small glyph clusters with an
  // explicit discretionary break, before joining it to the rest of a paragraph.
  for (const line of lines) {
    if (/^(?:\p{Ll} ){4,}(?:\p{Ll}{1,3} ){0,3}\p{Ll}{1,3} *\u00ad$/u.test(line.text)) {
      line.text = line.text.replaceAll(' ', '');
    }
  }
  return lines;
}

function overlap(a: Bounds, b: Bounds) {
  const area = Math.max(0, Math.min(right(a), right(b)) - Math.max(a.x, b.x)) *
    Math.max(0, Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y));
  return area / Math.max(.000001, Math.min(a.width * a.height, b.width * b.height));
}

function mergeNativeAndOcr(native: Line[], scanned: Line[]) {
  const merged = native.filter(line => !line.text.includes('\ufffd') ||
    !scanned.some(other => overlap(line.bounds, other.bounds) > .5 && (other.confidence ?? 0) >= 65));
  for (const line of scanned) {
    const key = comparable(line.text);
    if (!key) continue;
    const duplicate = merged.some(previous => {
      const common = overlap(line.bounds, previous.bounds);
      if (common < .35) return false;
      const prior = comparable(previous.text);
      return common > .85 || key.includes(prior) || prior.includes(key);
    });
    if (!duplicate) merged.push(line);
  }
  return merged;
}

function joinAcrossGutter(lines: Line[]) {
  const consumed = new Set<Line>();
  const stitched: Line[] = [];
  for (const left of lines) {
    if (consumed.has(left) || left.bounds.x >= 1 || right(left.bounds) < 1 - left.size * .42 ||
      right(left.bounds) > 1.06 || !horizontal(left)) continue;
    const partner = lines.find(candidate => !consumed.has(candidate) && candidate.bounds.x >= 1 &&
      candidate.bounds.x <= 1 + left.size * .75 && sameRow(left, candidate) &&
      Math.abs(left.size - candidate.size) < left.size * .25);
    if (!partner) continue;
    consumed.add(left); consumed.add(partner);
    const gap = partner.bounds.x - right(left.bounds);
    const join = gap < left.size * .13 && !/\s$/.test(left.text) && !/^\s/.test(partner.text) ? '' : ' ';
    stitched.push(comparable(left.text) === comparable(partner.text)
      ? { ...left, bounds: union(left.bounds, partner.bounds), pages: [...left.pages, ...partner.pages] }
      : appendLine(left, partner, /^[.,;:!?)]/.test(partner.text) ? '' : join));
  }
  return [...lines.filter(line => !consumed.has(line)), ...stitched];
}

function isFolio(line: Line) {
  return line.pages.includes(Number(line.text.trim())) && /^\d+$/.test(line.text.trim()) &&
    (line.bounds.y > .87 || bottom(line.bounds) < .09) && line.size < .035;
}

function groupRows(lines: Line[]) {
  const rows: Line[][] = [];
  for (const line of [...lines].sort((a, b) => center(a.bounds) - center(b.bounds))) {
    const row = rows.find(group => sameRow(group[0], line) && Math.abs(group[0].size-line.size) <= Math.max(group[0].size,line.size)*.4);
    if (row) row.push(line); else rows.push([line]);
  }
  return rows.map(row => row.sort((a, b) => a.bounds.x - b.bounds.x).reduce((a, b) => appendLine(a, b, ' ')));
}

function orderedColumns(lines: Line[], page: number): Line[] {
  if (lines.every(line => line.paragraphId && line.order !== undefined)) {
    return [...lines].sort((a, b) => a.order! - b.order!);
  }
  if (lines.length === 2) {
    const [left, rightColumn] = [...lines].sort((a, b) => a.bounds.x - b.bounds.x);
    if (right(left.bounds) + .015 <= rightColumn.bounds.x &&
        Math.min(bottom(left.bounds), bottom(rightColumn.bounds)) > Math.max(left.bounds.y, rightColumn.bounds.y)) {
      return [left, rightColumn];
    }
  }
  if (lines.length < 3) return [...lines].sort((a, b) => a.bounds.y - b.bounds.y);
  const middle = page;
  const left = lines.filter(line => right(line.bounds) <= middle - .018);
  const rightColumn = lines.filter(line => line.bounds.x >= middle + .018);
  if (left.length < 2 || rightColumn.length < 2 ||
      Math.min(Math.max(...left.map(line => bottom(line.bounds))), Math.max(...rightColumn.map(line => bottom(line.bounds)))) <=
      Math.max(Math.min(...left.map(line => line.bounds.y)), Math.min(...rightColumn.map(line => line.bounds.y)))) {
    return [...lines].sort((a, b) => a.bounds.y - b.bounds.y || a.bounds.x - b.bounds.x);
  }
  const remaining = lines.filter(line => !left.includes(line) && !rightColumn.includes(line))
    .sort((a, b) => a.bounds.y - b.bounds.y);
  const output: Line[] = [];
  const flush = (before: number) => {
    for (const column of [left, rightColumn]) {
      column.sort((a, b) => a.bounds.y - b.bounds.y);
      while (column.length && column[0].bounds.y < before) output.push(column.shift()!);
    }
  };
  for (const divider of remaining) { flush(divider.bounds.y); output.push(divider); }
  flush(Infinity);
  return output;
}

function mergeLineBreak(before: string, after: string) {
  const tail = before.trimEnd();
  const head = after.trimStart();
  if (tail.endsWith('\u00ad')) {
    const stem = tail.slice(0, -1).trimEnd();
    return stem + head;
  }
  if (/\d[-–]$/u.test(tail) && /^\d/u.test(head) || /\p{Ll}-$/u.test(tail) && /^\p{Lu}/u.test(head)) return tail + head;
  const end = tail.match(/(\p{L}+)-$/u)?.[1];
  const start = head.match(/^\p{L}+/u)?.[0];
  if (end && start && Math.min(end.length, start.length) <= 5) {
    return tail.slice(0, -1) + head;
  }
  return tail + ' ' + head;
}

function introductionAndQuote(lines: Line[]) {
  const sorted = [...lines].sort((a, b) => a.bounds.y - b.bounds.y);
  const anchor = sorted.find(line => line.size >= .032 && line.bounds.x >= 1 && /\p{L}/u.test(line.text));
  if (!anchor) return;
  const rightEdge = right(anchor.bounds);
  const candidates = sorted.filter(line => line !== anchor && line.bounds.y > anchor.bounds.y &&
    Math.abs(right(line.bounds) - rightEdge) <= .018 && Math.abs(line.size - anchor.size) <= anchor.size * .18 &&
    (!line.font || !anchor.font || line.font === anchor.font));
  const run = [anchor];
  for (const line of candidates) {
    const gap = line.bounds.y - bottom(run.at(-1)!.bounds);
    if (gap < -anchor.size * .2) continue;
    if (gap > anchor.size * .65) break;
    run.push(line);
  }
  if (run.length < 5) return;
  const last = run.at(-1)!;
  const trailing = sorted.find(line => !run.includes(line) &&
    line.bounds.y >= bottom(last.bounds) - anchor.size * .3 &&
    line.bounds.y <= bottom(last.bounds) + anchor.size * .48 &&
    line.size >= anchor.size * .75 && line.bounds.x >= 1 && right(line.bounds) < rightEdge &&
    right(line.bounds) > rightEdge - .18);
  if (trailing) run.push(trailing);
  const end = run.at(-1)!;
  const note = sorted.find(line => /^\([^()]{1,36}\)$/u.test(clean(line.text)) && !run.includes(line) &&
    line.bounds.x >= right(end.bounds) - .004 && line.bounds.x < right(end.bounds) + .045 &&
    Math.abs(bottom(line.bounds) - bottom(end.bounds)) < anchor.size * .45);
  const prefix = sorted.filter(line => !run.includes(line) && line !== note && right(line.bounds) <= .57 &&
    line.size < anchor.size * .7 && line.bounds.y >= anchor.bounds.y && line.bounds.y <= bottom(end.bounds));
  if (prefix.length < 2 || !/:$/u.test(clean(prefix.at(-1)!.text)) ||
      !prefix.every(line => Math.abs(line.bounds.x-prefix[0].bounds.x) < .035)) return;

  const join = (items: Line[]) => items.reduce((combined, line) => ({
    ...appendLine(combined, line, ' '), text: mergeLineBreak(combined.text, line.text),
  }));
  const quote = join(run);
  if (note) {
    quote.text = quote.text.trimEnd() + ' ' + clean(note.text);
    quote.bounds = union(quote.bounds, note.bounds);
  }
  quote.type = 'quote';
  const intro = join(prefix);
  intro.type = 'paragraph';
  const remaining = sorted.filter(line => !run.includes(line) && !prefix.includes(line) && line !== note);
  const earlier = remaining.filter(line => bottom(line.bounds) < anchor.bounds.y);
  return [...earlier, intro, quote, ...remaining.filter(line => !earlier.includes(line))];
}

function edgeDecoration(line: Fragment) {
  return line.size < .028 && (line.bounds.y < .065 || bottom(line.bounds) > .94) && clean(line.text).length <= 90;
}

export function repeatedDecorations(pages: Fragment[][]) {
  const occurrences = new Map<string, number>();
  for (const fragments of pages) {
    const signatures = new Set(nativeLines(fragments).filter(edgeDecoration).map(line => comparable(line.text)));
    for (const signature of signatures) {
      if (signature.length > 3) occurrences.set(signature, (occurrences.get(signature) ?? 0) + 1);
    }
  }
  return new Set([...occurrences].filter(([, count]) => count >= Math.max(3, pages.length * .25))
    .map(([signature]) => signature));
}

function taggedParagraphs(lines: Line[]) {
  const groups = new Map<string, Line[]>();
  for (const line of lines) {
    if (!line.paragraphId || line.source !== 'native' || line.size >= .034 ||
        line.pages.length !== 1 || !horizontal(line) || line.type === 'heading') continue;
    const group = groups.get(line.paragraphId) ?? [];
    group.push(line);
    groups.set(line.paragraphId, group);
  }
  const consumed = new Set<Line>();
  const result: Line[] = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    group.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    let combined = group[0];
    for (let i = 1; i < group.length; i++) {
      const next = group[i];
      const text = sameRow(group[i - 1], next) ? clean(combined.text + ' ' + next.text) :
        mergeLineBreak(combined.text, next.text);
      combined = { ...appendLine(combined, next, ' '), text };
    }
    result.push(combined);
    group.forEach(line => consumed.add(line));
  }
  return [...lines.filter(line => !consumed.has(line)), ...result];
}

function groupNativeParagraphs(lines: Line[]) {
  const ordered = [...lines].sort((a,b)=>a.bounds.y-b.bounds.y);
  const consumed=new Set<Line>();
  const output: Line[]=[];
  for (const first of ordered) {
    if(consumed.has(first))continue;
    if(first.paragraphId || first.source!=='native' || first.size>=.034 || !horizontal(first) ||
       first.pages.length!==1 || first.type==='heading' || first.type==='list'){
      output.push(first);
      continue;
    }
    let combined=first, tail=first;
    for (const following of ordered) {
      if(following.paragraphId || consumed.has(following) || following.source!=='native' || following.pages[0]!==first.pages[0] ||
         following.pages.length!==1 || following.type!==first.type || !horizontal(following) ||
         Math.abs(following.bounds.x-first.bounds.x)>.025 || Math.abs(following.size-first.size)>first.size*.24 ||
         (following.font && first.font && following.font!==first.font))continue;
      const gap=following.bounds.y-bottom(tail.bounds);
      if(gap < -first.size*.32 || following.bounds.y<=tail.bounds.y)continue;
      if(gap > first.size*.85)break;
      consumed.add(following);
      combined={...appendLine(combined,following,' '),text:mergeLineBreak(combined.text,following.text)};
      tail=following;
    }
    output.push(combined);
  }
  return output;
}

function moveReferencedCaptions(blocks: TextBlock[]) {
  for (const item of [...blocks]) {
    const label=item.text.match(/^(\p{L}[\p{L}.-]*\s+\d+(?:[.]\d+)*)\s*[–—:]/u)?.[1];
    if (item.type === 'list' || !label || !item.bounds || (item.fontSize ?? 1) > .026) continue;
    const reference = new RegExp('(?<![\\p{L}\\d])' + label.replaceAll('.', '\\.') + '(?![\\p{L}\\d]|[.]\\d)', 'iu');
    const at=blocks.findIndex(candidate=>candidate!==item && candidate.type==='paragraph' && reference.test(candidate.text));
    if(at<0)continue;
    item.type='caption';
    const index=blocks.indexOf(item);
    blocks.splice(index,1);
    blocks.splice(at+(index>at?1:0),0,item);
  }
}

function joinIndexEntries(lines: Line[]) {
  const entries = new Map<Line, Line>();
  const consumed = new Set<Line>();
  for (const heading of lines) {
    if (!/^(?:sumário|índice|lista de|figuras|ilustrações|tabelas|quadros)/iu.test(clean(heading.text))) continue;
    const preceding = lines.find(line => line.page === heading.page && /^lista de$/iu.test(clean(line.text)) &&
      line.bounds.y < heading.bounds.y && Math.abs(bottom(line.bounds) - heading.bounds.y) < heading.size * .5);
    const title = preceding ? clean(preceding.text + ' ' + heading.text) : clean(heading.text);
    if (!/^(?:sumário|índice|lista de (?:figuras|ilustrações|tabelas|quadros))$/iu.test(title)) continue;
    const below = lines.filter(line => line.page === heading.page && line.bounds.y >= bottom(heading.bounds) - .003 && horizontal(line));
    for (const number of below.filter(line => /^\d+$/u.test(clean(line.text))).sort((a,b) => b.bounds.x - a.bounds.x)) {
      if (consumed.has(number)) continue;
      const cells = below.filter(line => !consumed.has(line) && sameRow(number, line) && right(line.bounds) <= number.bounds.x)
        .sort((a,b) => a.bounds.x - b.bounds.x);
      if (!cells.some(line => /\p{L}/u.test(line.text))) continue;
      const row = [...cells, number].reduce((left, cell) => appendLine(left, cell, ' '));
      entries.set(cells[0], { ...row, text: clean(cells.map(cell => cell.text.trim()).join(' ')) + ', página ' + clean(number.text),
        type: 'list', paragraphId: undefined, order: undefined });
      for (const cell of [...cells, number]) consumed.add(cell);
    }
  }
  return lines.flatMap(line => entries.has(line) ? [entries.get(line)!] : consumed.has(line) ? [] : [line]);
}

export function createReadingUnit(pages: number[], native: Line[], ocr: Fragment[], issue?: string, repeated: Set<string> = new Set()): ReadingUnit {
  const keep = (line:Line) => !isFolio(line) && !(edgeDecoration(line) && repeated.has(comparable(line.text)));
  const originals = native.filter(line => line.type !== 'image' && keep(line));
  const scanned = ocr.filter(line => {
    const token = clean(line.text);
    const lettering = token.match(/\p{L}/gu)?.length ?? 0;
    if (comparable(token).length < 2) return false;
    // In a native text spread, a tiny isolated OCR result can come from a
    // photo or from the edge of a mask. Keep numbered headings and prose.
    return originals.length < 4 || numericLabel(token) || lettering >= 3 || /^\d+(?:[.,]\d+)+$/u.test(token);
  }).map(line => ({ ...line, pages: pages.filter((_, index) =>
    right(line.bounds) > index && line.bounds.x < index + 1) })).map(line => ({ ...line, page: line.pages[0] ?? line.page })).filter(keep);
  let lines = joinIndexEntries(mergeNativeAndOcr(originals, scanned));
  // A number printed on artwork only participates in the reading flow when
  // a neighboring phrase gives it context. Keep tagged headings and sections.
  const labels = lines.filter(line => (line.source === 'ocr' || line.insideFigure) && line.type !== 'heading' &&
    numericLabel(line.text) && !(/^\d+(?:\.\d+)+$/u.test(line.text) &&
      lines.some(other => other !== line && sameRow(line, other) && /\p{L}{3}/u.test(other.text) && other.size >= .037)));
  lines = lines.filter(line => !labels.includes(line));
  const pending: Line[] = [];
  for (const label of labels) {
    let best = Infinity;
    let index = -1;
    lines.forEach((text, i) => {
      const gap = labelGap(label, text);
      if (gap < best) { best = gap; index = i; }
    });
    if (index < 0) continue;
    if (label.source === 'ocr' && !label.verifiedLabel) {
      pending.push(label);
      continue;
    }
    const text = lines[index];
    const first = (label.bounds.x < text.bounds.x) !== (text.direction === 'rtl');
    const merged = first ? appendLine(label, text, ' ') : appendLine(text, label, ' ');
    lines[index] = { ...text, ...merged, order: text.order, paragraphId: text.paragraphId, type: text.type };
  }
  if (pages.length > 1) lines = joinAcrossGutter(lines);
  const ordinary = lines.filter(line => horizontal(line) && line.size > 0);
  const sizes = ordinary.map(line => line.size).sort((a, b) => a - b);
  const body = Math.min(.032, sizes[Math.floor((sizes.length - 1) / 2)] ?? .018);
  const dominantSize = sizes.at(-1) ?? body;
  const large = (line: Line) => line.type === 'heading' || line.size >= Math.max(.037, body * 1.45);
  const explicit = lines.length > 0 && lines.every(line => line.order !== undefined) &&
    lines.every(line => line.source === 'native') && pages.length === 1;
  const crosses = lines.some(line => line.pages.length > 1);
  const alignedDisplay = ordinary.some(a => large(a) && a.pages[0] === pages[0] &&
    ordinary.some(b => b.pages[0] === pages[1] && large(b) && sameRow(a, b)));
  // A multiline heading ending in a colon introduces the facing subtitle.
  // A shared baseline within those columns does not define a spread-wide row.
  const leftDisplay = ordinary.filter(line => large(line) && line.pages.length === 1 && line.page === pages[0])
    .sort((a, b) => a.bounds.y - b.bounds.y);
  const columnHeading = leftDisplay.length >= 2 && /:\s*$/u.test(leftDisplay.at(-1)!.text) &&
    ordinary.some(line => large(line) && line.page === pages[1]) && !crosses;
  const quotation = pages.length>1 ? introductionAndQuote(lines) : undefined;
  if (!quotation && !alignedDisplay) {
    lines=groupNativeParagraphs(taggedParagraphs(lines));
  }
  if (quotation) {
    lines=quotation;
  } else if (!explicit && ordinary.length <= 12 && (crosses || alignedDisplay) && !columnHeading) {
    const largest = Math.max(...ordinary.map(line => line.size));
    const display = ordinary.filter(line => large(line) && line.size >= largest * .54 &&
      !/^\d+(?:\.\d+)+$/.test(clean(line.text)));
    const coverStart = Math.min(...display.map(line => line.bounds.y));
    const coverEnd = Math.max(...display.map(line => bottom(line.bounds)));
    const surrounding = lines.filter(line => !display.includes(line));
    const before = surrounding.filter(line => bottom(line.bounds) <= coverStart + .015 ||
      /^\d+(?:\.\d+)+$/.test(clean(line.text)));
    const around = surrounding.filter(line => !before.includes(line) && line.bounds.y <= coverEnd + .2);
    const after = surrounding.filter(line => !before.includes(line) && !around.includes(line));
    lines = [...groupRows(before), ...groupRows(display), ...groupRows(around), ...groupRows(after)];
  } else if (explicit) {
    lines.sort((a, b) => a.order! - b.order!);
  } else {
    const sequence: Line[] = [];
    const shared = lines.filter(line => line.pages.length > 1).sort((a, b) => a.bounds.y - b.bounds.y);
    let threshold = -Infinity;
    const flush = (end: number) => {
      pages.forEach((page, index) => sequence.push(...orderedColumns(lines.filter(line =>
        line.pages.length === 1 && line.pages[0] === page && line.bounds.y >= threshold && line.bounds.y < end), index + .5)));
      threshold = end;
    };
    for (const line of shared) { flush(line.bounds.y); sequence.push(line); }
    flush(Infinity);
    lines = sequence;
  }

  const blocks: TextBlock[] = [];
  let previous: Line | undefined;
  for (const line of lines) {
    const text = clean(line.text);
    if (!text) continue;
    const numbered = /^\d+(?:\.\d+)+$/.test(text);
    const heading = !numbered && large(line);
    const type = line.type ?? (heading ? 'heading' : /^(?:[•▪]|\d+[.)])\s/u.test(text) ? 'list' :
      /^\s*[“«].+[”»]\s*$/u.test(text) ? 'quote' : line.size < body * .72 ? 'caption' : 'paragraph');
    const last = blocks.at(-1);
    const gap = previous ? line.bounds.y - bottom(previous.bounds) : Infinity;
    const sameColumn = previous && (Math.abs(previous.bounds.x - line.bounds.x) < .08 ||
      Math.abs(right(previous.bounds)-right(line.bounds)) < .055);
    const samePages = last && last.pageNumbers.join(',') === line.pages.join(',');
    const acrossLines = previous && (sameColumn || previous.pages.length > 1 && line.pages.length > 1);
    if (last && previous && last.type === type && (type === 'paragraph' || type === 'heading') &&
        previous.paragraphId === line.paragraphId && samePages && acrossLines && gap >= -line.size * .25 && gap < line.size * .95 &&
        Math.abs(previous.size - line.size) < line.size * .28) {
      last.text = mergeLineBreak(last.text, text);
      last.bounds = union(last.bounds!, line.bounds);
      if (line.source !== last.source) last.source = 'hybrid';
      last.needsReview ||= line.confidence !== undefined && line.confidence < 75;
    } else {
      blocks.push({ id: `${pages[0]}-${blocks.length}`, text, type, level: heading ? line.level ?? (line.size >= dominantSize * .54 ? 2 : 3) : undefined,
        source: line.source, bounds: line.bounds, pageNumbers: line.pages, confidence: line.confidence,
        fontSize: line.size, fontName: line.fontName ?? line.font, direction: line.direction,
        needsReview: line.confidence !== undefined && line.confidence < 75 });
    }
    previous = line;
  }
  moveReferencedCaptions(blocks);
  for (const label of pending) {
    blocks.push({ id: `${pages[0]}-${blocks.length}`, type: 'caption', source: 'ocr', text: label.text,
      bounds: label.bounds, pageNumbers: label.pages, confidence: label.confidence,
      needsReview: true, pendingConfirmation: true });
  }
  return { pages, blocks, reviewed: false, needsReview: !!issue || blocks.some(block => block.needsReview), issue };
}
