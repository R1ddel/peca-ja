/**
 * Recorte da foto da loja: o quadro coberto vira pixels da imagem original.
 *   npx tsx scripts/shop-photo-crop.test.ts
 */
import assert from 'node:assert/strict';
import { clampPan, cropRectFromView, coverScale } from '../utils/shopPhotoCrop';

const square = {
  imageWidth: 1000,
  imageHeight: 1000,
  frameWidth: 200,
  frameHeight: 200,
  zoom: 1,
  panX: 0,
  panY: 0,
};

assert.equal(coverScale(square), 0.2);
const centered = cropRectFromView(square);
assert.equal(centered.originX, 0);
assert.equal(centered.originY, 0);
assert.equal(centered.width, 1000);
assert.equal(centered.height, 1000);

const wide = {
  imageWidth: 1600,
  imageHeight: 900,
  frameWidth: 320,
  frameHeight: 180,
  zoom: 1,
  panX: 0,
  panY: 0,
};
const wideCrop = cropRectFromView(wide);
assert.equal(wideCrop.width, 1600);
assert.equal(wideCrop.height, 900);

const shifted = cropRectFromView({
  imageWidth: 1000,
  imageHeight: 500,
  frameWidth: 200,
  frameHeight: 200,
  zoom: 1,
  panX: 40,
  panY: 0,
});
assert.ok(shifted.originX < 250, `pan para a direita revela o lado esquerdo, veio ${shifted.originX}`);
assert.equal(shifted.height, 500);

const clamped = clampPan({
  imageWidth: 1000,
  imageHeight: 500,
  frameWidth: 200,
  frameHeight: 200,
  zoom: 1,
  panX: 999,
  panY: 0,
});
assert.ok(clamped.panX < 999);

console.log('shop-photo-crop: ok');
