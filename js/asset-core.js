// TÀI NGUYÊN AI TẠO — PHẦN LÕI (giai đoạn 2): lọc SVG an toàn, đổi màu, ảnh đệm cho canvas, kho “Của tôi”.
// Tách khỏi assets.js (giao diện + gọi AI) để library.js / timeline.js dùng được mà không kéo theo cả giao diện.
// Sticker mới:
//   kind 'svg'  — {svg (đã lọc), sub: 'icon'|'illus', color (icon: thay currentColor), colors {màu gốc: màu mới} (illus)}
//   kind 'uimg' — {key = mã ảnh trong IndexedDB (files: 'mine:img:<id>'), thumb (dataURL nhỏ cho timeline), color (tông màu, tuỳ chọn)}
// Ảnh vẽ sẵn 1 lần ra canvas (như stickerImage) — chỉ dựng lại khi đổi màu (khoá đệm gồm màu).
import {store} from './store.js';

// ---------- LỌC SVG AN TOÀN ----------
// Chỉ giữ thẻ hình học + thuộc tính hình học/màu. Bỏ script, on*, href, style, class, id, foreignObject, image, use, url(…).
const TAGS = new Set(['svg', 'g', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'ellipse']);
const NUM = /^-?[\d.]+(e-?\d+)?(px)?$/i;
const NUMS = /^[-\d.eE\s,]+$/;
const ATTRS = {
  d: (v) => /^[MmLlHhVvCcSsQqTtAaZz\d\s.,eE+-]+$/.test(v),
  points: (v) => NUMS.test(v),
  viewBox: (v) => NUMS.test(v),
  transform: (v) => /^(\s*(matrix|translate|scale|rotate|skewX|skewY)\s*\([-\d.eE\s,]*\)\s*,?)+$/.test(v),
  'fill-rule': (v) => /^(nonzero|evenodd)$/.test(v),
  'clip-rule': (v) => /^(nonzero|evenodd)$/.test(v),
  'stroke-linecap': (v) => /^(butt|round|square)$/.test(v),
  'stroke-linejoin': (v) => /^(miter|round|bevel)$/.test(v),
};
for (const k of ['cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'width', 'height', 'x1', 'y1', 'x2', 'y2', 'stroke-width', 'stroke-miterlimit', 'opacity', 'fill-opacity', 'stroke-opacity']) ATTRS[k] = (v) => NUM.test(v.trim());
const COLOR_ATTRS = ['fill', 'stroke'];
const LIMITS = {icon: {shapes: 40, len: 8000}, illus: {shapes: 120, len: 30000}};

let cctx = null;
// màu bất kỳ (tên, rgb, #abc) → #rrggbb; không phải màu → ''
export function normColor(c) {
  c = String(c || '').trim();
  if (!c || c.length > 40 || /url|var|expression|calc|attr/i.test(c)) return '';
  if (!cctx) cctx = document.createElement('canvas').getContext('2d');
  cctx.fillStyle = '#010203';
  cctx.fillStyle = c;
  const v = String(cctx.fillStyle).toLowerCase();
  if (v === '#010203' && c.toLowerCase() !== '#010203') return '';
  if (v.startsWith('#')) return v;
  const m = v.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  return m ? '#' + [m[1], m[2], m[3]].map((x) => (+x).toString(16).padStart(2, '0')).join('') : '';
}

// trả {svg, colors, shapes, dropped} — svg là chuỗi dựng LẠI từ đầu (không dùng lại nút của tài liệu gốc)
export function sanitizeSvg(src, kind = 'illus') {
  const lim = LIMITS[kind] || LIMITS.illus;
  src = String(src || '').trim();
  if (!src || src.length > lim.len * 2) throw new Error('Hình SVG rỗng hoặc quá lớn');
  const doc = new DOMParser().parseFromString(src, 'image/svg+xml');
  const root = doc.documentElement;
  if (!root || root.nodeName.toLowerCase() !== 'svg' || doc.getElementsByTagName('parsererror').length) throw new Error('AI trả hình SVG hỏng');
  const NS = 'http://www.w3.org/2000/svg';
  const out = document.implementation.createDocument(NS, 'svg', null);
  const oroot = out.documentElement;
  const colors = new Set();
  let shapes = 0;
  let dropped = 0;
  const copyAttrs = (from, to, isRoot) => {
    for (const a of [...from.attributes]) {
      const n = a.name;
      const v = a.value;
      if (/^on/i.test(n) || /href|style|class|^id$|xmlns:/i.test(n) || /javascript:|url\s*\(|data:|<|&/i.test(v)) {
        if (n !== 'xmlns') dropped++;
        continue;
      }
      if (COLOR_ATTRS.includes(n)) {
        const t = v.trim();
        if (t === 'none' || t === 'currentColor') to.setAttribute(n, t);
        else {
          const c = normColor(t);
          if (c) {
            to.setAttribute(n, c);
            colors.add(c);
          } else dropped++;
        }
      } else if (ATTRS[n] && ATTRS[n](v)) {
        if (isRoot && (n === 'width' || n === 'height')) continue;
        to.setAttribute(n, v.trim());
      } else if (n !== 'xmlns') dropped++;
    }
  };
  copyAttrs(root, oroot, true);
  if (!oroot.getAttribute('viewBox')) oroot.setAttribute('viewBox', kind === 'icon' ? '0 0 24 24' : '0 0 200 200');
  const walk = (from, to, depth) => {
    for (const ch of [...from.children]) {
      const tag = ch.localName;
      if (!TAGS.has(tag) || tag === 'svg' || depth > 6) {
        dropped++;
        continue;
      }
      if (tag !== 'g' && ++shapes > lim.shapes) {
        dropped++;
        continue;
      }
      const el = out.createElementNS(NS, tag);
      copyAttrs(ch, el);
      to.appendChild(el);
      if (tag === 'g') walk(ch, el, depth + 1);
    }
  };
  walk(root, oroot, 0);
  if (!shapes) throw new Error('Hình SVG không có nét nào dùng được');
  const svg = new XMLSerializer().serializeToString(oroot);
  if (svg.length > lim.len) throw new Error('Hình quá phức tạp — thử mô tả đơn giản hơn');
  return {svg, colors: [...colors], shapes, dropped};
}

// các màu (#rrggbb) có trong SVG đã lọc — bảng màu để khách đổi từng màu
export const svgColors = (svg) => [...new Set((String(svg).match(/(?:fill|stroke)="(#[0-9a-f]{6})"/g) || []).map((x) => x.slice(-8, -1)))];

// SVG với màu của sticker: icon → currentColor = it.color; illus → thay từng màu gốc bằng màu khách chọn
export function coloredSvg(it, size = 320) {
  let s = String(it.svg || '');
  const col = /^#[0-9a-f]{6}$/i.test(it.color || '') ? it.color : '#ffffff';
  s = s.replace(/currentColor/g, col);
  const map = it.colors || {};
  s = s.replace(/(fill|stroke)="(#[0-9a-f]{6})"/g, (m, a, c) => `${a}="${/^#[0-9a-f]{6}$/i.test(map[c] || '') ? map[c] : c}"`);
  // gắn cỡ vẽ (SVG không có width/height thì trình duyệt coi là 300×150)
  return s.replace(/^<svg\b/, `<svg width="${size}" height="${size}"`);
}
export const svgDataUrl = (it, size = 320) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(coloredSvg(it, size));

// ---------- ẢNH ĐỆM CHO CANVAS ----------
const SIZE = 400;
const cache = new Map(); // khoá (gồm màu) → {img, p}
const cacheKey = (it) => (it.kind === 'svg' ? `svg:${it.sub}:${it.color || ''}:${JSON.stringify(it.colors || {})}:${hashStr(it.svg || '')}` : `uimg:${it.key}:${it.color || ''}`);
export function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}
const imgBlobs = new Map(); // mã ảnh → Promise<Blob|null>
export const imgFileKey = (id) => 'mine:img:' + id;
function getImgBlob(id) {
  if (!imgBlobs.has(id)) imgBlobs.set(id, store.getFile(imgFileKey(id)).catch(() => null));
  return imgBlobs.get(id);
}
function loadImage(url) {
  return new Promise((res) => {
    const im = new Image();
    im.decoding = 'async';
    im.onload = () => res(im);
    im.onerror = () => res(null);
    im.src = url;
  });
}
async function build(it) {
  const c = document.createElement('canvas');
  c.width = c.height = SIZE;
  const g = c.getContext('2d');
  if (it.kind === 'svg') {
    const im = await loadImage(svgDataUrl(it, SIZE));
    if (!im) return null;
    g.drawImage(im, 0, 0, SIZE, SIZE);
    return c;
  }
  const blob = await getImgBlob(it.key);
  if (!blob) return null;
  const bm = await createImageBitmap(blob).catch(() => null);
  if (!bm) return null;
  // vừa khung vuông, giữ tỉ lệ (nền trong suốt)
  const s = Math.min(SIZE / bm.width, SIZE / bm.height);
  const w = bm.width * s;
  const h = bm.height * s;
  g.drawImage(bm, (SIZE - w) / 2, (SIZE - h) / 2, w, h);
  bm.close?.();
  if (/^#[0-9a-f]{6}$/i.test(it.color || '')) {
    // tông màu: phủ màu lên chính hình (giữ độ sáng + độ trong) — làm 1 lần trên ảnh đệm, không làm mỗi khung
    g.globalCompositeOperation = 'color';
    g.globalAlpha = 0.75;
    g.fillStyle = it.color;
    g.fillRect(0, 0, SIZE, SIZE);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'destination-in';
    const bm2 = await createImageBitmap(blob);
    g.drawImage(bm2, (SIZE - w) / 2, (SIZE - h) / 2, w, h);
    bm2.close?.();
    g.globalCompositeOperation = 'source-over';
  }
  return c;
}
function rec(it) {
  const k = cacheKey(it);
  let r = cache.get(k);
  if (!r) {
    r = {img: null, p: null};
    r.p = build(it)
      .then((img) => {
        r.img = img;
        notify?.();
        return img;
      })
      .catch(() => null);
    cache.set(k, r);
    if (cache.size > 300) cache.delete(cache.keys().next().value);
  }
  return r;
}
let notify = null;
export function onAssetLoad(fn) {
  notify = fn;
}
export const isAssetSticker = (it) => it?.kind === 'svg' || it?.kind === 'uimg';
// ảnh đã dựng (hoặc null + bắt đầu dựng — khung sau sẽ có)
export function assetImage(it) {
  return rec(it).img;
}
export function preloadAsset(it) {
  return rec(it).p;
}
// ảnh nhỏ cho timeline / bảng sửa
export function assetThumbSrc(it) {
  if (it.kind === 'svg') return svgDataUrl(it, 96);
  return it.thumb || '';
}

// ---------- KHO “CỦA TÔI” (IndexedDB, dùng chung mọi dự án trên máy này) ----------
// 1 bản ghi mục lục ('mine:index' trong kho files) — chữ mẫu + SVG nhỏ (≤ 30 KB); ảnh AI lưu riêng từng file 'mine:img:<id>'.
const IDX = 'mine:index';
let mineCache = null;
export async function listMine() {
  if (!mineCache) mineCache = (await store.getFile(IDX).catch(() => null)) || [];
  return mineCache;
}
async function saveIdx() {
  await store.putFile(IDX, mineCache);
}
export async function addMine(r) {
  await listMine();
  mineCache = [r, ...mineCache.filter((x) => x.id !== r.id)].slice(0, 300);
  await saveIdx();
  return r;
}
export async function updateMine(id, set) {
  await listMine();
  mineCache = mineCache.map((x) => (x.id === id ? {...x, ...set} : x));
  await saveIdx();
}
export async function delMine(id) {
  await listMine();
  const r = mineCache.find((x) => x.id === id);
  mineCache = mineCache.filter((x) => x.id !== id);
  await saveIdx();
  // ảnh AI: chỉ xoá file khi không dự án nào trên máy còn dùng
  if (r?.kind === 'uimg') {
    const used = (await store.listProjects()).some((p) => (p.stickers || []).some((s) => s.kind === 'uimg' && s.key === r.id));
    if (!used) await store.deleteFile(imgFileKey(r.id)).catch(() => {});
  }
}
export async function putMineImage(id, blob) {
  imgBlobs.set(id, Promise.resolve(blob));
  await store.putFile(imgFileKey(id), blob);
}
