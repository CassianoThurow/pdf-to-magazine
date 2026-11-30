import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ReadingType, ReadingUnit, TextBlock } from './reading-blocks';

const labels: Record<ReadingType, string> = {
  heading: 'Título', paragraph: 'Parágrafo', caption: 'Legenda', list: 'Item de lista',
  quote: 'Citação', image: 'Descrição alternativa', 'page-number': 'Número da página',
};

export function AccessibilityEditor({ unit, busy, previous, next, onChange, reprocess }: {
  unit: ReadingUnit;
  busy: boolean;
  previous?: () => void;
  next?: () => void;
  onChange: (unit: ReadingUnit) => void;
  reprocess: () => void;
}) {
  const label = unit.pages.length === 1 ? `Página ${unit.pages[0]}` : `Páginas ${unit.pages.join(' e ')}`;
  const sources = new Set(unit.blocks.map(block => block.source));
  const status = unit.reviewed ? 'Revisado' : unit.edited || sources.has('manual') ? 'Editado manualmente' :
    sources.has('hybrid') || sources.has('native') && sources.has('ocr') ? 'Extração híbrida' :
    sources.has('ocr') ? 'OCR' : sources.has('native') ? 'Texto do PDF' : 'Sem texto extraído';
  const changeBlocks = (blocks: TextBlock[]) => onChange({
    ...unit, blocks, edited: true, reviewed: false, needsReview: !!unit.issue || blocks.some(block => block.needsReview || block.pendingConfirmation),
  });
  const edit = (block: TextBlock, patch: Partial<TextBlock>) => changeBlocks(unit.blocks.map(item =>
    item.id === block.id ? { ...item, ...patch, source: 'manual', needsReview: false } : item));
  const add = (type: ReadingType) => changeBlocks([...unit.blocks, {
    id: crypto.randomUUID(), text: '', type, source: 'manual', pageNumbers: unit.pages,
  }]);
  const move = (index: number, delta: number) => {
    const blocks = [...unit.blocks];
    const [block] = blocks.splice(index, 1);
    blocks.splice(index + delta, 0, block);
    changeBlocks(blocks);
  };
  return <section className="sidebar-section">
    <details className="reading-editor">
      <summary>Revisar acessibilidade</summary>
      <div className="reading-editor-nav">
        <button type="button" aria-label="Trecho anterior" disabled={!previous || busy} onClick={previous}><ChevronLeft size={16}/></button>
        <strong>{label}</strong>
        <button type="button" aria-label="Próximo trecho" disabled={!next || busy} onClick={next}><ChevronRight size={16}/></button>
      </div>
      <p className="reading-editor-status">{status}{unit.needsReview && !unit.reviewed ? ' · Revisão sugerida' : ''}</p>
      {unit.issue && <p className="reading-editor-status">OCR incompleto neste trecho. {unit.issue}</p>}
      {unit.blocks.map((block, index) => <div className="reading-editor-block" key={block.id}>
        <div className="reading-block-controls">
          <select aria-label={`Tipo do bloco ${index + 1}`} value={block.type} disabled={busy}
            onChange={event => edit(block, { type: event.target.value as ReadingType })}>
            {Object.entries(labels).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
          </select>
          {block.type === 'heading' && <select aria-label={`Nível do título ${index + 1}`} value={block.level ?? 2}
              disabled={busy} onChange={event => edit(block, { level: Number(event.target.value) })}>
            {[1, 2, 3, 4, 5, 6].map(level => <option key={level} value={level}>{level}</option>)}
          </select>}
          {block.type === 'image' && unit.pages.length > 1 && <select aria-label={`Página da imagem ${index + 1}`}
            value={block.pageNumbers.length > 1 ? 0 : block.pageNumbers[0]} disabled={busy}
            onChange={event => edit(block, { pageNumbers: event.target.value === '0' ? unit.pages : [Number(event.target.value)] })}>
            <option value={0}>Dupla</option>
            {unit.pages.map(page => <option key={page} value={page}>Página {page}</option>)}
          </select>}
          <button type="button" aria-label={`Subir bloco ${index + 1}`} disabled={busy || index === 0} onClick={() => move(index, -1)}>↑</button>
          <button type="button" aria-label={`Descer bloco ${index + 1}`} disabled={busy || index === unit.blocks.length - 1} onClick={() => move(index, 1)}>↓</button>
          <button type="button" aria-label={`Excluir bloco ${index + 1}`} disabled={busy} onClick={() => changeBlocks(unit.blocks.filter(item => item.id !== block.id))}>×</button>
        </div>
        <textarea aria-label={`${labels[block.type]} ${index + 1}`} rows={3} value={block.text} disabled={busy}
          onChange={event => edit(block, { text: event.target.value })}/>
        {block.pendingConfirmation && <div>
          <small>Sugestão de OCR · fora da leitura até confirmação</small>
          <button type="button" disabled={busy || !block.text.trim()} onClick={() =>
            edit(block, { pendingConfirmation: false })}>Confirmar rótulo</button>
        </div>}
        {block.needsReview && !block.pendingConfirmation && <small>Reconhecimento incerto{block.confidence !== undefined ? ` (${Math.round(block.confidence)}%)` : ''}.</small>}
      </div>)}
      <div className="reading-block-controls">
        <button type="button" onClick={() => add('paragraph')} disabled={busy}>Adicionar texto</button>
        <button type="button" onClick={() => add('image')} disabled={busy}>Adicionar descrição alternativa</button>
        <button type="button" onClick={reprocess} disabled={busy}>Reprocessar trecho</button>
        <label><input type="checkbox" checked={unit.reviewed} disabled={busy}
          onChange={event => onChange({ ...unit, reviewed: event.target.checked })}/> Revisado</label>
      </div>
    </details>
  </section>;
}
