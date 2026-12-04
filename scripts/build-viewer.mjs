import { build } from 'vite';
import { mkdir, copyFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { addChapterTurn } from './leafthrough-chapter-turn.mjs';
const root=resolve(import.meta.dirname,'..');
let chapterTurnApplied = false;
const chapterTurn = {
  name:'leafthrough-chapter-turn',
  transform(source,id) {
    if (id.includes('/leafthrough/dist/') && source.includes('var SpreadEngine = class {')) {
      const patched = addChapterTurn(source);
      chapterTurnApplied = true;
      return patched;
    }
  },
  buildEnd(error) {
    if (!error && !chapterTurnApplied) this.error('LeafThrough chapter-turn extension was not applied');
  },
};
await build({configFile:false,root,publicDir:false,plugins:[chapterTurn],build:{outDir:resolve(root,'.viewer-build'),emptyOutDir:true,minify:'esbuild',target:'es2022',lib:{entry:resolve(root,'viewer','viewer.ts'),formats:['iife'],name:'MagazineViewer',fileName:()=> 'viewer.js'},rollupOptions:{output:{inlineDynamicImports:true}}}});
await mkdir(resolve(root,'src','generated'),{recursive:true});
await copyFile(resolve(root,'.viewer-build','viewer.js'),resolve(root,'src','generated','viewer-bundle.js'));
console.log('Viewer Three.js compilado para exportação offline.');
