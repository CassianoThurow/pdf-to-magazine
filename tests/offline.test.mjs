import assert from 'node:assert/strict';
import test from 'node:test';
import { unzipSync } from 'fflate';
import { makeStandalone, makeWebArchive } from '../src/web-export.ts';

globalThis.FileReader = class {
  readAsDataURL(blob) {
    void blob.arrayBuffer().then(bytes => {
      this.result = `data:${blob.type};base64,${Buffer.from(bytes).toString('base64')}`;
      this.onload();
    }, error => { this.error = error; this.onerror(); });
  }
};

const template = pages => `<!doctype html><script>window.MAGAZINE_DATA=${JSON.stringify({pages, readingBlocks:{0:[{type:'heading',text:'Ação'}]}})}</script>`;

test('HTML standalone inclui imagens e texto, sem caminho externo de imagem', async () => {
  const html = await (await makeStandalone([
    new Blob([Uint8Array.of(1,2,3)],{type:'image/webp'}),
    new Blob([Uint8Array.of(4,5)],{type:'image/png'}),
  ], template)).text();
  const data = JSON.parse(html.match(/MAGAZINE_DATA=(.*)<\/script>/)[1]);
  assert.deepEqual(data.pages,['data:image/webp;base64,AQID','data:image/png;base64,BAU=']);
  assert.equal(data.readingBlocks[0][0].text,'Ação');
});

test('ZIP continua executável com caminhos relativos e as imagens separadas', async () => {
  const zip = await makeWebArchive([new Blob([Uint8Array.of(1,2,3)],{type:'image/webp'})],template);
  const files = unzipSync(new Uint8Array(await zip.arrayBuffer()));
  assert.deepEqual(Object.keys(files), ['index.html','.nojekyll','paginas/001.webp']);
  assert.match(new TextDecoder().decode(files['index.html']), /\.\/paginas\/001\.webp/);
  assert.deepEqual([...files['paginas/001.webp']], [1,2,3]);
});
