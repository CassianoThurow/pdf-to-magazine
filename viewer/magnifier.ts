import type { LeafThrough } from 'leafthrough';
import { Matrix4, Vector2, Vector4, type Camera, type WebGLRenderer } from 'three';

import { mobileLandscapeQuery } from './orientation.ts';

const zoomLevels = [2, 3, 4, 5, 6];

export function zoomCenter(start: number, span: number, viewport: number, scale: number, focus: number) {
  const margin = Math.min(.5, viewport / (2 * span * scale));
  return start + span * Math.max(margin, Math.min(1 - margin, focus));
}

export function installMagnifier(
  stage: HTMLElement,
  magazine: LeafThrough,
  button: HTMLButtonElement,
  pageSource: (index: number) => string,
) {
  const lens = document.createElement('div');
  lens.className = 'magazine-lens';
  lens.hidden = true;
  lens.setAttribute('aria-hidden', 'true');
  const images = Array.from({ length: 2 }, () => {
    const image = document.createElement('img');
    image.alt = '';
    image.hidden = true;
    lens.append(image);
    return image;
  });
  stage.append(lens);

  const controls = document.createElement('div');
  controls.className = 'magazine-zoom-controls';
  controls.hidden = true;
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', 'Zoom da revista');
  const zoomOut = document.createElement('button');
  zoomOut.type = 'button';
  zoomOut.textContent = '−';
  zoomOut.setAttribute('aria-label', 'Diminuir zoom');
  const zoomIn = document.createElement('button');
  zoomIn.type = 'button';
  zoomIn.textContent = '+';
  zoomIn.setAttribute('aria-label', 'Aumentar zoom');
  const zoomLabel = document.createElement('output');
  controls.append(zoomOut, zoomLabel, zoomIn);
  stage.append(controls);

  // LeafThrough 0.1 draws into its own renderer and exposes no render hook.
  const rendering = magazine as unknown as { renderer: WebGLRenderer | null; needsRender: boolean };
  const renderer = rendering.renderer;
  const render = renderer?.render;
  const size = new Vector2();
  const scissor = new Vector4();
  const projection = new Matrix4();
  const narrowScreen = window.matchMedia('(max-width: 700px), (pointer: coarse)');
  const landscape = window.matchMedia(mobileLandscapeQuery);
  const hitArea = magazine.element.querySelector<HTMLElement>('[data-leafthrough-hit-area]');
  let active = false;
  let zoomIndex = 0;
  let lensCamera: Camera | undefined;
  let sourceCamera: Camera | undefined;
  let point: { x: number; y: number; touch: boolean } | undefined;

  function placeLens(bounds: DOMRect) {
    const area = stage.getBoundingClientRect();
    const grid = hitArea?.getBoundingClientRect();
    if (!point || !grid?.width || !grid.height) return;
    const { x, y } = point;
    const availableLeft = Math.max(bounds.left, area.left);
    const availableRight = Math.min(bounds.right, area.right);
    const availableTop = Math.max(bounds.top, area.top);
    const availableBottom = Math.min(bounds.bottom, area.bottom);
    if (x < Math.max(grid.left, availableLeft) || x >= Math.min(grid.right, availableRight) ||
        y < Math.max(grid.top, availableTop) || y >= Math.min(grid.bottom, availableBottom)) return;

    const mobile = narrowScreen.matches || landscape.matches || point.touch;
    const scale = zoomLevels[zoomIndex];
    const width = Math.min(mobile ? 260 : 384, (availableRight - availableLeft) * (mobile ? .72 : .5), grid.width * scale);
    const height = Math.min(mobile ? 154 : 216, (availableBottom - availableTop) * .5, grid.height * scale);
    const sourceCenter = zoomCenter(grid.left, grid.width, width, scale, (x - grid.left) / grid.width);
    const sourceY = zoomCenter(grid.top, grid.height, height, scale, (y - grid.top) / grid.height);
    const left = Math.max(availableLeft, Math.min(availableRight - width, x - width / 2));
    const touchTop = y - height - 28 >= availableTop ? y - height - 28 : y + 28;
    const top = Math.max(availableTop, Math.min(availableBottom - height, mobile ? touchTop : y - height / 2));
    const right = left + width;
    const bottom = top + height;
    Object.assign(lens.style, {
      left: `${left - area.left}px`, top: `${top - area.top}px`,
      width: `${right - left}px`, height: `${bottom - top}px`,
    });
    lens.hidden = false;
    return { left, right, top, bottom, sourceCenter, sourceY, scale, grid };
  }

  if (renderer && render) {
    renderer.render = function (scene, camera) {
      if (!active || !point || narrowScreen.matches || landscape.matches || point.touch) {
        render.call(this, scene, camera);
        return;
      }
      const bounds = this.domElement.getBoundingClientRect();
      const box = placeLens(bounds);
      lens.hidden = !box;
      render.call(this, scene, camera);
      if (!box) return;

      const sourceX = 2 * (box.sourceCenter - bounds.left) / bounds.width - 1;
      const targetX = 2 * ((box.left + box.right) / 2 - bounds.left) / bounds.width - 1;
      const sourceY = 1 - 2 * (box.sourceY - bounds.top) / bounds.height;
      const targetY = 1 - 2 * ((box.top + box.bottom) / 2 - bounds.top) / bounds.height;
      const offsetX = targetX - box.scale * sourceX;

      projection.set(
        box.scale, 0, 0, offsetX,
        0, box.scale, 0, targetY - box.scale * sourceY,
        0, 0, 1, 0,
        0, 0, 0, 1,
      );
      if (!lensCamera || sourceCamera !== camera) {
        lensCamera = camera.clone();
        sourceCamera = camera;
      } else {
        lensCamera.copy(camera, false);
      }
      lensCamera.projectionMatrix.premultiply(projection);
      lensCamera.projectionMatrixInverse.copy(lensCamera.projectionMatrix).invert();
      this.getSize(size);
      this.getScissor(scissor);
      const scissorTest = this.getScissorTest();
      const scaleX = size.x / bounds.width;
      const scaleY = size.y / bounds.height;
      this.setScissor(
        (box.left - bounds.left) * scaleX,
        (bounds.bottom - box.bottom) * scaleY,
        (box.right - box.left) * scaleX,
        (box.bottom - box.top) * scaleY,
      );
      this.setScissorTest(true);
      try {
        render.call(this, scene, lensCamera);
      } finally {
        this.setScissor(scissor);
        this.setScissorTest(scissorTest);
      }
    };
  }

  function refresh() {
    const useImages = magazine.plain || narrowScreen.matches || landscape.matches || point?.touch;
    if (!useImages) {
      if (!point) lens.hidden = true;
      images.forEach(image => { image.hidden = true; });
      rendering.needsRender = true;
      return;
    }
    lens.hidden = true;
    if (!active || !point) return;
    const box = placeLens(stage.getBoundingClientRect());
    if (!box) return;
    const pages = magazine.visiblePages;
    if (!pages.length) {
      lens.hidden = true;
      return;
    }
    const slotWidth = box.grid.width / pages.length;
    images.forEach((image, index) => {
      const page = pages[index];
      image.hidden = page === undefined;
      if (page === undefined) return;
      const source = pageSource(page);
      if (image.getAttribute('src') !== source) image.src = source;
      Object.assign(image.style, {
        width: `${slotWidth * box.scale}px`, height: `${box.grid.height * box.scale}px`,
        left: `${(box.right - box.left) / 2 + (box.grid.left + index * slotWidth - box.sourceCenter) * box.scale}px`,
        top: `${(box.bottom - box.top) / 2 + (box.grid.top - box.sourceY) * box.scale}px`,
      });
    });
  }

  function updateZoomControls() {
    zoomLabel.value = `${zoomLevels[zoomIndex]}×`;
    zoomOut.setAttribute('aria-disabled', String(zoomIndex === 0));
    zoomIn.setAttribute('aria-disabled', String(zoomIndex === zoomLevels.length - 1));
  }

  function changeZoom(step: number) {
    zoomIndex = Math.max(0, Math.min(zoomLevels.length - 1, zoomIndex + step));
    updateZoomControls();
    refresh();
  }
  zoomOut.onclick = () => changeZoom(-1);
  zoomIn.onclick = () => changeZoom(1);

  function setActive(value: boolean) {
    if (active === value) return;
    active = value;
    const grid = active ? hitArea?.getBoundingClientRect() : undefined;
    point = grid?.width && grid.height
      ? { x: grid.left + grid.width / 2, y: grid.top + grid.height / 2, touch: false }
      : undefined;
    images.forEach(image => { image.hidden = true; });
    button.setAttribute('aria-pressed', String(active));
    stage.classList.toggle('magnifying', active);
    controls.hidden = !active;
    updateZoomControls();
    refresh();
  }

  stage.addEventListener('pointermove', event => {
    if (!active || controls.contains(event.target as Node)) return;
    point = { x: event.clientX, y: event.clientY, touch: event.pointerType !== 'mouse' };
    refresh();
  });
  stage.addEventListener('pointerdown', event => {
    if (!active || controls.contains(event.target as Node) || event.button !== 0) return;
    event.stopPropagation();
    if (event.pointerType === 'touch') stage.setPointerCapture(event.pointerId);
    point = { x: event.clientX, y: event.clientY, touch: event.pointerType !== 'mouse' };
    refresh();
  }, true);
  stage.addEventListener('click', event => {
    if (active && !controls.contains(event.target as Node)) event.stopPropagation();
  }, true);
  const clearPoint = () => {
    if (!point) return;
    point = undefined;
    refresh();
  };
  stage.addEventListener('pointerleave', event => { if (event.pointerType !== 'touch') clearPoint(); });
  stage.addEventListener('pointercancel', clearPoint);
  magazine.addEventListener('pagechange', () => { if (magazine.plain || narrowScreen.matches || landscape.matches || point?.touch) clearPoint(); });
  narrowScreen.addEventListener('change', clearPoint);
  landscape.addEventListener('change', clearPoint);
  return { setActive, isActive: () => active };
}
