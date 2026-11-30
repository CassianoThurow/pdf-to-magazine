import { Zip, ZipPassThrough, strToU8 } from 'fflate';

const extensions: Record<string, string> = {
  'image/webp': 'webp',
  'image/png': 'png',
  'image/jpeg': 'jpg',
};

export async function makeWebArchive(
  pages: Blob[],
  makeHTML: (sources: string[]) => string,
): Promise<Blob> {
  const files = pages.map((page, index) => {
    const extension = extensions[page.type];
    if (!extension) throw Error(`Formato de imagem inválido na página ${index + 1}.`);
    return { name: `paginas/${String(index + 1).padStart(3, '0')}.${extension}`, page };
  });
  const chunks: BlobPart[] = [];
  const archive = new Zip((error, chunk) => {
    if (error) throw error;
    chunks.push(chunk as Uint8Array<ArrayBuffer>);
  });
  function addFile(name: string, data: Uint8Array) {
    const file = new ZipPassThrough(name);
    archive.add(file);
    file.push(data, true);
  }

  addFile('index.html', strToU8(makeHTML(files.map(file => `./${file.name}`))));
  addFile('.nojekyll', new Uint8Array());
  for (const { name, page } of files) {
    addFile(name, new Uint8Array(await page.arrayBuffer()));
  }
  archive.end();
  return new Blob(chunks, { type: 'application/zip' });
}

const inlinePages = '__magazine_standalone_pages__';

export async function makeStandalone(pages: Blob[], makeHTML: (sources: string[]) => string) {
  const html = makeHTML([inlinePages]);
  const marker = JSON.stringify([inlinePages]);
  const index = html.indexOf(marker);
  if (index < 0) throw Error('HTML da revista inválido.');
  const parts: BlobPart[] = [html.slice(0, index), '['];
  for (const [pageIndex, page] of pages.entries()) {
    const url = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(Error('Imagem inválida.'));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(page);
    });
    parts.push(pageIndex ? ',' : '', JSON.stringify(url));
  }
  parts.push(']', html.slice(index + marker.length));
  return new Blob(parts, { type: 'text/html;charset=utf-8' });
}
