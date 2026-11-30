import type { LeafThrough } from 'leafthrough';
import { Matrix4, Vector2, Vector4, type Camera, type WebGLRenderer } from 'three';

import { mobileLandscapeQuery } from './orientation';

const magnification = 2;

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

    const availableWidth = availableRight - availableLeft;
    const fitScale = Math.min(magnification, availableWidth / grid.width);
    const mobile = narrowScreen.matches || landscape.matches || point.touch;
    const scale = landscape.matches ? 3 : mobile ? magnification : fitScale;
    const width = Math.min(availableWidth, grid.width * scale);
    const height = landscape.matches
      ? Math.min(grid.height * scale, (availableBottom - availableTop) * .9)
      : Math.min(340, (availableBottom - availableTop) * .65);
    const gridCenter = grid.left + grid.width / 2;
    const sourceWidth = width / scale;
    const sourceCenter = grid.left + sourceWidth / 2 +
      (grid.width - sourceWidth) * ((x - grid.left) / grid.width);
    const sourceHeight = height / scale;
    const sourceY = landscape.matches
      ? grid.top + sourceHeight / 2 + (grid.height - sourceHeight) * ((y - grid.top) / grid.height)
      : y;
    const left = Math.max(availableLeft, Math.min(availableRight - width, gridCenter - width / 2));
    const top = Math.max(availableTop, Math.min(availableBottom - height, y - height / 2));
    const right = left + width;
    const bottom = top + height;
    Object.assign(lens.style, {
      left: `${left - area.left}px`, top: `${top - area.top}px`,
      width: `${right - left}px`, height: `${bottom - top}px`,
    });
    lens.hidden = false;
    return { left, right, top, bottom, sourceCenter, sourceY, y, scale, grid };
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
      const y = 1 - 2 * (box.y - bounds.top) / bounds.height;
      const offsetX = targetX - box.scale * sourceX;
      if (Math.abs(box.scale - 1) < .001 && Math.abs(offsetX) < .001) return;

      projection.set(
        box.scale, 0, 0, offsetX,
        0, box.scale, 0, (1 - box.scale) * y,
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
        top: `${(landscape.matches ? (box.bottom - box.top) / 2 : box.y - box.top) + (box.grid.top - box.sourceY) * box.scale}px`,
      });
    });
  }

  function setActive(value: boolean) {
    if (active === value) return;
    active = value;
    point = undefined;
    images.forEach(image => { image.hidden = true; });
    button.setAttribute('aria-pressed', String(active));
    stage.classList.toggle('magnifying', active);
    refresh();
  }

  stage.addEventListener('pointermove', event => {
    if (!active) return;
    point = { x: event.clientX, y: event.clientY, touch: event.pointerType === 'touch' };
    refresh();
  });
  stage.addEventListener('pointerdown', event => {
    if (!active || event.pointerType !== 'touch') return;
    event.stopPropagation();
    stage.setPointerCapture(event.pointerId);
    point = { x: event.clientX, y: event.clientY, touch: event.pointerType === 'touch' };
    refresh();
  }, true);
  stage.addEventListener('click', event => {
    if (active && (event as PointerEvent).pointerType === 'touch') event.stopPropagation();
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
