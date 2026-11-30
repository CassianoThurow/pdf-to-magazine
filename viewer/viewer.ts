import {selectReadingContent,type ReadingBlock} from '../src/reading-blocks';
import { appendReadingContent } from './reading-content';
import {installOrientationControl} from './orientation';
import {LeafThrough,type PageChangeDetail} from 'leafthrough';
import {installMagnifier} from './magnifier';

type Section={id:string;label:string;page:number};
type MagazineData={title:string;pages:string[];pageTexts?:string[];spreadTexts?:Record<number,string>;readingBlocks?:Record<number,ReadingBlock[]>;width:number;height:number;background:string;duration:number;sections:Section[];navigationColor:string;aboutHtml?:string};
declare global {interface Window {MAGAZINE_DATA?:MagazineData;MagazineViewer?:{mount:(element:HTMLElement,data:MagazineData)=>void}}}
const make=<Tag extends keyof HTMLElementTagNameMap>(tag:Tag,cls='')=>{const e=document.createElement(tag);e.className=cls;return e};

function mount(root:HTMLElement,data:MagazineData){
 root.replaceChildren();root.className='magazine-root';root.style.setProperty('--bg',data.background||'#101010');root.style.setProperty('--ink',data.navigationColor||'#fff');
 const header=make('header','magazine-header'),nav=make('nav','magazine-nav');nav.setAttribute('aria-label','Capítulos');header.append(nav);
 const readingButton=make('button','magazine-reading-trigger');readingButton.textContent='Aa';readingButton.setAttribute('aria-label','Abrir modo de leitura acessível');readingButton.title='Modo leitura';
 const aboutButton=make('button','magazine-about-trigger');aboutButton.textContent='SOBRE';header.append(nav,aboutButton);root.append(header,readingButton);
 const stage=make('div','magazine-stage'),frame=make('div','magazine-frame'),surface=make('div','magazine-surface loading');frame.append(surface);stage.append(frame);stage.setAttribute('aria-label','Visualização da revista');root.append(stage);
 const footer=make('footer','magazine-footer'),prev=make('button','magazine-arrow'),next=make('button','magazine-arrow'),counter=make('span','magazine-counter'),full=make('button','magazine-fullscreen');
 const magnify=make('button','magazine-magnify');
 magnify.append(make('span','magazine-magnify-icon'));
 magnify.setAttribute('aria-label','Lupa de leitura');magnify.setAttribute('aria-pressed','false');magnify.title='Lupa de leitura';
 prev.textContent='←';next.textContent='→';full.textContent='TELA CHEIA';prev.setAttribute('aria-label','Página anterior');next.setAttribute('aria-label','Próxima página');full.setAttribute('aria-label','Alternar tela cheia');counter.setAttribute('aria-live','polite');counter.setAttribute('aria-atomic','true');footer.append(prev,counter,next,magnify,full);root.append(footer);
 const rotate=make('button','magazine-rotate'),orientationStatus=make('span','magazine-orientation-status');
 rotate.type='button';rotate.textContent='↻';
 orientationStatus.setAttribute('role','status');
 magnify.after(rotate);footer.append(orientationStatus);
 const lifetime=new AbortController();
 installOrientationControl(root,rotate,orientationStatus,lifetime.signal);
 const retryPage=make('button','magazine-retry');
 retryPage.type='button';retryPage.textContent='Recarregar imagens';retryPage.hidden=true;
 footer.append(retryPage);
 const overlay=make('div','magazine-drawer-overlay'),drawer=make('aside','magazine-drawer'),drawerHead=make('div','magazine-drawer-head'),drawerTitle=make('h2');drawerTitle.textContent='Sobre';
 const close=make('button','magazine-drawer-close');close.textContent='×';close.setAttribute('aria-label','Fechar Sobre');drawerHead.append(drawerTitle,close);
 const aboutBody=make('div','magazine-drawer-content');aboutBody.innerHTML=data.aboutHtml||'<p>Informações sobre esta publicação.</p>';drawer.append(drawerHead,aboutBody);root.append(overlay,drawer);
 const openAbout=()=>{overlay.classList.add('visible');drawer.classList.add('visible');close.focus()},closeAbout=()=>{overlay.classList.remove('visible');drawer.classList.remove('visible')};aboutButton.onclick=openAbout;close.onclick=closeAbout;overlay.onclick=closeAbout;
 const readingDrawer=document.createElement('dialog');
 readingDrawer.className='magazine-reading-drawer';
 readingDrawer.setAttribute('aria-labelledby','magazine-reading-title');
 const readingHead=make('div','magazine-reading-head'),readingTitle=make('h2');
 readingTitle.id='magazine-reading-title';readingTitle.textContent='Modo leitura';
 const readingTools=make('div','magazine-reading-tools'),smaller=make('button'),larger=make('button'),contrast=make('button'),readingClose=make('button');
 smaller.textContent='A−';larger.textContent='A+';contrast.textContent='◐';readingClose.textContent='×';
 smaller.setAttribute('aria-label','Diminuir texto');larger.setAttribute('aria-label','Aumentar texto');
 contrast.setAttribute('aria-label','Alto contraste');contrast.setAttribute('aria-pressed','false');
 readingClose.setAttribute('aria-label','Fechar modo leitura');readingClose.setAttribute('autofocus','');
 readingTools.append(smaller,larger,contrast,readingClose);readingHead.append(readingTitle,readingTools);
 const readingNav=make('div','magazine-reading-navigation');
 const readingPrev=make('button'),readingNext=make('button'),readingPosition=make('span');
 readingPrev.type='button';readingNext.type='button';
 readingPrev.textContent='← Anterior';readingNext.textContent='Próxima →';
 readingPosition.setAttribute('role','status');
 readingNav.append(readingPrev,readingPosition,readingNext);
 const readingBody=make('div','magazine-reading-content');
 readingBody.tabIndex=0;readingBody.setAttribute('aria-labelledby','magazine-reading-page-title');
 readingDrawer.append(readingHead,readingNav,readingBody);root.append(readingDrawer);
 let readingScale=1,currentVisible:number[]=[];
 const showVisibleReadingPages=()=>{
  const visible=currentVisible.length?currentVisible:[0];
  const index=visible[0],last=visible.at(-1)!;
  const {text,blocks}=selectReadingContent(data,visible);
  const section=make('section','magazine-reading-page'),heading=make('h3');
  heading.id='magazine-reading-page-title';heading.textContent=index===last?`Página ${index+1}`:`Páginas ${index+1} e ${last+1}`;heading.tabIndex=-1;
  section.append(heading);
  readingPrev.disabled=index===0;
  readingNext.disabled=last>=data.pages.length-1;
  readingPosition.textContent=readingDrawer.open?heading.textContent:'';
  appendReadingContent(section,text.trim()||'Nenhum texto foi extraído das páginas visíveis.',blocks);
  readingBody.replaceChildren(section);
  readingBody.scrollTop=0;
  return heading;
 };
 readingButton.onclick=()=>{
  const heading=showVisibleReadingPages();
  readingDrawer.showModal();
  heading.focus({preventScroll:true});
 };
 readingClose.onclick=()=>readingDrawer.close();
 const moveReading=(delta:number)=>{
  const edge=delta<0?currentVisible[0]??0:currentVisible.at(-1)??0;
  magazine.goTo(Math.max(0,Math.min(data.pages.length-1,edge+delta)));
 };
 readingPrev.onclick=()=>moveReading(-1);readingNext.onclick=()=>moveReading(1);
 readingDrawer.addEventListener('keydown',event=>{
  if(event.altKey||event.ctrlKey||event.metaKey)return;
  if(event.key==='ArrowLeft'||event.key==='ArrowRight'){
   event.preventDefault();moveReading(event.key==='ArrowLeft'?-1:1);
  }
 });
 readingDrawer.addEventListener('close',()=>readingButton.focus());
 const changeReadingScale=(delta:number)=>{
  readingScale=Math.max(.85,Math.min(1.75,readingScale+delta));
  readingBody.style.setProperty('--reading-scale',String(readingScale));
 };
 smaller.onclick=()=>changeReadingScale(-.15);larger.onclick=()=>changeReadingScale(.15);
 contrast.onclick=()=>contrast.setAttribute('aria-pressed',String(readingDrawer.classList.toggle('high-contrast')));
 const sections=[...(data.sections||[])].filter(s=>s.label?.trim()&&s.page>=1&&s.page<=data.pages.length).sort((a,b)=>a.page-b.page);
 let magazine:LeafThrough;
 const buttons=sections.map(s=>{const b=make('button','magazine-nav-item');b.textContent=s.label;b.onclick=()=>magazine.goTo(s.page-1,{animate:true});nav.append(b);return b});
 const pageImages=data.pages.map((src,i)=>({src,alt:[`Página ${i+1} de ${data.pages.length}`,...(data.readingBlocks?.[i===0?0:i-((i+1)%2)]??[])
  .flatMap(block=>block.type==='image'&&block.pageNumbers.includes(i+1)?[block.text]:[])].join('. '),text:data.pageTexts?.[i]||''}));
 let retryVersion=0;
 const retryImages=(indexes:number[])=>{
  const version=String(++retryVersion);
  let updated=false;
  for(const index of indexes){
   const url=new URL(data.pages[index],document.baseURI);
   if(url.protocol!=='http:' && url.protocol!=='https:')continue;
   url.searchParams.set('revista-retry',version);
   pageImages[index]={...pageImages[index],src:url.href};
   updated=true;
  }
  if(updated)magazine.update({pages:pageImages});
  magazine.retry();
 };
 const failedPages=new Set<number>(), retriedPages=new Set<number>();
 let retryTimer:number|undefined;
 const updateImageError=()=>{
  retryPage.hidden=!currentVisible.some(index=>failedPages.has(index));
  if(retryTimer!==undefined || !currentVisible.some(index=>failedPages.has(index)&&!retriedPages.has(index)))return;
  retryTimer=window.setTimeout(()=>{
   retryTimer=undefined;
   const pending=currentVisible.filter(index=>failedPages.has(index)&&!retriedPages.has(index));
   if(!pending.length)return;
   pending.forEach(index=>retriedPages.add(index));
   retryImages(pending);
  },600);
 };
 retryPage.onclick=()=>retryImages(currentVisible.filter(index=>failedPages.has(index)));
 const updateUI=(detail?:PageChangeDetail)=>{
  const visible=detail?.visiblePages||magazine.visiblePages,page=detail?.page??magazine.page;
  if(visible.length===0)counter.textContent='CAPA';
  else if(visible.length===1)counter.textContent=visible[0]===0?'CAPA':`PÁGINA ${visible[0]+1} / ${data.pages.length}`;
  else counter.textContent=`PÁGINAS ${visible[0]+1}–${visible.at(-1)!+1} / ${data.pages.length}`;
  prev.disabled=page<=0;next.disabled=visible.includes(data.pages.length-1);
  let active=-1;sections.forEach((s,i)=>{if(s.page<=page+1)active=i});buttons.forEach((b,i)=>b.classList.toggle('active',i===active));
  const readingPagesChanged=visible.length!==currentVisible.length || visible.some((index,i)=>index!==currentVisible[i]);
  currentVisible=visible;
  updateImageError();
  if(readingPagesChanged && readingDrawer.open)showVisibleReadingPages();
 };
 const speed=Math.max(.45,Math.min(2.4,850/Math.max(350,data.duration||850)));
 magazine=new LeafThrough(surface,{
  pages:pageImages,layout:'spread',pageAspect:Math.max(.65,Math.min(2.5,(data.height||842)/(data.width||595))),bleed:true,preload:2,maxPixelRatio:2,label:data.title||'Revista',
  paper:{grain:false,showThrough:0,inkGloss:.06,roughness:.85,metalness:0,wrinkles:.2,bulge:.35},
  motion:{speed,curl:1,maxTilt:45,jitter:true,hoverLift:.03,dragDistance:.8,commitThreshold:.2,reducedMotion:window.matchMedia('(prefers-reduced-motion: reduce)').matches},
  interaction:{drag:true,click:true,hold:true,hover:true,keyboard:false},
  formatPageLabel:detail=>detail.visiblePages.length===1?`Página ${detail.visiblePages[0]+1} de ${detail.pageCount}`:`Páginas ${detail.visiblePages.map(p=>p+1).join(' e ')} de ${detail.pageCount}`,
  onReady:()=>{surface.classList.remove('loading');updateUI()},onPageChange:updateUI,
  onPageLoad:page=>{if(failedPages.delete(page))updateImageError()},
  onError:(error,page)=>{
   console.warn('Falha ao carregar a imagem da revista:',error);
   if(page!==undefined){failedPages.add(page);updateImageError();return}
   surface.classList.remove('loading');counter.textContent='ERRO AO CARREGAR REVISTA';
  }
 });
 const magnifier=installMagnifier(stage,magazine,magnify,index=>pageImages[index].src);
 surface.querySelector('canvas')?.addEventListener('webglcontextlost',()=>magazine.update({plain:true}),{once:true});
 magnify.onclick=()=>magnifier.setActive(!magnifier.isActive());
 counter.textContent='PREPARANDO REVISTA';prev.disabled=true;next.disabled=true;
 prev.onclick=()=>magazine.prev();next.onclick=()=>magazine.next();full.onclick=()=>{if(document.fullscreenElement)document.exitFullscreen();else root.requestFullscreen?.()};
 const onKey=(e:KeyboardEvent)=>{if(readingDrawer.open){if(e.key==='Escape'){e.preventDefault();readingDrawer.close()}return}if(e.key==='Escape'){if(drawer.classList.contains('visible'))closeAbout();else magnifier.setActive(false);return}if(drawer.classList.contains('visible')||e.ctrlKey||e.metaKey||e.altKey)return;if(e.key==='ArrowRight'||e.key==='PageDown'){e.preventDefault();magazine.next()}if(e.key==='ArrowLeft'||e.key==='PageUp'){e.preventDefault();magazine.prev()}if(e.key==='Home'){e.preventDefault();magazine.goTo(0)}if(e.key==='End'){e.preventDefault();magazine.goTo(data.pages.length-1)}};
 window.addEventListener('keydown',onKey);window.addEventListener('pagehide',()=>{window.removeEventListener('keydown',onKey);lifetime.abort();window.clearTimeout(retryTimer);magazine.dispose()},{once:true});
}
window.MagazineViewer={mount};if(window.MAGAZINE_DATA){const root=document.getElementById('magazine-root');if(root)mount(root,window.MAGAZINE_DATA)}
