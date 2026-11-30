import type { ReadingBlock } from '../src/reading-blocks';

function appendTable(section: HTMLElement, block: Extract<ReadingBlock, { type: 'table' }>) {
  const wrapper = document.createElement('div');
  wrapper.className = 'magazine-reading-table';
  const table = document.createElement('table');
  if (block.caption) table.createCaption().textContent = block.caption;
  const head = table.createTHead().insertRow();
  for (const value of block.headers) {
    const cell = document.createElement('th');
    cell.scope = 'col';
    cell.textContent = value;
    head.append(cell);
  }
  for (const values of block.rows) {
    const row = (table.tBodies[0] ?? table.createTBody()).insertRow();
    for (const value of values) row.insertCell().textContent = value;
  }
  wrapper.append(table);
  section.append(wrapper);
}

export function appendReadingContent(section: HTMLElement, text: string, blocks?: ReadingBlock[]) {
  const content = blocks?.length ? blocks : text.trim().split(/\n\s*\n/).filter(Boolean)
    .map((block): ReadingBlock => ({ type: 'paragraph', text: block.replace(/\s*\n\s*/g, ' ') }));
  let currentList: HTMLOListElement | HTMLUListElement | undefined;
  for (const block of content) {
    if (block.type === 'page-number' || ('text' in block && !block.text.trim())) continue;
    if (block.type === 'list') {
      const entries = 'items' in block ? block.items : [block.text.replace(/^(?:[•▪]|\d+[.)])\s+/u, '')];
      const ordered = 'items' in block ? block.ordered : /^\d+[.)]\s/u.test(block.text);
      const tag = ordered ? 'ol' : 'ul';
      if (currentList?.localName !== tag) {
        currentList = document.createElement(tag);
        section.append(currentList);
      }
      for (const item of entries) {
        const li = document.createElement('li');
        li.textContent = item;
        currentList?.append(li);
      }
      continue;
    }
    currentList = undefined;
    if (block.type === 'table') {
      appendTable(section, block);
    } else if (block.type === 'image' || block.type === 'caption') {
      const figure = document.createElement('figure');
      const caption = document.createElement('figcaption');
      caption.textContent = block.text;
      figure.append(caption);
      section.append(figure);
    } else {
      const level = block.type === 'heading' ? Math.max(1, Math.min(6, block.level ?? 2)) : undefined;
      const element = document.createElement(level ? `h${level}` :
        block.type === 'title' ? 'h4' : block.type === 'subtitle' ? 'h5' : block.type === 'quote' ? 'blockquote' : 'p');
      if ('direction' in block && block.direction) element.dir = block.direction;
      element.textContent = block.text;
      section.append(element);
    }
  }
}
