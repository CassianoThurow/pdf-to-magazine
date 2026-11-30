import assert from 'node:assert/strict';
import test from 'node:test';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractNative } from '../src/pdf-text.ts';
import { createReadingUnit, nativeLines } from '../src/reading-order.ts';
import { applyExtraction, publishableBlocks, rangesForPages, readingBlockText, selectReadingContent } from '../src/reading-blocks.ts';

function line(text, x, y, width, size, page = 1, source = 'native') {
  return { text, page, pages: [page], size, angle: 0, bounds: { x, y, width, height: size }, source, confidence: source === 'ocr' ? 90 : undefined };
}

function pdfWithText(commands) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 720] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    `<< /Length ${commands.length} >>\nstream\n${commands}endstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((obj, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${obj}\nendobj\n`;
    return String(offset).padStart(10, '0') + ' 00000 n \n';
  });
  const xref = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(Buffer.from(pdf, 'latin1'));
}

test('PDF.js mantém texto selecionável, diacríticos, posição e rotação', async () => {
  const pdf = await getDocument({ data: pdfWithText(
    'BT /F1 24 Tf 1 0 0 1 55 650 Tm (Ação e revisão) Tj ET\n' +
    'BT /F1 18 Tf 0 1 -1 0 380 150 Tm (Texto lateral) Tj ET\n',
  ) }).promise;
  try {
    const items = await extractNative(await pdf.getPage(1));
    assert.equal(items[0].text, 'Ação e revisão');
    assert.ok(items[0].bounds.y < .15);
    assert.ok(items[0].font);
    assert.ok(Math.abs(items.at(-1).angle) > 1.5);
    assert.match(readingBlockText(createReadingUnit([1], nativeLines(items), []).blocks), /Texto lateral/);
  } finally { await pdf.destroy(); }
});

test('lê colunas separadas sem alternar linhas pela altura', () => {
  const lines = [
    line('Esquerda um', .10, .20, .28, .018), line('Direita um', .59, .21, .28, .018),
    line('Esquerda dois', .10, .23, .28, .018), line('Direita dois', .59, .24, .28, .018),
  ];
  assert.match(readingBlockText(createReadingUnit([1], lines, []).blocks), /Esquerda um Esquerda dois\s+Direita um Direita dois/);
});

test('percorre a linha inteira da dupla antes de ler a linha de baixo', () => {
  const lines = [
    line('LINGUAGENS, FORMATOS E', .12, .67, .70, .08, 2),
    line('DESIGN', .42, .25, .26, .13, 2),
    line('2.3.2', .10, .25, .1, .13, 2),
    line('EXPERIÊNCIAS EDITORIAIS', 1.22, .67, .52, .08, 3),
    line('EDITORIAL', 1.30, .25, .52, .13, 3),
  ];
  const unit = createReadingUnit([2, 3], lines, []);
  assert.equal(readingBlockText(unit.blocks), '2.3.2\n\nDESIGN EDITORIAL\n\nLINGUAGENS, FORMATOS E EXPERIÊNCIAS EDITORIAIS');
  assert.deepEqual(unit.blocks[1].pageNumbers, [2, 3]);
});

test('recompõe palavras no vinco em duas linhas consecutivas', () => {
  const lines = [
    line('ARQUI', .6, .2, .4, .11, 2), line('TETURA', 1, .2, .35, .11, 3),
    line('EDI', .73, .34, .27, .11, 2), line('TORIAL', 1, .34, .38, .11, 3),
  ];
  assert.equal(readingBlockText(createReadingUnit([2,3], lines, []).blocks), 'ARQUITETURA EDITORIAL');
});

test('OCR complementa arte e curvas, mantém texto nativo e descarta duplicações', () => {
  const manual = line('Corpo nativo com acentuação', .15, .5, .65, .023);
  const title = line('INTRODUÇÃO', .08, .12, .86, .2, 1, 'ocr');
  const duplicate = { ...manual, source: 'ocr', confidence: 95 };
  const unit = createReadingUnit([1], [manual], [title, duplicate]);
  assert.deepEqual(unit.blocks.map(block => [block.type,block.source,block.text]), [
    ['heading','ocr','INTRODUÇÃO'],['paragraph','native','Corpo nativo com acentuação'],
  ]);
  assert.deepEqual(createReadingUnit([1], [], [title]).blocks.map(block=>block.text), ['INTRODUÇÃO']);
});

test('mantém texto local em falha individual e protege exclusões, edições e revisão manual', () => {
  const unit = createReadingUnit([1], [line('Texto preservado', .1, .2, .5, .03)], [], 'OCR falhou');
  assert.equal(unit.needsReview,true);
  assert.equal(unit.blocks[0].text,'Texto preservado');
  const edited = {...unit, edited:true, blocks:[]};
  assert.strictEqual(applyExtraction(edited, unit), edited);
  assert.strictEqual(applyExtraction(edited, unit, true), unit);
  const reviewed = {...unit, reviewed:true};
  assert.strictEqual(applyExtraction(reviewed, unit), reviewed);
  assert.equal(createReadingUnit([1], [], []).needsReview,false);
});

test('capa, duplas e última página usam as mesmas faixas do leitor', () => {
  assert.deepEqual(rangesForPages(6), [[1],[2,3],[4,5],[6]]);
  assert.deepEqual(rangesForPages(150).at(-1), [150]);
});

test('citação alinhada à direita não intercala o parágrafo introdutório', () => {
  const lines = [
    line('Um parágrafo de introdu-', .15, .45, .30, .013, 2),
    line('ção que apresenta a citação:', .15, .47, .30, .013, 2),
    line('CITAÇÃO COM INÍCIO NA DIREITA', 1.14, .09, .71, .047, 3),
    line('SEGUNDA LINHA', 1.19, .146, .66, .047, 3),
    line('TERCEIRA LINHA', 1.21, .202, .64, .047, 3),
    line('QUARTA LINHA', 1.19, .258, .66, .047, 3),
    line('QUA', .92, .314, .08, .047, 2),
    line('L A QUINTA LINHA', 1, .314, .85, .047, 3),
    line('SEXTA LINHA', 1.17, .370, .68, .047, 3),
    line('SÉTIMA LINHA', 1.15, .426, .70, .047, 3),
    line('E FINAL.', 1.63, .482, .14, .047, 3),
    line('(P. 12)', 1.78, .506, .07, .022, 3),
  ];
  const {blocks} = createReadingUnit([2,3], lines, []);
  assert.deepEqual(blocks.map(block=>block.type), ['paragraph','quote']);
  assert.match(blocks[0].text, /introdução que apresenta a citação:/);
  assert.match(blocks[1].text, /QUARTA LINHA QUAL A QUINTA LINHA.*E FINAL\. \(P\. 12\)/);
});

test('texto nativo continua inteiro com glifos espúrios do OCR e legenda em sequência', () => {
  const lines = [
    line('Texto sobre a Figura 5 e os ado-', .15, .36, .30, .013, 2),
    line('lescentes que aparecem aqui.', .15, .375, .30, .013, 2),
    line('Figura 5 – Personagens', .515, .26, .35, .01, 2),
    line('Uma linha nativa adicional.', 1.1, .8, .3, .013, 3),
  ];
  const result=createReadingUnit([2,3],lines,[
    line('a',.9,.31,.02,.06,2,'ocr'),line('É',.92,.372,.02,.055,2,'ocr'),line('9 A',1.6,.72,.06,.055,3,'ocr'),
  ]);
  assert.deepEqual(result.blocks.map(({type,text})=>[type,text]),[
    ['paragraph','Texto sobre a Figura 5 e os adolescentes que aparecem aqui.'],
    ['caption','Figura 5 – Personagens'],
    ['paragraph','Uma linha nativa adicional.'],
  ]);
});

test('dados legados por página ou dupla continuam disponíveis para o drawer', () => {
  const pageTexts=['Capa','Esquerda','Direita'];
  assert.deepEqual(selectReadingContent({pageTexts},[0]),{text:'Capa',blocks:undefined});
  assert.equal(selectReadingContent({pageTexts},[1,2]).text,'Esquerda\n\nDireita');
  assert.equal(selectReadingContent({pageTexts,spreadTexts:{1:'Edição revisada'}},[1,2]).text,'Edição revisada');
});

test('ignora descrição alternativa da figura e preserva o texto impresso dentro dela', async () => {
  const page = {
    pageNumber: 1,
    getViewport: () => ({ transform: [1, 0, 0, -1, 0, 720], width: 500, height: 720 }),
    getStructTree: async () => ({ role: 'Root', children: [{
      role: 'Figure', alt: 'Uma descrição externa da paisagem.', bbox: [0, 0, 500, 720],
      children: [{ id: 'fig1' }],
    }] }),
    getTextContent: async () => ({ styles: {}, items: [
      { type: 'beginMarkedContentProps', id: 'fig1' },
      { str: 'Maré alta', transform: [10, 0, 0, 10, 20, 75], width: 50, height: 10, dir: 'ltr', fontName: 'F1' },
      { type: 'endMarkedContent' },
    ] }),
  };
  const native = await extractNative(page);
  assert.deepEqual(native.map(f => f.text), ['Maré alta']);
  const rasterTitle = line('ATLAS DAS ÁGUAS', .1, .25, .7, .07, 1, 'ocr');
  const unit = createReadingUnit([1], nativeLines(native), [rasterTitle]);
  assert.deepEqual(unit.blocks.map(b => b.text), ['ATLAS DAS ÁGUAS', 'Maré alta']);
  page.getTextContent = async () => ({ styles: {}, items: [] });
  assert.deepEqual(await extractNative(page), []);
});

test('recompõe parágrafo marcado mesmo ao mudar de coluna e contornar a arte', () => {
  const parts = [
    line('A água segue pelo cami\u00ad', .10, .64, .28, .015),
    line('nho ', .58, .20, .04, .015),
    line('até', .66, .20, .03, .015),
    line('a margem.', .59, .22, .13, .015),
  ].map((item, order) => ({ ...item, order, paragraphId: 'p1' }));
  const unit = createReadingUnit([1], nativeLines(parts), []);
  assert.deepEqual(unit.blocks.map(b => b.text), ['A água segue pelo caminho até a margem.']);
});

test('omite número solto na arte e mantém datas e medidas associadas ao texto', () => {
  const caption = line('Publicado em 1932', .1, .5, .26, .018);
  const amount = line('Tiragem', .1, .41, .09, .018);
  const date = line('Reedição', .1, .35, .10, .018);
  const uncertain = line('1938', .21, .35, .05, .018, 1, 'ocr');
  const verified = { ...line('350', .20, .41, .05, .018, 1, 'ocr'), verifiedLabel: true };
  const posterYear = { ...line('1976', .6, .12, .12, .055, 1, 'ocr'), verifiedLabel: true };
  const nativeArtYear = { ...line('1942', .3, .81, .12, .045), insideFigure: true };
  const unit = createReadingUnit([1], [caption, amount, date, nativeArtYear], [posterYear, uncertain, verified]);
  assert.deepEqual(publishableBlocks(unit).map(b => b.text), ['Reedição', 'Tiragem 350', 'Publicado em 1932']);
  assert.deepEqual(unit.blocks.filter(b => b.pendingConfirmation).map(b => b.text), ['1938']);
  assert.ok(!unit.blocks.some(b => b.text === '1976' || b.text === '1942'));
});

test('conclui o título de várias linhas antes do subtítulo na página oposta', () => {
  const lines = [
    line('O', .1, .32, .15, .1, 2),
    line('HORROR EM', .1, .44, .6, .1, 2),
    line('RESSONÂNCIA:', .1, .56, .7, .1, 2),
    line('MEDO, SOCIEDADE E', 1.3, .44, .6, .07, 3),
    line('CRÍTICA CULTURAL', 1.3, .53, .6, .07, 3),
  ];
  assert.equal(readingBlockText(createReadingUnit([2, 3], lines, []).blocks).replace(/\s+/g, ' '),
    'O HORROR EM RESSONÂNCIA: MEDO, SOCIEDADE E CRÍTICA CULTURAL');
});

test('reúne cada referência e sua página sob um título dividido em duas linhas', () => {
  const items = [
    line('LISTA DE', .1, .1, .3, .1), line('FIGURAS', .1, .19, .3, .1),
    line('Figura 1 – Planta', .1, .4, .3, .02), line('Figura 2 – Corte', .1, .45, .3, .02),
    line('8', .8, .4, .02, .02), line('12', .79, .45, .03, .02),
  ];
  const unit = createReadingUnit([1], items, []);
  assert.deepEqual(publishableBlocks(unit).at(-1).rows, [['Figura 1 – Planta', '8'], ['Figura 2 – Corte', '12']]);
  const rows = unit.blocks.filter(block => block.type === 'list');
  assert.deepEqual(rows.map(row => row.text), ['Figura 1 – Planta, página 8', 'Figura 2 – Corte, página 12']);
});
