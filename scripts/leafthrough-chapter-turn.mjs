// LeafThrough 0.1.8 only exposes immediate jumps and sequential animated turns.
export function addChapterTurn(source) {
  const spreadStart = source.indexOf('var SpreadEngine = class {');
  if (spreadStart === -1) throw new Error('LeafThrough SpreadEngine not found');
  let spread = source.slice(spreadStart);
  source = source.slice(0, spreadStart);

  function replace(code, before, after) {
    if (code.split(before).length !== 2) throw new Error(`LeafThrough patch mismatch: ${before}`);
    return code.replace(before, after);
  }

  spread = replace(spread, '  jumpTo(position) {', `  turnChapter(target) {
    const origin = this.current;
    const forward = target > origin;
    this.cancelInput();
    this.jumpTo(target + (forward ? -1 : 1));
    this.flip(forward);
    this.chapterTurn = { origin, forward, flight: this.flights[0] };
  }

  get chapterOrigin() {
    const turn = this.chapterTurn;
    return turn && this.flights.includes(turn.flight) ? turn.origin : undefined;
  }

  renderChapter(render) {
    if (this.chapterOrigin === undefined) return render();
    const { origin, forward, flight } = this.chapterTurn;
    const face = forward ? 'uFront' : 'uBack';
    const otherFace = forward ? 'uBack' : 'uFront';
    const side = forward ? -1 : 1;
    const turning = this.sheets[flight.index].uniforms[face];
    const originSheet = this.sheets[forward ? origin : origin - 1];
    const stationary = this.sheets[flight.index + side]?.uniforms[otherFace];
    const originStationary = this.sheets[forward ? origin - 1 : origin];
    const destinationTexture = turning.value;
    const stationaryTexture = stationary?.value;
    const hidden = [];
    turning.value = originSheet.uniforms[face].value;
    if (stationary && originStationary) {
      stationary.value = originStationary.uniforms[otherFace].value;
    } else if (!originStationary) {
      // The cover has no visible stack on the other side of the spine.
      for (let i = flight.index + side; this.sheets[i]; i += side) {
        const mesh = this.sheets[i].mesh;
        if (mesh.visible) {
          hidden.push(mesh);
          mesh.visible = false;
        }
      }
    }
    try {
      render();
    } finally {
      turning.value = destinationTexture;
      if (stationary) stationary.value = stationaryTexture;
      for (const mesh of hidden) mesh.visible = true;
    }
  }

  jumpTo(position) {
    this.chapterTurn = undefined;`);

  spread = replace(spread,
    '  goTo(page, { animate = false } = {}) {',
    '  goTo(page, { animate = false, singleTurn = false } = {}) {');
  spread = replace(spread, '    if (!animate) {\n      engine.jumpTo(target);', `    if (singleTurn && engine.turnChapter && !this.view.settings.motion.reduced) {
      if (engine.position !== target) engine.turnChapter(target);
      return;
    }
    if (!animate || singleTurn) {
      engine.jumpTo(target);`);
  spread = replace(spread, '    const key = \`${from}:${to}:${around}\`;',
    '    const origin = engine.chapterOrigin;\n    const key = \`${from}:${to}:${around}:${origin}\`;');
  spread = replace(spread, '    this.loader.focus(from, to, around);',
    '    this.loader.focus(from, to, around, origin ?? null);');
  spread = replace(spread, '        this.renderer.render(view.scene, view.camera);', `        if (view.engine.chapterOrigin !== undefined) {
          view.engine.renderChapter(() => this.renderer.render(view.scene, view.camera));
        } else {
          this.renderer.render(view.scene, view.camera);
        }`);

  // Keep the origin spread's textures during the flight, without loading the pages between.
  source = replace(source, '  focus(from, to = from, around = from) {\n    if (this.disposed) return;', `  focus(from, to = from, around = from, chapterOrigin = this.chapterOrigin) {
    if (this.disposed) return;
    this.chapterOrigin = chapterOrigin;`);
  source = replace(source, '      if (!texture || this.distance(i) <= keep || !this.owned.has(texture)) return;', `      if (chapterOrigin != null && (i === 2 * chapterOrigin - 1 || i === 2 * chapterOrigin)) return;
      if (!texture || this.distance(i) <= keep || !this.owned.has(texture)) return;`);
  return source + spread;
}
