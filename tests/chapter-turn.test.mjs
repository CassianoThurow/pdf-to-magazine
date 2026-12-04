import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { Texture, Vector3 } from 'three';
import { addChapterTurn } from '../scripts/leafthrough-chapter-turn.mjs';

const entry = import.meta.resolve('leafthrough');
const entrySource = await readFile(new URL(entry), 'utf8');
const enginePath = entrySource.match(/from "(\.\/chunk-[^"]+\.js)"/)[1];
const engineSource = await readFile(new URL(enginePath, entry), 'utf8');
const patched = addChapterTurn(engineSource).replaceAll('from "three"', `from "${import.meta.resolve('three')}"`);
const { LeafThrough, SpreadEngine, resolveSettings, sharedResources } =
  await import(`data:text/javascript;base64,${Buffer.from(patched).toString('base64')}`);

test('chapter jumps use one native flight with the origin and destination faces', () => {
  const textures = Array.from({length: 16}, () => new Texture());
  const engine = new SpreadEngine({
    settings: resolveSettings({motion:{jitter:false}}, 'spread', false),
    textures, blank: new Texture(), pattern: new Texture(),
    position: 1,
    input: {element: new EventTarget()},
    metrics: {dragWidth: 1},
    shared: sharedResources({}),
    shading: {spineContact:{value:new Vector3()}},
    requestFrame() {},
  });
  engine.flip(true);
  const nativeFlipDuration = engine.flights[0].duration;
  engine.jumpTo(1);

  for (const [origin, target, front, back, stationaryPage] of [[1, 6, 2, 11, 1], [6, 1, 2, 11, 12]]) {
    engine.turnChapter(target);
    assert.equal(engine.position, target);
    assert.equal(engine.chapterOrigin, origin);
    assert.equal(engine.flights.length, 1);
    const [flight] = engine.flights;
    assert.equal(flight.duration, nativeFlipDuration);
    engine.update(flight.start + flight.duration / 2);
    assert.ok(Math.abs(engine.sheets[flight.index].progress - .5) < 1e-8);
    assert.equal(engine.sheets.filter(sheet => sheet.progress > 0 && sheet.progress < 1).length, 1);
    const face = engine.sheets[flight.index].uniforms;
    engine.renderChapter(() => {
      assert.equal(face.uFront.value, textures[front]);
      assert.equal(face.uBack.value, textures[back]);
      const stationary = engine.sheets[flight.index + (target > origin ? -1 : 1)].uniforms;
      assert.equal((target > origin ? stationary.uBack : stationary.uFront).value, textures[stationaryPage]);
    });
    assert.equal(face.uFront.value, textures[flight.index * 2]);
    assert.equal(face.uBack.value, textures[flight.index * 2 + 1]);
    engine.update(flight.start + flight.duration + 1);
    assert.equal(engine.turning, false);
    assert.equal(engine.chapterOrigin, undefined);
    assert.equal(engine.position, target);
  }
  engine.dispose();
});

test('chapter navigation skips animation with reduced motion or flat pages', () => {
  const view = {
    settings: {layout:'spread', motion:{reduced:false}},
    engine: {position:0, turnChapter: target => calls.push(['turn', target]), jumpTo: target => calls.push(['jump', target])},
  };
  const calls = [];
  const magazine = {view, riffle:{stop() {}}, options:{pages:Array(16)}, pageToPosition:LeafThrough.prototype.pageToPosition};
  const goToChapter = () => LeafThrough.prototype.goTo.call(magazine, 11, {singleTurn:true});
  goToChapter();
  view.settings.motion.reduced = true;
  goToChapter();
  view.settings.motion.reduced = false;
  delete view.engine.turnChapter;
  goToChapter();
  assert.deepEqual(calls, [['turn', 6], ['jump', 6], ['jump', 6]]);
});
