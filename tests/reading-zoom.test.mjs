import assert from 'node:assert/strict';
import test from 'node:test';
import { zoomCenter } from '../viewer/magnifier.ts';

test('the lens reaches both page edges and keeps its crop inside the paper', () => {
  assert.equal(zoomCenter(100, 600, 480, 2, -1), 220);
  assert.equal(zoomCenter(100, 600, 480, 2, 2), 580);
  assert.equal(zoomCenter(100, 600, 480, 2, .25), 250);
  assert.equal(zoomCenter(100, 200, 480, 2, 0), 200);
});
