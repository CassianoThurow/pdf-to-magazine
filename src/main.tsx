/// <reference types="vite/client" />
import React,{useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import viewerBundle from './generated/viewer-bundle.js?raw';
import {viewerCSS} from './viewer-style';
import {makeStandalone,makeWebArchive} from './web-export';
import {importMagazine,reprocessRange} from './pdf-pipeline';
import {applyExtraction,publishableBlocks,type ReadingUnit} from './reading-blocks';
import {AccessibilityEditor} from './AccessibilityEditor';
import {UploadCloud,BookOpen,Download,ChevronLeft,ChevronRight,FileText,Check,LoaderCircle,Plus,Trash2,ArrowUp,ArrowDown} from 'lucide-react';
import './style.css';
pdfjs.GlobalWorkerOptions.workerSrc=workerUrl;
type Section={id:string;label:string;page:number};
type Doc={name:string;pages:Blob[];units:Record<number,ReadingUnit>;decorations:Set<string>;width:number;height:number};
const esc=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
function App(){
 const input=useRef<HTMLInputElement>(null);const [doc,setDoc]=useState<Doc|null>(null);const [busy,setBusy]=useState(false);const [message,setMessage]=useState('');const [quality,setQuality]=useState(2);const [duration,setDuration]=useState(850);const [background,setBackground]=useState('#101010');const [navigationColor,setNavigationColor]=useState('#ffffff');const [spread,setSpread]=useState(-1);const [title,setTitle]=useState('Minha revista');const [sections,setSections]=useState<Section[]>([]);const [aboutHtml,setAboutHtml]=useState('<h2>Sobre esta publicação</h2><p>Apresente aqui o projeto, os créditos e outras informações.</p>');const [previewOpen,setPreviewOpen]=useState(false);
 const count=doc?.pages.length||0;const maxSpread=Math.ceil((count-1)/2)-1;
 const source=useRef<File>();
 const processing=useRef<AbortController>();
 const progress=(phase:'render'|'text'|'ocr',first:number,last:number)=>{
  const range=first===last?`página ${first}`:`páginas ${first} e ${last}`;
  setMessage(phase==='render'?`Renderizando página ${first} de ${last}...`:
   phase==='ocr'?`Reconhecendo texto na arte das ${range}...`:`Organizando texto das ${range}...`);
 };
 async function importPDF(file?:File){
  if(!file||busy)return;
  if(file.type!=='application/pdf'&&!file.name.toLowerCase().endsWith('.pdf')){
   setMessage('Selecione um PDF.');return;
  }
  const controller=new AbortController();processing.current=controller;
  setBusy(true);setMessage('Abrindo PDF...');
  try{
   const result=await importMagazine(file,quality,controller.signal,progress);
   source.current=file;setDoc({name:file.name,...result});setSpread(-1);setPreviewOpen(false);
   setTitle(file.name.replace(/\.pdf$/i,''));setSections([{id:'intro',label:'INTRODUÇÃO',page:1}]);
   const review=Object.values(result.units).filter(unit=>unit.needsReview).length;
   setMessage(`${result.pages.length} páginas convertidas.${review? ` ${review} trecho(s) com revisão sugerida.`:''}`);
  }catch(error){
   setMessage(controller.signal.aborted?'Importação cancelada.':`Erro: ${error instanceof Error?error.message:String(error)}`);
  }finally{processing.current=undefined;setBusy(false)}
 }
 function changeSection(id:string,patch:Partial<Section>){setSections(s=>s.map(x=>x.id===id?{...x,...patch}:x))}
 function reorder(i:number,dir:number){setSections(s=>{const a=[...s],j=i+dir;if(j<0||j>=a.length)return s;[a[i],a[j]]=[a[j],a[i]];return a})}
 function sanitizeHtml(html:string){const template=document.createElement('template');template.innerHTML=html;const allowed=new Set(['P','BR','H1','H2','H3','H4','STRONG','B','EM','I','U','UL','OL','LI','A','BLOCKQUOTE','DIV','SPAN']);const clean=(node:Node)=>{for(const child of Array.from(node.childNodes)){if(child.nodeType===Node.COMMENT_NODE){child.remove();continue}if(child.nodeType!==Node.ELEMENT_NODE)continue;const e=child as HTMLElement;if(!allowed.has(e.tagName)){const txt=document.createTextNode(e.textContent||'');e.replaceWith(txt);continue}for(const a of Array.from(e.attributes)){if(!(e.tagName==='A'&&a.name==='href'&&/^(https?:|mailto:)/i.test(a.value)))e.removeAttribute(a.name)}if(e.tagName==='A'){e.setAttribute('rel','noopener noreferrer');e.setAttribute('target','_blank')}clean(e)}};clean(template.content);return template.innerHTML}
 function makeHTML(sources:string[]){if(!doc)return '';const clean=sections.filter(s=>s.label.trim()&&Number.isInteger(s.page)&&s.page>=1&&s.page<=count).sort((a,b)=>a.page-b.page);const data={title,pages:sources,readingBlocks:Object.fromEntries(Object.entries(doc.units).map(([index,unit])=>[index,publishableBlocks(unit)])),width:doc.width,height:doc.height,background,navigationColor,duration,sections:clean,aboutHtml:sanitizeHtml(aboutHtml)};const json=JSON.stringify(data).replace(/</g,'\\u003c').replace(/\u2028/g,'\u2028').replace(/\u2029/g,'\u2029');return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${viewerCSS}</style></head><body><main id="magazine-root"></main><script>window.MAGAZINE_DATA=${json};</script><script>${viewerBundle.replace(/<\/script/gi,'<\\/script')}</script></body></html>`}
 const [previewSources,setPreviewSources]=useState<string[]>([]);
 const previewPages=previewOpen?doc?.pages:undefined;
 useEffect(()=>{
  if(!previewPages){setPreviewSources([]);return}
  const sources=previewPages.map(page=>URL.createObjectURL(page));
  setPreviewSources(sources);
  return ()=>sources.forEach(source=>URL.revokeObjectURL(source));
 },[previewPages]);
 async function exportWeb(standalone=false){
  if(!doc)return;
  if(viewerBundle.includes('Arquivo gerado automaticamente')){setMessage('A edição ainda está sendo preparada. Tente novamente.');return}
  try{
   setBusy(true);setMessage('Preparando pacote web...');
   const archive=standalone?await makeStandalone(doc.pages,makeHTML):await makeWebArchive(doc.pages,makeHTML);
   const url=URL.createObjectURL(archive);
   const link=document.createElement('a');
   link.href=url;link.download=(title.trim().replace(/[^\p{L}\p{N}_-]+/gu,'-')||'revista')+(standalone?'.html':'.zip');
   link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
   setMessage(`${standalone?'HTML offline pronto':'Pacote web pronto para publicar'} (${(archive.size/1048576).toFixed(1)} MB).`);
  }catch(error){setMessage(`Erro ao exportar: ${error instanceof Error?error.message:String(error)}`)}finally{setBusy(false)}
 }

 const firstPage=spread<0?0:spread*2+1;
 const unit=doc?.units[firstPage];
 function saveUnit(revised:ReadingUnit){
  setDoc(current=>current?{...current,units:{...current.units,[firstPage]:revised}}:current);
 }
 async function reprocess(){
  if(!doc||!unit||!source.current||busy)return;
  const protectedText=unit.reviewed||unit.edited||unit.blocks.some(block=>block.source==='manual');
  if(protectedText&&!window.confirm('Substituir as correções e a revisão deste trecho pela nova extração?'))return;
  const controller=new AbortController();processing.current=controller;
  setBusy(true);
  try{
   const result=await reprocessRange(source.current,unit.pages,controller.signal,progress,doc.decorations);
   if(result.issue){setMessage(`OCR incompleto. ${result.issue}`);return}
   saveUnit(applyExtraction(unit,result,protectedText));
   setMessage('Trecho reprocessado.');
  }catch(error){setMessage(controller.signal.aborted?'Reprocessamento cancelado.':`Erro: ${error instanceof Error?error.message:String(error)}`)}
  finally{processing.current=undefined;setBusy(false)}
 }
 return <div className="app"><aside className="sidebar"><header className="brand"><div className="brand-icon"><BookOpen size={22}/></div><div><strong>Magazine Studio</strong><small>CRIAÇÃO · EDIÇÃO · LEITURA</small></div></header>
 <section className="sidebar-section"><div className="section-label"><span>01</span> DOCUMENTO</div><input ref={input} type="file" accept=".pdf,application/pdf" hidden onChange={e=>{const file=e.currentTarget.files?.[0];e.currentTarget.value='';void importPDF(file)}}/><button className="upload" disabled={busy} onClick={()=>input.current?.click()}><UploadCloud size={24}/><strong>{doc?'Substituir PDF':'Selecionar PDF'}</strong><small>Importar páginas da revista</small></button>{doc&&<div className="file"><FileText size={18}/><div><strong>{doc.name}</strong><small>{count} páginas</small></div><Check size={16} className="success"/></div>}</section>
 <section className="sidebar-section"><div className="section-label"><span>02</span> IDENTIDADE VISUAL</div><label className="field">Título<input value={title} onChange={e=>setTitle(e.target.value)}/></label><label className="field">Cor do fundo<div className="color-field"><input type="color" value={background} onChange={e=>setBackground(e.target.value)}/><span>{background}</span></div></label><label className="field">Cor do menu<div className="color-field"><input type="color" value={navigationColor} onChange={e=>setNavigationColor(e.target.value)}/><span>{navigationColor}</span></div></label><label className="field">Duração da virada <b>{duration} ms</b><input type="range" min="350" max="1700" step="50" value={duration} onChange={e=>setDuration(Number(e.target.value))}/></label><label className="field">Qualidade do PDF <b>{quality.toFixed(1)}×</b><input type="range" min=".8" max="4.8" step=".2" value={quality} onChange={e=>setQuality(Number(e.target.value))}/><small>Aplica-se na próxima importação, até 2.400 px no lado maior.</small></label></section>
 <section className="sidebar-section"><div className="section-label"><span>03</span> SEÇÕES DO MENU</div><p className="section-help">Dê um nome a cada parte da revista e indique onde ela começa.</p>{sections.map((s,i)=><div className="section-editor" key={s.id}><input aria-label="Nome da seção" value={s.label} onChange={e=>changeSection(s.id,{label:e.target.value})}/><input aria-label="Página inicial" type="number" min="1" max={count||999} value={s.page} onChange={e=>changeSection(s.id,{page:Number(e.target.value)})}/><button title="Mover para cima" onClick={()=>reorder(i,-1)} disabled={i===0}><ArrowUp size={14}/></button><button title="Mover para baixo" onClick={()=>reorder(i,1)} disabled={i===sections.length-1}><ArrowDown size={14}/></button><button title="Excluir seção" onClick={()=>setSections(a=>a.filter(x=>x.id!==s.id))}><Trash2 size={14}/></button></div>)}<button className="add-section" onClick={()=>setSections(a=>[...a,{id:crypto.randomUUID(),label:'NOVA SEÇÃO',page:Math.min(count||1,Math.max(1,(a.at(-1)?.page||0)+2))}])}><Plus size={16}/> Adicionar seção</button></section>
 <section className="sidebar-section"><div className="section-label"><span>04</span> SOBRE A EDIÇÃO</div><p className="section-help">Apresente a revista, seus autores, contexto e créditos.</p><div className="rich-toolbar"><button onMouseDown={e=>e.preventDefault()} onClick={()=>document.execCommand('bold')}>B</button><button onMouseDown={e=>e.preventDefault()} onClick={()=>document.execCommand('italic')}><i>I</i></button><button onMouseDown={e=>e.preventDefault()} onClick={()=>document.execCommand('formatBlock',false,'h2')}>H2</button><button onMouseDown={e=>e.preventDefault()} onClick={()=>document.execCommand('insertUnorderedList')}>Lista</button><button onMouseDown={e=>e.preventDefault()} onClick={()=>{const url=prompt('URL (https://...)');if(url&&/^https?:\/\//i.test(url))document.execCommand('createLink',false,url)}}>Link</button></div><div className="rich-editor" contentEditable suppressContentEditableWarning onInput={e=>setAboutHtml(e.currentTarget.innerHTML)} dangerouslySetInnerHTML={{__html:aboutHtml}}/></section>
 {unit&&<AccessibilityEditor unit={unit} busy={busy} previous={spread>=0?()=>setSpread(spread-1):undefined}
  next={spread<maxSpread?()=>setSpread(spread+1):undefined} onChange={saveUnit} reprocess={reprocess}/>}
 <div className="sidebar-bottom"><div className="offline"><Check size={15}/> Tudo pronto para compartilhar</div><button className="export" disabled={!doc||busy} onClick={()=>exportWeb()}><Download size={18}/> Baixar pacote web (.zip)</button><small className="hint">Descompacte e publique a pasta em um servidor.</small><button className="export" disabled={!doc||busy} onClick={()=>exportWeb(true)}><Download size={18}/> Baixar HTML offline</button></div></aside>
 <main className="main"><div className="topbar"><div><span className="eyebrow">EDIÇÃO / EXPERIÊNCIA IMPRESSA</span><h1>Sua próxima edição.</h1></div><div className="top-right"><span className="status-dot"/>{doc?'Edição pronta':'Aguardando originais'}</div></div>
 <div className="workspace editorial-workspace" style={{background,color:navigationColor}}>{!doc?<div className="empty"><BookOpen size={65} strokeWidth={1}/><h2>Coloque sua revista em movimento.</h2><p>Traga o PDF. A gente cuida das folhas, da leitura e da experiência editorial.</p><button onClick={()=>input.current?.click()} disabled={busy}><UploadCloud size={18}/> Enviar originais</button></div>:<div className="editorial-preview"><div className="preview-placeholder"><BookOpen size={46}/><h2>{title}</h2><p>{count} páginas prontas · {sections.length} seções</p><button className="preview-action" onClick={()=>setPreviewOpen(true)}>Folhear esta edição</button></div></div>}</div>
 {previewOpen&&doc&&<div className="preview-modal"><div className="preview-modal-bar"><strong>Prévia da edição</strong><button onClick={()=>setPreviewOpen(false)}>Fechar ×</button></div><iframe title="Prévia da revista" allowFullScreen sandbox="allow-scripts allow-same-origin allow-downloads allow-orientation-lock" srcDoc={previewSources.length?makeHTML(previewSources):undefined}/></div>}
 <div className="bottom"><div className="navigation"><button disabled={!doc||busy||spread<0} onClick={()=>setSpread(s=>s-1)}><ChevronLeft size={21}/></button><span>{!doc?'Nenhuma revista':spread<0?'Capa':`Páginas ${spread*2+2}–${Math.min(spread*2+3,count)}`}</span><button disabled={!doc||busy||spread>=maxSpread} onClick={()=>setSpread(s=>s+1)}><ChevronRight size={21}/></button></div><div className="status">{busy&&<LoaderCircle className="spin" size={15}/>} {message||'Pronto para criar'} {busy&&processing.current&&<button type="button" onClick={()=>processing.current?.abort()}>Cancelar</button>}</div></div></main></div>
}
createRoot(document.getElementById('root')!).render(<App/>);
