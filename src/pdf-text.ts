import type { PDFPageProxy } from 'pdfjs-dist';
import type { Bounds, ReadingType, TextSource } from './reading-blocks';

export type Fragment = {
  text: string;
  bounds: Bounds;
  size: number;
  page: number;
  source: TextSource;
  angle: number;
  direction?: 'ltr' | 'rtl';
  font?: string;
  fontName?: string;
  confidence?: number;
  eol?: boolean;
  type?: ReadingType;
  level?: number;
  order?: number;
  paragraphId?: string;
  verifiedLabel?: boolean;
  insideFigure?: boolean;
};

// Short numeric labels need a second reading: a single glyph changes a measurement or date.
export function numericLabel(text: string) {
  const token = text.trim();
  const digits = token.match(/\p{Nd}/gu)?.length ?? 0;
  const letters = token.match(/\p{L}/gu)?.length ?? 0;
  return digits >= 2 && letters <= 2 && digits > letters && token.length <= 24;
}

export function labelGap(label: Fragment, text: Fragment) {
  if (label === text || !/\p{L}{3}/u.test(text.text) || numericLabel(text.text) ||
      Math.floor(label.bounds.x + label.bounds.width / 2) !== Math.floor(text.bounds.x + text.bounds.width / 2)) return Infinity;
  const a = label.bounds, b = text.bounds;
  const size = Math.min(label.size, text.size);
  if (size <= 0 || Math.max(label.size, text.size) > size * 1.6 ||
      Math.abs(label.angle - text.angle) > .15 || Math.abs(Math.sin(label.angle)) > .3 ||
      Math.abs(a.y + a.height / 2 - b.y - b.height / 2) > size * .45) return Infinity;
  const gap = Math.max(a.x - b.x - b.width, b.x - a.x - a.width);
  return gap >= -size * .1 && gap <= size * 1.7 ? Math.max(0, gap) : Infinity;
}

type Structure = { role?: string; id?: string; alt?: string; children?: Structure[] };
type Tag = Pick<Fragment, 'type' | 'level' | 'order' | 'paragraphId' | 'insideFigure'> & { softHyphen: boolean };

function structureContent(tree: Structure | undefined, pageNumber: number) {
  const tags = new Map<string, Tag>();
  let paragraphCount = 0;
  const visit = (node: Structure, parent?: Tag) => {
    const tag: Tag = { ...parent, softHyphen: node.alt === '\u00ad' || !!parent?.softHyphen };
    if (node.role === 'Figure') tag.insideFigure = true;
    const heading = /^H([1-6])?$/.exec(node.role ?? '');
    if (heading) {
      tag.type = 'heading';
      tag.level = Number(heading[1] ?? 2);
    } else if (node.role === 'Caption') tag.type = 'caption';
    else if (node.role === 'BlockQuote') tag.type = 'quote';
    else if (node.role === 'LI') tag.type = 'list';
    if (node.role === 'P' || node.role === 'Caption') tag.paragraphId = pageNumber + ':' + paragraphCount++;
    if (node.id) tags.set(node.id, { ...tag, order: tags.size });
    node.children?.forEach(child => visit(child, tag));
  };
  if (tree) visit(tree);
  return tags;
}

export async function extractNative(page: PDFPageProxy): Promise<Fragment[]> {
  const [content, tree] = await Promise.all([
    page.getTextContent({ includeMarkedContent: true }),
    page.getStructTree().catch(() => undefined),
  ]);
  const tags = structureContent(tree as Structure | undefined, page.pageNumber);
  const viewport = page.getViewport({ scale: 1 });
  const [, , , , offsetX, offsetY] = viewport.transform;
  const stack: (string | undefined)[] = [];
  const fragments: Fragment[] = [];
  for (const item of content.items) {
    if (!('str' in item)) {
      if (item.type === 'endMarkedContent') stack.pop();
      else stack.push('id' in item ? item.id : undefined);
      continue;
    }
    if (!item.str) continue;
    const [a, b, c, d, e, f] = item.transform;
    const [va, vb, vc, vd] = viewport.transform;
    const x = va * e + vc * f + offsetX;
    const y = vb * e + vd * f + offsetY;
    const dx = va * a + vc * b, dy = vb * a + vd * b;
    const angle = Math.atan2(dy, dx);
    const size = Math.max(item.height, Math.hypot(c, d), 1);
    const advance = item.dir === 'ttb' ? item.height : item.width;
    const tangentX = Math.cos(angle), tangentY = Math.sin(angle);
    const ascent = content.styles[item.fontName]?.ascent ?? .8;
    const corners = [0, advance].flatMap(length => [-size * (1 - ascent), size * ascent].map(above => [
      x + length * tangentX + above * tangentY,
      y + length * tangentY - above * tangentX,
    ]));
    const xs = corners.map(point => point[0]), ys = corners.map(point => point[1]);
    const left = Math.min(...xs), top = Math.min(...ys);
    const tagged = [...stack].reverse().map(id => id ? tags.get(id) : undefined).find(Boolean);
    fragments.push({
      text: tagged?.softHyphen && item.str.trim() === '-' ? '\u00ad' : item.str, page: page.pageNumber, source: 'native', size: size / viewport.height,
      bounds: { x: left / viewport.width, y: top / viewport.height, width: (Math.max(...xs) - left) / viewport.width,
        height: (Math.max(...ys) - top) / viewport.height },
      angle, direction: item.dir === 'rtl' ? 'rtl' : 'ltr', font: content.styles[item.fontName]?.fontFamily ?? item.fontName,
      fontName: item.fontName, eol: item.hasEOL, ...tagged,
    });
  }
  return fragments;
}
