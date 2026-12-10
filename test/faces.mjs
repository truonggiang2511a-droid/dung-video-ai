// node test/faces.mjs — phần chọn chỗ đặt chữ tránh mặt
import assert from 'node:assert/strict';
import {coversFace, pickY} from '../js/faces.js';

const H = 1920;
const face = [{x: 400, y: 800, w: 260, h: 320}];
const box = (y) => ({x: 100, y: H * y - 80, w: 880, h: 160});
const at = (others = []) => (y) => ({box: box(y), others});

assert.ok(coversFace(box(0.47), face));
assert.ok(!coversFace(box(0.2), face));
const y = pickY(box(0.47), face, at(), H);
assert.ok(y !== null && !coversFace(box(y), face));
assert.ok(box(y).y >= H * 0.08 && box(y).y + 160 <= H * 0.66);
// chỗ phía trên mặt đã có khối khác → không đè lên
const busy = {x: 0, y: 0, w: 1080, h: 800};
const y2 = pickY(box(0.47), face, at([busy]), H);
assert.ok(y2 === null || box(y2).y >= 800 - 20);
// mặt chiếm gần hết khung → không có chỗ
assert.equal(pickY(box(0.4), [{x: 0, y: 100, w: 1080, h: 1500}], at(), H), null);
console.log('✅ faces: chọn chỗ né mặt đúng');
