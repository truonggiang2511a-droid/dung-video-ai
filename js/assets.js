// TẠO TÀI NGUYÊN BẰNG AI (giai đoạn 2): chữ mẫu, icon nét, hình minh hoạ vector, ảnh minh hoạ (model ảnh) — tạo xong SỬA ĐƯỢC.
//  • Chữ mẫu → chèn thành p.texts thường (bảng chữ có sẵn sửa được: chữ, font, màu, kiểu, cỡ, chuyển động, vị trí).
//  • Icon / hình minh hoạ → sticker kind 'svg' (asset-core.js: lọc SVG an toàn, đổi màu = dựng lại ảnh đệm 1 lần).
//  • Ảnh minh hoạ → sticker kind 'uimg' (OpenAI gpt-image, nền trong suốt, KHOÁ CỦA KHÁCH; ảnh lưu IndexedDB).
//  • Tất cả lưu vào Kho › “Của tôi” (dùng lại ở dự án khác trên máy này).
// Gọi AI: /api/ai mode 'make' (worker.js) — khoá AI của khách nếu có (byok trong thân yêu cầu), không thì AI của app.
// Skill 'taonguyen' (/tao): chat “tạo icon ngôi nhà màu cam” → AI trả op make → app tạo + chèn.
import {hasKey, getKey} from './keys.js';
import {byokCfg, byokReady} from './byok.js';
import {registerSkill} from './skills.js';
import {FONTS, TEXT_STYLES, TEXT_MOTIONS, COLORS, ICONS, drawFrame, W, H, duration} from './render.js';
import {MOTIONS} from './library.js';
import {newText, uid} from './model.js';
import {ensureFont} from './fonts.js';
import {genreOf} from './templates.js';
import {sanitizeSvg, svgColors, svgDataUrl, assetThumbSrc, isAssetSticker, listMine, addMine, delMine, putMineImage} from './asset-core.js';

export {isAssetSticker};
const ui = {ed: null, toast: () => {}, manual: (f) => f(), select: () => {}, renderMedia: () => {}, renderInspector: () => {}};
// main.js gọi 1 lần lúc mở app
export function setAssetUi(o) {
  Object.assign(ui, o);
}
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const HEX = /^#[0-9a-f]{6}$/i;
export const MK_KINDS = [
  ['text', 'Chữ mẫu'],
  ['icon', 'Icon'],
  ['illus', 'Hình minh hoạ vector'],
  ['uimg', 'Ảnh minh hoạ AI'],
];
const KIND_LABEL = {text: 'chữ mẫu', icon: 'icon', illus: 'hình minh hoạ', uimg: 'ảnh minh hoạ'};
const IDEAS = {
  text: ['Chữ GIẢM 50% đỏ nổi bật kiểu sale', 'Tiêu đề MẸO HAY vàng có chữ ký tay', 'Chữ CHỐT ĐƠN neon hồng'],
  icon: ['Ngôi nhà có trái tim', 'Chìa khoá vàng', 'Xe giao hàng chạy nhanh'],
  illus: ['Ngôi nhà mái đỏ có cây xanh', 'Tô phở bốc khói', 'Túi tiền và đồng xu vàng'],
  uimg: ['Hộp quà đỏ thắt nơ vàng', 'Ly cà phê sữa đá', 'Chậu cây xanh nhỏ'],
};

// ---------- GỌI AI ----------
async function callMake(body) {
  let r;
  try {
    r = await fetch('api/ai', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({mode: 'make', ...body, ...(byokCfg() ? {byok: byokCfg()} : {})})});
  } catch (e) {
    throw new Error('Không gọi được máy chủ AI — kiểm tra mạng');
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ? 'AI: ' + j.error : r.status === 503 ? 'AI chưa bật — gõ /connect để dùng AI của bạn' : 'Máy chủ chưa có phần Tạo bằng AI (bản thử cục bộ không có máy chủ)');
  if (!j.item) throw new Error('AI không trả kết quả');
  return j.item;
}
const pick = (v, list, d) => (list.some(([k]) => k === v) ? v : d);
function fontKeys() {
  // gửi danh sách font có dấu cho AI chọn (font cơ bản + font kho hay dùng)
  const all = Object.keys(FONTS);
  const base = all.filter((k) => !FONTS[k].lib);
  return [...base, ...all.filter((k) => FONTS[k].lib)].slice(0, 60);
}
function textItem(o, color) {
  const font = FONTS[o.font] ? o.font : 'anton';
  return {
    lead: String(o.lead || '').slice(0, 30),
    main: String(o.main || 'CHỮ MẪU').slice(0, 40),
    sign: String(o.sign || '').slice(0, 40),
    font,
    style: pick(o.style, TEXT_STYLES, '3d'),
    motion: pick(o.motion, TEXT_MOTIONS, 'pop'),
    color: HEX.test(color || '') ? color : HEX.test(o.color || '') ? o.color : '#ffc61a',
    size: clamp(+o.size || 1, 0.5, 1.6),
    y: clamp(+o.y || 0.2, 0.08, 0.85),
    icon: ICONS[o.icon] ? o.icon : '',
  };
}
// tạo 1 tài nguyên → bản ghi “Của tôi” (đã lưu). opt: {kind, prompt, color, svg, change}
export async function makeAsset(opt) {
  const kind = MK_KINDS.some(([k]) => k === opt.kind) ? opt.kind : 'icon';
  const prompt = String(opt.prompt || '').trim().slice(0, 400);
  if (!prompt) throw new Error('Gõ mô tả thứ cần tạo đã nhé');
  const p = ui.ed?.p;
  const genre = p ? genreOf(p).label : '';
  const base = {id: uid('m'), kind, prompt, at: Date.now()};
  let rec;
  if (kind === 'uimg') rec = {...base, ...(await makeImage(prompt, opt.change))};
  else if (kind === 'text') {
    const o = await callMake({kind, prompt, genre, fonts: fontKeys(), palette: HEX.test(opt.color || '') ? [opt.color] : undefined, base: opt.base});
    const item = textItem(o, opt.color);
    rec = {...base, name: String(o.name || item.main).slice(0, 24), item};
  } else {
    const o = await callMake({kind, prompt, genre, palette: HEX.test(opt.color || '') && kind === 'illus' ? [opt.color] : undefined, svg: opt.svg, change: opt.change});
    const s = sanitizeSvg(o.svg, kind);
    rec = {...base, name: String(o.name || o.label || prompt).slice(0, 30), label: String(o.label || o.name || prompt).slice(0, 30), svg: s.svg, colors: kind === 'illus' ? svgColors(s.svg) : [], dropped: s.dropped};
    if (kind === 'icon') rec.color = HEX.test(opt.color || '') ? opt.color : '#ffffff';
  }
  await ensureFont(rec.item?.font).catch(() => {});
  return addMine(rec);
}
// ảnh minh hoạ nền trong suốt bằng model ảnh OpenAI (khoá của khách, ~0,04–0,05 USD/ảnh)
async function makeImage(prompt, change) {
  if (!hasKey('openai')) throw new Error('Ảnh minh hoạ AI cần khoá OpenAI của bạn — gõ /connect trong ô chat để dán khoá');
  const full = `Sticker-style illustration: ${prompt}${change ? '. Change: ' + change : ''}. Single subject, centered, clean edges, transparent background, no text, no watermark, no frame.`;
  const r = await fetch('api/gen/submit', {method: 'POST', headers: {'content-type': 'application/json', 'x-user-key': getKey('openai')}, body: JSON.stringify({prov: 'openai', model: 'gpt-image-2', input: {prompt: full, size: '1024x1024', quality: 'medium', background: 'transparent'}})});
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.state !== 'done' || !j.b64) throw new Error(j.error || 'Tạo ảnh không được (lỗi ' + r.status + ')');
  const bin = atob(j.b64);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  const blob = new Blob([u8], {type: j.mime || 'image/png'});
  const id = uid('img');
  await putMineImage(id, blob);
  // ảnh nhỏ 96 px cho timeline / Kho
  const bm = await createImageBitmap(blob);
  const c = document.createElement('canvas');
  c.width = c.height = 96;
  const s = Math.min(96 / bm.width, 96 / bm.height);
  c.getContext('2d').drawImage(bm, (96 - bm.width * s) / 2, (96 - bm.height * s) / 2, bm.width * s, bm.height * s);
  bm.close?.();
  return {imgId: id, name: prompt.slice(0, 30), label: prompt.slice(0, 30), thumb: c.toDataURL('image/png')};
}

// ---------- BẢN GHI → MỤC TRÊN TIMELINE ----------
export function recToOp(p, rec, o = {}) {
  const D = duration(p);
  const T = o.start ?? ui.ed?.player?.T ?? 0;
  const dur = clamp(+o.dur || (rec.kind === 'text' ? 3.5 : 2.5), 1, Math.max(1, D));
  const start = clamp(+T || 0, 0, Math.max(0, D - dur));
  if (rec.kind === 'text') {
    const it = newText(start, {...rec.item, ...(HEX.test(o.color || '') ? {color: o.color} : {}), locked: false});
    it.dur = dur;
    return {op: 'add', list: 'texts', item: it};
  }
  const it = {id: uid('s'), key: rec.kind === 'uimg' ? rec.imgId : rec.id, label: rec.label || rec.name, start, dur, x: clamp(+o.x || 0.78, 0.1, 0.9), y: clamp(+o.y || 0.32, 0.1, 0.9), size: 1, motion: rec.kind === 'icon' ? 'pop' : 'bounce', locked: false, mine: rec.id};
  if (rec.kind === 'uimg') Object.assign(it, {kind: 'uimg', thumb: rec.thumb});
  else {
    Object.assign(it, {kind: 'svg', sub: rec.kind, svg: rec.svg});
    if (rec.kind === 'icon') it.color = HEX.test(o.color || '') ? o.color : rec.color || '#ffffff';
    else {
      it.colors = {};
      // khách nói màu → đổi màu chính (màu dùng nhiều nhất) của hình
      if (HEX.test(o.color || '') && rec.colors?.length) it.colors[mainColor(rec.svg) || rec.colors[0]] = o.color.toLowerCase();
    }
  }
  return {op: 'add', list: 'stickers', item: it};
}
function mainColor(svg) {
  const n = {};
  for (const m of String(svg).matchAll(/fill="(#[0-9a-f]{6})"/g)) n[m[1]] = (n[m[1]] || 0) + 1;
  return Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
}
export function insertRec(rec, o = {}) {
  const {ed} = ui;
  const p = ed?.p;
  if (!p?.main) return ui.toast('Thêm video chính trước đã nhé.');
  const op = recToOp(p, rec, o);
  op.item.locked = true;
  ui.manual(() => p[op.list].push(op.item), {lock: false});
  ui.select({type: op.list === 'texts' ? 'text' : 'sticker', id: op.item.id});
  if (matchMedia('(min-width: 900px)').matches) document.querySelector('#side [data-tab="edit"]')?.click();
  return op.item;
}

// ---------- KHO › CỦA TÔI ----------
const st = {kind: 'icon', prompt: '', busy: false, msg: '', err: '', last: null, filter: 'all'};
let mineList = [];
export function minePanel() {
  const busy = st.busy;
  const cost = st.kind === 'uimg' ? `Tốn tiền khoá OpenAI của bạn (~0,05 USD/ảnh)${hasKey('openai') ? '' : ' — <b>chưa có khoá</b>, gõ /connect'}` : `Dùng ${byokReady() ? 'AI của bạn' : 'AI của app'} — vài phần nghìn USD/lần`;
  return `<section class="mk">
    <h5>✦ Tạo bằng AI</h5>
    <div class="seg mk-kind">${MK_KINDS.map(([k, l]) => `<button class="${st.kind === k ? 'on' : ''}" data-mkkind="${k}">${l}</button>`).join('')}</div>
    <textarea class="inp" id="mkPrompt" rows="2" maxlength="400" placeholder="Mô tả ${KIND_LABEL[st.kind]} cần tạo, vd: ${esc(IDEAS[st.kind][0])}">${esc(st.prompt)}</textarea>
    <div class="chips">${IDEAS[st.kind].map((x) => `<button class="chip-b" data-mkidea="${esc(x)}">${esc(x)}</button>`).join('')}</div>
    <p class="hint">${cost}. Tạo xong tự lưu vào “Của tôi” — sửa chữ, màu, cỡ, chuyển động, vị trí như đồ có sẵn.</p>
    <button class="btn primary wide mk-go" data-mkgo ${busy ? 'disabled' : ''}>${busy ? 'Đang tạo…' : '✦ Tạo ' + KIND_LABEL[st.kind]}</button>
    ${st.err ? `<p class="mk-err">${esc(st.err)}</p>` : st.msg ? `<p class="hint">${esc(st.msg)}</p>` : ''}
    ${st.last ? `<div class="mk-last">${cardHtml(st.last, true)}</div>` : ''}
  </section>
  <h5>Của tôi</h5>
  <div class="chips">${[['all', 'Tất cả'], ...MK_KINDS].map(([k, l]) => `<button class="chip-b${st.filter === k ? ' on' : ''}" data-mkfilter="${k}">${l}</button>`).join('')}</div>
  <div class="mk-grid" id="mkGrid"><p class="hint">Đang tải…</p></div>`;
}
function cardHtml(r, big) {
  const prev = r.kind === 'text' ? `<canvas width="240" height="132" data-mktp="${r.id}"></canvas>` : `<img src="${esc(r.kind === 'uimg' ? r.thumb : svgDataUrl({kind: 'svg', sub: r.kind, svg: r.svg, color: r.color}, 96))}" alt="${esc(r.label || r.name)}"${r.kind === 'icon' ? ' class="ic"' : ''}>`;
  return `<div class="mk-it${big ? ' big' : ''}" data-mkid="${r.id}"><button class="mk-prev" data-mkins="${r.id}" title="Chèn tại đầu phát">${prev}</button>
    <small>${esc(r.name || r.label || '')}<i>${KIND_LABEL[r.kind]}</i></small>
    <div class="mk-act"><button class="tag" data-mkins="${r.id}">+ Chèn</button><button class="tag dim" data-mkdel="${r.id}" aria-label="Xoá ${esc(r.name || '')}">Xoá</button></div></div>`;
}
export async function fillMine() {
  mineList = await listMine();
  const grid = document.getElementById('mkGrid');
  if (!grid) return;
  const list = mineList.filter((r) => st.filter === 'all' || r.kind === st.filter);
  grid.innerHTML = list.length ? list.map((r) => cardHtml(r)).join('') : '<p class="hint">Chưa có gì — tạo bằng ô phía trên, hoặc chọn 1 cụm chữ trên video rồi bấm “Lưu thành chữ mẫu của tôi”.</p>';
  drawTextThumbs();
}
function drawTextThumbs() {
  for (const c of document.querySelectorAll('canvas[data-mktp]')) {
    const r = mineList.find((x) => x.id === c.dataset.mktp) || (st.last?.id === c.dataset.mktp ? st.last : null);
    if (!r?.item) continue;
    const go = () => {
      const g = c.getContext('2d');
      const s = 0.2;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, c.width, c.height);
      g.setTransform(s, 0, 0, s, 120 - (s * W) / 2, 66 - s * H * 0.5);
      const fake = {main: {src: 'x', segs: [{in: 0, out: 10}]}, sources: {x: {duration: 10}}, texts: [{...newText(0, r.item), id: 'tp', x: 0.5, y: 0.5, size: Math.min(1, r.item.size || 1) * 1.15, dur: 9}], broll: [], zooms: [], stickers: [], sfx: [], subs: {on: false}, cta: {on: false}};
      drawFrame(g, fake, r.item.motion === 'type' ? 2.5 : 1.8, {main: null});
    };
    go();
    ensureFont(r.item.font).then(go, () => {});
  }
}
async function runMake() {
  if (st.busy) return;
  const prompt = (document.getElementById('mkPrompt')?.value ?? st.prompt).trim();
  st.prompt = prompt;
  if (!prompt) {
    st.err = 'Gõ mô tả trước đã nhé.';
    return ui.renderMedia();
  }
  st.busy = true;
  st.err = '';
  st.msg = '';
  ui.renderMedia();
  try {
    st.last = await makeAsset({kind: st.kind, prompt});
    st.msg = `Đã tạo “${st.last.name}” và lưu vào Của tôi. Bấm hình để chèn.`;
  } catch (e) {
    st.err = e.message;
  }
  st.busy = false;
  ui.renderMedia();
}

// ---------- BẢNG SỬA (icon / hình / ảnh AI) ----------
export function assetInspector(it) {
  const title = it.kind === 'uimg' ? 'Ảnh minh hoạ AI' : it.sub === 'icon' ? 'Icon AI' : 'Hình minh hoạ AI';
  const sw = (list, cur) => `<div class="swatches">${list.map(([hex, name]) => `<button class="sw${(cur || '') === hex ? ' on' : ''}" data-set="color" data-v="${hex}" style="background:${hex || 'transparent'}" aria-label="${esc(name)}">${hex ? '' : '∅'}</button>`).join('')}</div>`;
  const cols = [['#ffffff', 'Trắng'], ...COLORS.map((c) => [c.hex, 'Màu ' + c.name]), ['#111111', 'Đen']];
  let color = '';
  if (it.kind === 'svg' && it.sub === 'icon') color = `<div class="fl"><span>Màu icon</span>${sw(cols, it.color)}</div>`;
  else if (it.kind === 'svg') {
    const pal = svgColors(it.svg);
    color = `<div class="fl"><span>Màu từng phần <small class="fcount">${pal.length} màu</small></span><div class="acols">${pal.map((c) => `<label class="acol" title="Màu gốc ${c}"><input type="color" data-acol="${c}" value="${(it.colors || {})[c] || c}"><i style="background:${c}"></i></label>`).join('')}</div>${Object.keys(it.colors || {}).length ? '<button class="lnk" data-acolreset>Về màu gốc</button>' : ''}</div>`;
  } else color = `<div class="fl"><span>Tông màu</span>${sw([['', 'Màu gốc'], ...cols.slice(1, 7)], it.color)}</div>`;
  return `<h4>${title}${it.label ? ' · ' + esc(it.label) : ''}</h4>
    <div class="stk-prev"><img src="${esc(assetThumbSrc(it))}" alt=""></div>
    ${color}
    <div class="fl"><span>Chuyển động</span><div class="chips">${MOTIONS.map(([k, l]) => `<button class="chip-b${(it.motion || 'pop') === k ? ' on' : ''}" data-set="motion" data-v="${k}">${l}</button>`).join('')}</div></div>
    <label class="fl">Cỡ <output>${Math.round((it.size || 1) * 100)}%</output><input type="range" min="0.4" max="2.2" step="0.05" value="${it.size || 1}" data-num="size"></label>
    <div class="fl"><span>Nhờ AI vẽ lại</span><div class="mk-redraw"><input class="inp" id="aRedraw" maxlength="200" placeholder="vd: mái nhà màu xanh, thêm ống khói"><button class="btn ghost sm" data-aredraw>${ui.redrawing ? 'Đang vẽ…' : '✦ Vẽ lại'}</button></div></div>
    ${it.locked ? '<p class="lockn">Bạn đã sửa tay — AI sẽ không ghi đè chỗ này.</p>' : ''}
    <p class="hint">Kéo hình trên khung xem để đổi vị trí. Kéo hai đầu clip trên timeline để đổi lúc hiện / ẩn.</p>`;
}
// nút trong bảng sửa chữ (main.js chèn)
export const textSaveButton = () => '<button class="btn ghost wide" data-asavetext>☆ Lưu thành chữ mẫu của tôi</button>';

function selected() {
  const {ed} = ui;
  if (!ed?.sel || !ed.p) return null;
  const list = ed.sel.type === 'text' ? ed.p.texts : ed.sel.type === 'sticker' ? ed.p.stickers : null;
  return list?.find((x) => x.id === ed.sel.id) || null;
}
async function redraw() {
  const it = selected();
  const change = document.getElementById('aRedraw')?.value.trim();
  if (!it || !isAssetSticker(it) || ui.redrawing) return;
  if (!change) return ui.toast('Gõ điều muốn AI sửa vào ô “Nhờ AI vẽ lại”.');
  ui.redrawing = true;
  ui.renderInspector();
  ui.toast('AI đang vẽ lại…', 60000);
  try {
    const kind = it.kind === 'uimg' ? 'uimg' : it.sub;
    const old = (await listMine()).find((r) => r.id === it.mine);
    const rec = await makeAsset({kind, prompt: old?.prompt || it.label || change, svg: it.svg, change});
    ui.manual(() => {
      if (rec.kind === 'uimg') Object.assign(it, {key: rec.imgId, thumb: rec.thumb});
      else Object.assign(it, {svg: rec.svg, colors: {}});
      it.mine = rec.id;
    });
    ui.toast('Đã vẽ lại theo yêu cầu (bản mới cũng lưu trong Của tôi).');
  } catch (e) {
    ui.toast(esc(e.message), 6000);
  }
  ui.redrawing = false;
  ui.renderInspector();
}
async function saveText() {
  const it = selected();
  if (!it || ui.ed.sel.type !== 'text') return;
  const item = {lead: it.lead || '', main: it.main || '', sign: it.sign || '', font: it.font, style: it.style, motion: it.motion, color: it.color, size: it.size, y: it.y, icon: it.icon || ''};
  await addMine({id: uid('m'), kind: 'text', name: String(it.main || 'Chữ').slice(0, 24), prompt: '', at: Date.now(), item, own: true});
  ui.toast(`Đã lưu “${esc(item.main)}” vào Kho › Của tôi — dùng được ở mọi dự án.`);
  ui.renderMedia();
}

// ---------- SỰ KIỆN (bắt ở document: bảng Kho + bảng sửa dựng lại liên tục) ----------
let bound = false;
export function bindAssets() {
  if (bound) return;
  bound = true;
  document.addEventListener('click', async (e) => {
    const t = e.target;
    const k = t.closest('[data-mkkind]');
    if (k) {
      st.prompt = document.getElementById('mkPrompt')?.value ?? st.prompt;
      st.kind = k.dataset.mkkind;
      st.err = '';
      return ui.renderMedia();
    }
    const idea = t.closest('[data-mkidea]');
    if (idea) {
      st.prompt = idea.dataset.mkidea;
      const ta = document.getElementById('mkPrompt');
      if (ta) ta.value = st.prompt;
      return;
    }
    if (t.closest('[data-mkgo]')) return runMake();
    const f = t.closest('[data-mkfilter]');
    if (f) {
      st.filter = f.dataset.mkfilter;
      return ui.renderMedia();
    }
    const ins = t.closest('[data-mkins]');
    if (ins) {
      const r = (await listMine()).find((x) => x.id === ins.dataset.mkins);
      if (r) insertRec(r);
      return;
    }
    const del = t.closest('[data-mkdel]');
    if (del) {
      await delMine(del.dataset.mkdel);
      if (st.last?.id === del.dataset.mkdel) st.last = null;
      return ui.renderMedia();
    }
    if (t.closest('[data-asavetext]')) return saveText();
    if (t.closest('[data-aredraw]')) return redraw();
    if (t.closest('[data-acolreset]')) {
      const it = selected();
      if (it) ui.manual(() => (it.colors = {}));
    }
  });
  document.addEventListener('input', (e) => {
    if (e.target.id === 'mkPrompt') st.prompt = e.target.value;
  });
  document.addEventListener('change', (e) => {
    const c = e.target.closest?.('[data-acol]');
    if (!c) return;
    const it = selected();
    if (!it || it.kind !== 'svg') return;
    const v = c.value.toLowerCase();
    ui.manual(() => {
      it.colors = {...(it.colors || {})};
      if (v === c.dataset.acol) delete it.colors[c.dataset.acol];
      else it.colors[c.dataset.acol] = v;
    });
  });
}

// ---------- SKILL “TẠO TÀI NGUYÊN” (/tao) ----------
const COLOR_WORDS = [
  ['xanh lá', '#2ad46a'], ['xanh lục', '#2ad46a'], ['xanh dương', '#2f8cff'], ['xanh biển', '#2f8cff'], ['xanh ngọc', '#2fd2ff'], ['cam', '#ff8a1f'], ['đỏ', '#ff2a2a'], ['vàng', '#ffc61a'],
  ['hồng', '#ff5fb8'], ['tím', '#9a6bff'], ['trắng', '#ffffff'], ['đen', '#111111'], ['nâu', '#8b5a2b'], ['xám', '#9aa0a6'], ['xanh', '#2f8cff'],
];
// hiểu câu “tạo icon ngôi nhà màu cam” trên máy (không cần AI cho phần hiểu lệnh; phần vẽ vẫn cần AI)
export function parseMake(text) {
  let s = ' ' + String(text || '').toLowerCase().normalize('NFC') + ' ';
  const kind = /ảnh/.test(s) ? 'uimg' : /chữ mẫu|chữ|tiêu đề|text/.test(s) ? 'text' : /icon|biểu tượng/.test(s) ? 'icon' : /hình|minh hoạ|minh họa|sticker/.test(s) ? 'illus' : 'icon';
  let color = '';
  const m = s.match(/màu\s+([\p{L} ]+?)(?=[,.]|\s(?:và|có|ở|tại|lúc)\s|\s*$)/u);
  if (m) color = COLOR_WORDS.find(([w]) => m[1].trim().startsWith(w))?.[1] || '';
  if (m) s = s.replace(m[0], ' ');
  const at = s.match(/(?:ở|tại|lúc)\s*(?:giây\s*)?(\d+(?:[.,]\d+)?)\s*(?:s|giây)?/);
  if (at) s = s.replace(at[0], ' ');
  for (const w of ['chữ mẫu', 'ảnh minh hoạ', 'ảnh minh họa', 'hình minh hoạ', 'hình minh họa', 'biểu tượng', 'tiêu đề']) s = s.split(w).join(' ');
  const STOP = new Set(['/tao', 'hãy', 'giúp', 'mình', 'cho', 'tôi', 'tạo', 'vẽ', 'làm', 'thêm', 'một', '1', 'cái', 'chiếc', 'icon', 'sticker', 'hình', 'ảnh', 'chữ', 'nhé', 'nha']);
  const prompt = s.split(/\s+/).filter((w) => w && !STOP.has(w)).join(' ').trim();
  return {kind, color, prompt, start: at ? +at[1].replace(',', '.') : undefined};
}
let lastErr = '';
registerSkill(
  {
    key: 'taonguyen',
    cmd: '/tao',
    name: 'Tạo tài nguyên',
    icon: '✨',
    desc: 'AI tạo chữ mẫu, icon, hình minh hoạ (và ảnh minh hoạ bằng khoá OpenAI của bạn) rồi chèn vào video — tạo xong sửa chữ, màu, cỡ, chuyển động như đồ có sẵn. Không đụng màu video, cảnh, âm thanh.',
    can: ['Chữ mẫu mới theo mô tả (font, kiểu, màu, chuyển động)', 'Icon nét đổi được màu', 'Hình minh hoạ vector — đổi được từng màu', 'Ảnh minh hoạ nền trong suốt (khoá OpenAI)', 'Lưu vào Kho › Của tôi, dùng lại ở dự án khác'],
    quick: [['Icon ngôi nhà cam', 'tạo icon ngôi nhà màu cam'], ['Hình tô phở', 'tạo hình minh hoạ tô phở bốc khói'], ['Chữ GIẢM 50%', 'tạo chữ mẫu GIẢM 50% kiểu sale đỏ']],
    scope: {ops: ['add', 'update', 'remove', 'make'], lists: ['texts', 'stickers']},
    hint: 'Skill Tạo tài nguyên: “tạo icon ngôi nhà màu cam”, “vẽ hình tô phở”, “chữ mẫu CHỐT ĐƠN neon”…',
    alias: ['tao', 'tạo', 'taonguyen', 'make'],
  },
  {
    // AI trả op make → tạo + chèn (app tự gọi AI vẽ)
    async sanitize(p, raw) {
      const out = [];
      lastErr = '';
      for (const o of (raw || []).filter((x) => x?.op === 'make' && x.prompt).slice(0, 3)) {
        try {
          const rec = await makeAsset({kind: o.kind, prompt: o.prompt, color: o.color});
          out.push(recToOp(p, rec, {start: isFinite(+o.start) && o.start !== null && o.start !== '' ? +o.start : undefined, dur: o.dur, color: o.color}));
        } catch (e) {
          lastErr = e.message;
        }
      }
      return out;
    },
    // AI không trả op (hoặc AI chat lỗi) → hiểu lệnh trên máy rồi gọi AI vẽ
    async local(p, text) {
      if (lastErr) {
        const r = {reply: 'Chưa tạo được: ' + lastErr, ops: []};
        lastErr = '';
        return r;
      }
      const m = parseMake(text);
      if (!m.prompt) return {reply: 'Mô tả thứ cần tạo nhé, vd “tạo icon ngôi nhà màu cam”.', ops: []};
      try {
        const rec = await makeAsset(m);
        const op = recToOp(p, rec, m);
        return {reply: `Đã tạo ${KIND_LABEL[rec.kind]} “${rec.name}” và chèn vào video (lưu trong Kho › Của tôi). Chọn để đổi màu, cỡ, chuyển động.`, ops: [op]};
      } catch (e) {
        return {reply: 'Chưa tạo được: ' + e.message, ops: []};
      }
    },
    async context() {
      const mine = await listMine().catch(() => []);
      return {T: Math.round((ui.ed?.player?.T || 0) * 100) / 100, mine: mine.slice(0, 20).map((r) => `${KIND_LABEL[r.kind]}: ${r.name}`)};
    },
    async run() {
      ui.openMine?.();
      return {reply: 'Gõ mô tả thứ cần tạo trong Kho › Của tôi, hoặc nhắn “tạo icon ngôi nhà màu cam”.', ops: []};
    },
  },
);
if (typeof window !== 'undefined') window.__assets = {listMine, makeAsset, parseMake}; // để kiểm thử
