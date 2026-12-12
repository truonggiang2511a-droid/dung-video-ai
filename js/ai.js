// AI dựng từ A–Z + sửa theo lời nói. Mọi thay đổi là "op" → con trỏ diễn lại trên timeline rồi mới áp vào dự án.
import {analyzeAudio, findSilences, levels, wav16, thumbs, CUT_PACE, videoFps} from './media.js';
import {duration, tlOfSrc, timelineWords, segStarts, clamp, ICONS, GFX_MAP, slowRateFor, subLines, srcAt} from './render.js';
import {applyOp, describeOp, find, newText, uid, TYPE_OF} from './model.js';
import {genreOf, formatOf} from './templates.js';
import {SFX_MAP} from './sfx.js';
import {MOTIONS, stickerForPhrase, searchLib, loadIndex} from './library.js';
import {PACKS, packsFor, packText, gfxStyle, rotatePack} from './styles.js';
import {recipeOf, recipesFor, industryPlan} from './recipes.js';
import {reviewPlan, kitTour} from './kho-tour.js';
import {stockSearch, stockImport, stockAllowed, stockWant} from './stock.js';
import {ensureFont} from './fonts.js';
import {SKILL_MAP, skillImpl, scopeOps} from './skills.js';
import {localApp, sanitizeApp, appState, answerLocal} from './brain.js';
import {avoidFaces} from './faces.js';
import {byokCfg, byokReady} from './byok.js';
import {hasKey} from './keys.js';

// ---------- Gọi máy chủ ----------
let health = null;
export async function aiHealth() {
  if (health) return byokReady() ? {...health, ai: true, vision: true, byok: true} : health;
  try {
    const r = await fetch('api/health', {cache: 'no-store'});
    health = r.ok ? await r.json() : {ai: false, stt: false, vision: false};
  } catch (e) {
    health = {ai: false, stt: false, vision: false};
  }
  return byokReady() ? {...health, ai: true, vision: true, byok: true} : health;
}
async function api(path, body, isBlob, query = '') {
  const bk = !isBlob ? byokCfg() : null;
  const r = await fetch('api/' + path + query, {
    method: 'POST',
    headers: isBlob ? {'content-type': 'audio/wav'} : {'content-type': 'application/json'},
    body: isBlob ? body : JSON.stringify(bk ? {...body, byok: bk} : body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Máy chủ AI lỗi ' + r.status);
  return j;
}

// ---------- Tiện ích chữ tiếng Việt ----------
export const plain = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd');

// ---------- Kiểm tra op do AI trả về ----------
const OPS = new Set(['cut', 'split', 'add', 'update', 'remove', 'subs', 'cta', 'music', 'look', 'segfx', 'pack']);
const TEXT_KEYS = ['start', 'dur', 'lead', 'main', 'sign', 'font', 'color', 'style', 'size', 'x', 'y', 'icon', 'kind', 'motion'];
const BROLL_KEYS = ['start', 'dur', 'in', 'trans', 'src'];
export function sanitizeOps(p, ops, target) {
  const out = [];
  for (const o of Array.isArray(ops) ? ops : []) {
    if (!o || !OPS.has(o.op)) continue;
    if (o.op === 'add') {
      if (o.list === 'texts') {
        const it = newText(+o.item?.start || 0);
        for (const k of TEXT_KEYS) if (o.item?.[k] !== undefined) it[k] = o.item[k];
        if (it.icon && !ICONS[it.icon]) it.icon = '';
        it.main = String(it.main || '').slice(0, 40);
        out.push({op: 'add', list: 'texts', item: it});
      } else if (o.list === 'broll' && p.sources[o.item?.src]) {
        const src = p.sources[o.item.src];
        const dur = Math.min(+o.item.dur || 3, src.duration);
        out.push({op: 'add', list: 'broll', item: {id: uid('b'), src: src.id, start: +o.item.start || 0, dur, in: Math.max(0, Math.min(+o.item.in || 0, src.duration - dur)), trans: o.item.trans || 'fade', locked: false}});
      } else if (o.list === 'zooms') {
        out.push({op: 'add', list: 'zooms', item: {id: uid('z'), start: +o.item?.start || 0, dur: +o.item?.dur || 2.5, scale: Math.min(1.25, Math.max(1.02, +o.item?.scale || 1.08)), ...(['punch', 'push'].includes(o.item?.kind) ? {kind: o.item.kind} : {})}});
      } else if (o.list === 'stickers' && o.item?.kind === 'gfx' && GFX_MAP[o.item.key]) {
        const it = o.item;
        const pack = PACKS[p.pack] || PACKS.mau1;
        const def = GFX_MAP[it.key].def;
        const g = {id: uid('g'), kind: 'gfx', key: it.key, ...def, ...gfxStyle(pack, it.key), start: Math.max(0, +it.start || 0), dur: clamp(+it.dur || def.dur, 0.3, 600), locked: false};
        if (it.key !== 'hook') delete g.variant;
        else if (['band', 'box', 'line', 'burst', 'bubble'].includes(it.variant)) g.variant = it.variant;
        for (const k of ['x', 'y', 'size']) if (isFinite(it[k])) g[k] = clamp(+it[k], k === 'size' ? 0.4 : 0, k === 'size' ? 2.2 : 1);
        if (/^#[0-9a-f]{6}$/i.test(it.color || '')) g.color = it.color;
        if (it.label) g.label = String(it.label).slice(0, 40);
        if (it.sub) g.sub = String(it.sub).slice(0, 50);
        out.push({op: 'add', list: 'stickers', item: g});
      } else if (o.list === 'stickers' && /^[a-z0-9-]{2,60}$/.test(o.item?.key || '')) {
        const it = o.item;
        out.push({op: 'add', list: 'stickers', item: {id: uid('s'), kind: it.kind === 'icon' ? 'icon' : 'emoji', key: it.key, label: String(it.label || '').slice(0, 30), start: +it.start || 0, dur: Math.min(6, +it.dur || 2.5), x: clamp(+it.x || 0.78, 0.1, 0.9), y: clamp(+it.y || 0.4, 0.1, 0.9), size: clamp(+it.size || 1, 0.4, 2.2), motion: MOTIONS.some(([k]) => k === it.motion) ? it.motion : 'pop', ...(it.kind === 'icon' ? {color: /^#[0-9a-f]{6}$/i.test(it.color || '') ? it.color : '#2f8cff'} : {}), locked: false}});
      } else if (o.list === 'sfx' && SFX_MAP[o.item?.sfx]) {
        const d = SFX_MAP[o.item.sfx];
        out.push({op: 'add', list: 'sfx', item: {id: uid('a'), sfx: d.key, name: d.name, start: Math.max(0, +o.item.start || 0), dur: d.len, vol: clamp(+o.item.vol || 0.5, 0.05, 1.2), locked: false}});
      }
      continue;
    }
    if (o.op === 'update' || o.op === 'remove') {
      const f = find(p, o.id);
      if (!f) continue;
      // Chỗ khách đã sửa tay (khoá) thì AI không đụng, trừ khi khách đang nhờ sửa đúng chỗ đó
      if (f.item.locked && o.id !== target) continue;
      if (o.op === 'update') {
        const keys = f.list === 'texts' ? TEXT_KEYS : f.list === 'broll' ? BROLL_KEYS : f.list === 'stickers' ? ['start', 'dur', 'x', 'y', 'size', 'motion', 'color', 'label', 'sub', 'variant'] : f.list === 'sfx' ? ['start', 'vol'] : ['start', 'dur', 'scale'];
        const set = {};
        for (const k of keys) if (o.set?.[k] !== undefined) set[k] = o.set[k];
        if (Object.keys(set).length) out.push({op: 'update', id: o.id, set});
      } else out.push(o);
      continue;
    }
    if (o.op === 'cut' && isFinite(o.a) && isFinite(o.b) && o.b > o.a) out.push({op: 'cut', a: +o.a, b: +o.b});
    else if (o.op === 'split' && isFinite(o.T)) out.push(o);
    else if (['subs', 'cta', 'music', 'look'].includes(o.op)) out.push(o);
    else if (o.op === 'pack' && packsFor(p.genre).some((x) => x.key === o.key)) out.push({op: 'pack', key: o.key});
    else if (o.op === 'segfx' && Number.isInteger(o.i) && p.main?.segs[o.i] && ['none', 'zoomin', 'whip', 'flash', 'shake', 'glitch'].includes(o.tr)) out.push({op: 'segfx', i: o.i, tr: o.tr});
  }
  return out;
}

// ---------- Kế hoạch dựng khi chưa có AI máy chủ ----------
const PALETTE = ['#ffc61a', '#2f8cff', '#ff5fb8', '#2ad46a', '#9a6bff', '#ff8a1f'];
// Đơn vị đi sau con số → cách hiện trên hình (chỉ đưa số lên hình khi CHÍNH người nói nói ra — luật của Giang)
const UNITS = [
  [/^(ty)$/, 'TỶ', 'price'],
  [/^(trieu|tr)$/, 'TRIỆU', 'price'],
  [/^(nghin|ngan|k)$/, 'K', 'price'],
  [/^(dong|vnd)$/, 'Đ', 'price'],
  [/^(phan)$/, '%', 'pct'],
  [/^%$/, '%', 'pct'],
  [/^(m2|met)$/, 'M²', 'area'],
];
// “3.800” (dấu chấm ngăn nghìn) → 3800; “3,8” → 3.8
const viNum = (s) => (/^\d{1,3}(\.\d{3})+$/.test(s) ? +s.replace(/\./g, '') : +s.replace(',', '.'));
const viFmt = (x) => String(Math.round(x * 100) / 100).replace('.', ',');
// giá: ≥ 1000 triệu → tỷ; ≥ 1000 nghìn → triệu
function priceText(num, unit) {
  const v = viNum(num);
  if (unit === 'TRIỆU' && v >= 1000) return `${viFmt(v / 1000)} TỶ`;
  if (unit === 'K' && v >= 1000) return `${viFmt(v / 1000)} TRIỆU`;
  return unit === 'K' || unit === 'Đ' ? `${num}${unit}` : `${num} ${unit}`;
}
// Mật độ chữ điểm nhấn (khách chọn ở bảng Video): numGap = cách nhau tối thiểu giữa 2 cụm chữ số liệu,
// every = 1 cụm chữ ý chính (không phải số) mỗi bao nhiêu giây video (0 = không thêm), gap = khoảng cách tối thiểu giữa mọi cụm chữ
export const TEXT_DENSITY = {
  it: {label: 'Ít', numGap: 4, every: 0, gap: 4},
  vua: {label: 'Vừa', numGap: 2.2, every: 9, gap: 3},
  nhieu: {label: 'Nhiều', numGap: 2.2, every: 4.5, gap: 2.2},
};
export const densityOf = (p) => TEXT_DENSITY[p.textDensity] || TEXT_DENSITY.vua;
const NOUNS = /^(buoc|meo|cach|ly do|dieu|loai|mon|phong|tang|lau|ngay|thang|nam|phut|gio|nguoi|san pham|mau|size|cai|chiec|hop|goi|kg|km|lan|diem|sao)$/;
export function numberLockups(p, raw = false) {
  const g = p.genre || 'chung';
  const icons = genreOf(p).icons;
  const ws = timelineWords(p);
  const out = [];
  let ci = 0;
  for (let i = 0; i < ws.length; i++) {
    const w = plain(ws[i].w).replace(/[.,!?]$/, '');
    // “199”, “3,8”, “50%”, “399k”, “5tr”
    const mm = w.replace('m²', 'm2').match(/^(\d+(?:[.,]\d+)*)(k|tr|%|m2|m)?$/);
    if (!mm) continue;
    const num = mm[1];
    const next = plain(ws[i + 1]?.w || '').replace(/[.,!?]$/, '');
    const prev = plain((ws[i - 2]?.w || '') + ' ' + (ws[i - 1]?.w || ''));
    const at = ws[i].s;
    const unit = mm[2] === '%' ? UNITS[5] : mm[2] === 'k' ? UNITS[2] : mm[2] === 'tr' ? UNITS[1] : mm[2] === 'm2' || mm[2] === 'm' ? UNITS[6] : UNITS.find(([re]) => re.test(next));
    if (unit && unit[2] === 'price') {
      const lead = /chi con/.test(prev) ? 'chỉ còn' : /giam|sale|khuyen/.test(prev) ? 'giảm còn' : g === 'bds' || g === 'banhang' ? 'giá' : '';
      out.push(newText(at, {kind: 'price', lead, main: priceText(num, unit[1]), color: '#ff2a2a', icon: icons.includes('tag') ? 'tag' : icons[0], dur: 4}));
    } else if (unit && unit[2] === 'pct') {
      out.push(newText(at, {lead: /giam|sale/.test(prev) ? 'giảm' : '', main: `${num.replace('%', '')}%`, color: '#ffc61a', icon: icons.includes('fire') ? 'fire' : icons[0], dur: 3.5}));
    } else if (unit && unit[2] === 'area' && next === 'met' && plain(ws[i + 2]?.w || '').replace(/[.,!?]$/, '') !== 'vuong') {
      // “mặt tiền 5 mét”, “ngang 4 mét” là CHIỀU DÀI, không phải diện tích
      const lead = /mat tien/.test(prev) ? 'mặt tiền' : /ngang/.test(prev) ? 'ngang' : /dai/.test(prev) ? 'dài' : /rong/.test(prev) ? 'rộng' : /hem|duong/.test(prev) ? 'đường' : '';
      out.push(newText(at, {lead, main: `${num} MÉT`, color: '#ffc61a', icon: icons.includes('ruler') ? 'ruler' : icons[0], dur: 3.2}));
    } else if (unit && unit[2] === 'area') {
      out.push(newText(at, {lead: 'diện tích', main: `${num} M²`, color: '#ffc61a', icon: icons.includes('ruler') ? 'ruler' : icons[0], dur: 3.5}));
    } else if (g === 'bds' && /^(phong|tang|lau|tret)$/.test(next)) {
      // nhà đất: “3 phòng ngủ”, “4 tầng”, “1 trệt 2 lầu”
      const W1 = (k) => (ws[i + k]?.w || '').replace(/[.,!?]$/, '');
      let main = `${num} ${W1(1)}`;
      if (next === 'phong' && /^(ngu|tam|khach|wc)$/.test(plain(W1(2)))) main += ' ' + W1(2);
      if (next === 'tret' && /^\d+$/.test(W1(2)) && /^(lau|tang)$/.test(plain(W1(3)))) main += ` ${W1(2)} ${W1(3)}`;
      out.push(newText(at, {main: main.toUpperCase(), color: PALETTE[ci % PALETTE.length], icon: next === 'phong' ? 'bed' : 'house', dur: 3.2}));
      ci++;
    } else if (NOUNS.test(next) && g !== 'bds') {
      // “3 bước”, “5 mẹo”, “2 tầng”… → cụm chữ màu xoay vòng, icon theo thể loại
      out.push(newText(at, {main: `${num} ${ws[i + 1].w.replace(/[.,!?]$/, '')}`.toUpperCase(), color: PALETTE[ci % PALETTE.length], icon: icons[ci % icons.length], dur: 3.2}));
      ci++;
    } else if (g === 'bds' && /^x$/.test(next)) {
      out.push(newText(at, {lead: 'diện tích', main: `${num} X ${ws[i + 2]?.w || ''}`.toUpperCase(), color: '#ffc61a', icon: 'ruler', dur: 3.5}));
    }
  }
  if (raw) return out;
  // không chồng nhau: cụm sau cách cụm trước ≥ 2,2 s (Ít: 4 s); cụm trước tự rút ngắn để nhường chỗ
  const keep = [];
  const numGap = densityOf(p).numGap;
  for (const t of out) {
    const last = keep[keep.length - 1];
    if (last && t.start - last.start < numGap) {
      // giá quan trọng hơn: thay cụm trước nếu cụm trước không phải giá
      if (t.kind === 'price' && last.kind !== 'price') keep[keep.length - 1] = t;
      continue;
    }
    if (last && last.start + last.dur > t.start - 0.15) last.dur = Math.max(2, t.start - 0.15 - last.start);
    keep.push(t);
  }
  return keep;
}

// ---------- Chữ ý chính (không phải số): AI chọn từ lời nói, máy kiểm lại ----------
// Cụm lời để gửi AI: [[giây, câu], …] — mặc định giây trên timeline (đã cắt); truyền ws = lời gốc thì là giây nguồn
export function timelinePhrases(p, ws = timelineWords(p)) {
  const out = [];
  let cur = null;
  ws.forEach((w, i) => {
    const prev = ws[i - 1];
    if (!prev || /[.!?…]$/.test(prev.w) || w.s - prev.e > 0.6 || cur.n >= 18 || (cur.n >= 7 && /[,;:]$/.test(prev.w))) out.push((cur = {s: w.s, n: 0, t: []}));
    cur.t.push(w.w);
    cur.n++;
  });
  return out.map((x) => [+x.s.toFixed(1), x.t.join(' ')]);
}
const tok = (s) => plain(s).replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
// Tìm cụm chữ trong lời (đúng thứ tự, liền nhau) gần mốc giây `near` → [vị trí chữ đầu, số chữ] trong mảng words
function findRun(ws, toks, near, win) {
  let best = null;
  for (let i = 0; i < ws.length; i++) {
    if (Math.abs(ws[i].s - near) > win) continue;
    let ok = true;
    for (let k = 0; k < toks.length; k++) if (tok(ws[i + k]?.w || '').join(' ') !== toks[k]) { ok = false; break; }
    if (ok && (!best || Math.abs(ws[i].s - near) < Math.abs(ws[best].s - near))) best = i;
  }
  return best;
}
const KEY_COLORS = ['#ffffff', '#ffc61a', '#2ad46a', '#2fd2ff', '#ff5fb8'];
// items AI trả về {start, lead, main} → cụm chữ (lấy lại đúng chữ có dấu từ lời chép, bỏ cụm có số / không có trong lời)
export function keyLockups(p, items) {
  const ws = timelineWords(p);
  const D = duration(p);
  const ctaLen = p.cta?.len || 4;
  const out = [];
  for (const it of items || []) {
    const mt = tok(it.main).slice(0, 5);
    if (!mt.length || mt.some((t) => /\d/.test(t))) continue;
    const i = findRun(ws, mt, +it.start || 0, 8);
    if (i === null) continue;
    const at = ws[i].s;
    if (at < 1.2 || at > D - ctaLen - 1.5) continue;
    const main = ws.slice(i, i + mt.length).map((w) => w.w.replace(/[.,!?…:;"“”]/g, '')).join(' ').toUpperCase();
    if (main.length < 2 || main.length > 22) continue;
    // chữ dẫn nhỏ: chỉ giữ khi đúng là mấy chữ ngay trước cụm chính trong lời
    let lead = '';
    const lt = tok(it.lead).slice(0, 3);
    if (lt.length && i >= lt.length && tok(ws.slice(i - lt.length, i).map((w) => w.w).join(' ')).join(' ') === lt.join(' ')) lead = ws.slice(i - lt.length, i).map((w) => w.w.replace(/[.,!?…:;"“”]/g, '')).join(' ').toLowerCase();
    const endW = ws[i + mt.length - 1];
    if (out.some((t) => t.main === main)) continue;
    out.push(newText(+at.toFixed(2), {kind: 'key', lead, main, color: KEY_COLORS[out.length % KEY_COLORS.length], icon: '', dur: +clamp(endW.e - at + 1.6, 2, 3.2).toFixed(2)}));
  }
  return out; // giữ thứ tự ưu tiên của nguồn (mergeLockups lấy từ đầu danh sách)
}
// Không có AI: chọn cụm ý chính theo danh sách từ hay gặp trong video bán hàng / nhà đất / ẩm thực / kiến thức
const KEY_PHRASES = {
  chung: ['mien phi', 'bi mat', 'bi quyet', 'sai lam', 'quan trong', 'luu y', 'dac biet', 'tuyet voi', 'cuc ky', 'nhat dinh'],
  bds: ['so hong rieng', 'chinh chu', 'ban gap', 'cat lo', 'hem xe hoi', 'full noi that', 'so hong', 'so do', 'ho boi', 'sinh loi', 'dong tien', 'ngan hang ho tro', 'vay ngan hang', 'trung tam', 'gan cho', 'noi that', 'view', 'phap ly', 'mat tien'],
  banhang: ['chinh hang', 'bao hanh', 'freeship', 'mien phi giao hang', 'giao hang', 'doi tra', 'khuyen mai', 'giam gia', 'qua tang', 'so luong co han', 'ban chay', 'doc quyen', 'chat luong'],
  amthuc: ['ngon', 'gion', 'dam da', 'thom', 'beo', 'tuoi', 'nong hoi', 'gia truyen', 'dac san', 'bi quyet', 'nuoc dung', 'nuoc cham'],
  kienthuc: ['bi quyet', 'luu y', 'sai lam', 'quan trong', 'meo', 'cach', 'nguyen nhan', 'giai phap', 'ket qua', 'thuc te'],
  vlog: ['tuyet voi', 'dep qua', 'bat ngo', 'lan dau', 'trai nghiem', 'dang thu', 'cuc ky'],
};
export function localKeys(p) {
  const ws = timelineWords(p);
  // thứ tự trong danh sách = độ quan trọng (cụm của thể loại trước, cụm chung sau)
  const pri = [...(KEY_PHRASES[p.genre] || []), ...KEY_PHRASES.chung].map((x, rank) => ({t: x.split(' '), rank}));
  const list = [...pri].sort((a, b) => b.t.length - a.t.length);
  const items = [];
  const used = new Set();
  for (let i = 0; i < ws.length; i++) {
    for (const {t: ph, rank} of list) {
      if (ph.some((t, k) => tok(ws[i + k]?.w || '').join(' ') !== t)) continue;
      const key = ph.join(' ');
      if (used.has(key)) break;
      used.add(key);
      items.push({start: ws[i].s, lead: '', main: ws.slice(i, i + ph.length).map((w) => w.w).join(' '), rank});
      i += ph.length - 1;
      break;
    }
  }
  return keyLockups(p, items.sort((a, b) => a.rank - b.rank));
}
// Gộp chữ số liệu + chữ ý chính theo mật độ: số liệu ưu tiên (giá > số khác > ý chính), cách nhau ≥ gap, tối đa D/every cụm ý chính
export function mergeLockups(p, nums, keys) {
  const den = densityOf(p);
  const D = duration(p);
  const maxKeys = den.every ? Math.max(1, Math.round(D / den.every)) : 0;
  const all = [...nums];
  let nk = 0;
  for (const k of keys) {
    if (nk >= maxKeys) break;
    if (all.some((t) => Math.abs(t.start - k.start) < den.gap)) continue;
    all.push(k);
    nk++;
  }
  all.sort((a, b) => a.start - b.start);
  for (let i = 0; i < all.length - 1; i++) if (all[i].start + all[i].dur > all[i + 1].start - 0.15) all[i].dur = +Math.max(1.5, all[i + 1].start - 0.15 - all[i].start).toFixed(2);
  // CHỮ ĐỨNG LÂU HƠN (5/11, Giang: “text điểm nhấn để lâu thêm 1 tí” — như máy dựng HyperFrames): ít nhất 3 s, giữ thêm ~1 s,
  // tối đa 4,2 s, tới sát chữ sau (cách 0,2 s) và không lấn sang câu kêu gọi cuối video
  const ctaAt = D - (p.cta?.len || 4) - 0.1;
  all.forEach((t, i) => {
    const next = i + 1 < all.length ? all[i + 1].start - 0.2 : Infinity;
    const lim = Math.min(next, t.start < ctaAt ? ctaAt : D) - t.start;
    const want = Math.min(4.2, Math.max(3, t.dur + 1));
    t.dur = +Math.max(Math.min(t.dur, lim), Math.min(want, lim)).toFixed(2);
  });
  return all;
}

// Lời nói → icon BĐS mẫu 1 (lấy từ skill batdongsan-editor, ICON_WORDS) — cụm dài khớp trước, khớp có dấu
const BDS_ICON_WORDS = Object.entries({
  'khu đô thị': 'city', 'đô thị': 'city', 'văn minh': 'city', '5 sao': 'star', 'cao cấp': 'star', 'đẳng cấp': 'star',
  'trường học': 'school', 'trường': 'school', 'bệnh viện': 'hospital', 'công viên': 'park', 'hồ bơi': 'pool',
  'gara': 'garage', 'ô tô': 'car', 'xe hơi': 'car', 'đậu xe': 'garage', 'xe máy': 'bike', 'cổng': 'gate', 'camera': 'cctv',
  'an ninh': 'cctv', 'bảo vệ': 'shield', 'phòng khách': 'sofa', 'nội thất': 'sofa', 'ban công': 'balcony', 'cửa sổ': 'window',
  'trong lành': 'leaf', 'không khí': 'leaf', 'nước': 'drop', 'điện âm': 'bolt', 'điện': 'bolt', 'ánh sáng': 'lamp', 'đèn': 'lamp',
  'kinh doanh': 'shop', 'buôn bán': 'shop', 'cửa hàng': 'shop', 'quán': 'coffee', 'cà phê': 'coffee',
  'giá bán': 'tag', 'thương lượng': 'handshake', 'tỷ': 'money', 'ngân hàng': 'bank', 'vay': 'bank', 'lãi suất': 'percent',
  'sổ hồng': 'cert', 'pháp lý': 'cert', 'hoàn công': 'cert', 'công chứng': 'cert', 'đổ đúc': 'crane', 'xây dựng': 'crane', 'kiên cố': 'shield',
  'phút': 'clock', 'hướng': 'compass', 'diện tích': 'ruler', 'chiều ngang': 'ruler', 'ngang': 'ruler',
  'máy lạnh': 'ac', 'điều hòa': 'ac', 'điều hoà': 'ac', 'mát mẻ': 'wind', 'thoáng': 'wind', 'cây xanh': 'tree', 'cây': 'plant',
  'chợ': 'cart', 'siêu thị': 'cart', 'phòng ngủ': 'bed', 'toilet': 'bath', 'vệ sinh': 'bath', 'bếp': 'kitchen', 'phòng thờ': 'temple',
  'cầu thang': 'stairs', 'lầu': 'stairs', 'trệt': 'floors', 'sân thượng': 'sun', 'trục đường': 'road', 'đường': 'road', 'cao tốc': 'highway',
  'vị trí': 'map', 'giáp ranh': 'map', 'nằm ở': 'pin', 'gia đình': 'people', 'dân cư': 'people', 'thành viên': 'heart',
  'mới': 'sparkle', 'sạch sẽ': 'sparkle', 'chìa khóa': 'key', 'chìa khoá': 'key', 'dọn vào': 'key', 'cửa chính': 'door', 'tiềm năng': 'growth', 'phát triển': 'growth',
  'xem nhà': 'calendar', 'nhắn tin': 'chat',
}).sort((a, b) => b[0].length - a[0].length);

// THẺ CHƯƠNG dự phòng (không có AI chia phần): BĐS chia theo chủ đề người nói lần lượt đi qua — lần ĐẦU nhắc tới mỗi chủ đề
// (chữ không dấu; tránh từ đa nghĩa: “gia” đứng riêng = gia đình / gia chủ, nên giá phải đi kèm “bán / tỷ / triệu / thương lượng”)
const CHAP_RULES = [
  ['VỊ TRÍ', / (vi tri|nam o|nam tai|giap ranh|cach cho|cach truong|cach trung tam|cao toc|thuoc xa|thuoc huyen|thuoc quan|mat tien duong) /],
  ['DIỆN TÍCH', / (dien tich|met vuong|chieu ngang|chieu dai|ngang \d+|ket cau|mot tret|1 tret|tret \w+ lau) /],
  ['KHÔNG GIAN', / (phong khach|phong ngu|nha bep|khu bep|phong bep|nha ve sinh|toilet|san thuong|ban cong|noi that|phong tho) /],
  ['PHÁP LÝ', / (so hong|so rieng|phap ly|hoan cong|cong chung) /],
  ['GIÁ BÁN', / (gia ban|gia chi|gia la|\d+ ty|ty \d+|\d+ trieu|thuong luong) /],
];
export function localChapters(p, phrases) {
  if ((p.genre || 'chung') !== 'bds') return [];
  const out = [];
  for (const [title, re] of CHAP_RULES) {
    const ph = phrases.find((x) => re.test(x.text));
    if (ph) out.push({start: ph.s, title});
  }
  return out.sort((u, v) => u.start - v.start);
}

// ---------- Bộ dựng chuyên nghiệp (chạy trên máy, không cần AI máy chủ) ----------
// Quy tắc dân dựng video ngắn:
//  • 2–3 giây đầu giữ mặt người nói (hook, zoom chặt), cuối video giữ người nói cho câu kêu gọi
//  • đổi hình mỗi 2,5–4 giây (nhịp theo thể loại: templates.js `edit`)
//  • cảnh phụ vào ĐÚNG ĐẦU CỤM LỜI, ưu tiên phủ lên chỗ cắt để che vết cắt; cảnh khớp lời (tên file/nhãn) đặt đúng lúc nhắc tới
//  • dùng HẾT cảnh khách đưa; cảnh dài cắt thành nhiều cú khác nhau; bỏ 0,3 s đầu/cuối mỗi cảnh (hay rung)
//  • chuyển cảnh: đầu câu dùng kiểu nhấn của thể loại, giữa câu cắt thẳng / mờ nhẹ
//  • chỗ cắt lộ trên mặt người nói → zoom giật xen kẽ chặt/rộng; đoạn nói dài không cắt → đẩy máy chậm
const NAME_JUNK = new Set(['img', 'mov', 'mp4', 'vid', 'video', 'clip', 'canh', 'broll', 'pxl', 'dsc', 'copy', 'final', 'edit']);
// từ quá chung — nói gì cũng có, không dùng để khớp cảnh
const GENERIC = new Set(['nha', 'can', 'cai', 'day', 'nay', 'dep', 'rong', 'lon', 'nho', 'moi', 'tot', 'rat', 'qua', 'lam', 'con', 'mot', 'hai', 'cua', 'cho', 'nguoi', 'minh', 'ban']);
// Từ khoá của 1 cảnh phụ: nhãn (khách gắn hoặc AI nhìn), từ khoá AI, tên file (cả cụm + cụm 2 chữ liền)
export function brollKeys(src) {
  const ks = [];
  const add = (x, w) => {
    const k = plain(x).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
    if (k.length < 2 || NAME_JUNK.has(k) || /^\d+$/.test(k) || ks.some((o) => o.k === k)) return;
    if (!k.includes(' ') && (k.length < 3 || GENERIC.has(k))) return;
    ks.push({k, w});
  };
  if (src.tag) add(src.tag, src.tagBy === 'user' ? 3 : 2);
  (src.keywords || []).forEach((x) => add(x, 1));
  const nm = plain(src.name || '').replace(/\.[a-z0-9]{2,4}$/, '').split(/[^a-z0-9]+/).filter((t) => t && !NAME_JUNK.has(t) && !/^\d+$/.test(t));
  if (nm.length) add(nm.join(' '), 2);
  for (let i = 0; i < nm.length - 1; i++) add(nm[i] + ' ' + nm[i + 1], 1);
  return ks;
}
export const brollTokens = (src) => brollKeys(src).map((x) => x.k);


// Các bước không có AI: người nói đánh dấu “thứ nhất / thứ hai…”, “bước 1 / bước 2…”, “đầu tiên … tiếp theo … cuối cùng”
// → mỗi mục = 2–4 chữ ngay sau dấu đánh số (nguyên văn). AI có trả thì dùng của AI.
const ORD = [[/^thu (nhat|hai|ba|tu|nam|sau)$/, 2], [/^buoc (\d|mot|hai|ba|bon|nam|sau)$/, 2], [/^(dau tien|tiep theo|cuoi cung)$/, 2]];
export function localSteps(p, ai) {
  if (ai?.items?.length >= 2) return ai;
  const ws = timelineWords(p);
  const T = ws.map((w) => plain(w.w).replace(/[^a-z0-9]/g, ''));
  const items = [];
  for (let i = 0; i + 1 < T.length; i++) {
    const two = T[i] + ' ' + T[i + 1];
    if (!ORD.some(([re]) => re.test(two))) continue;
    let j = i + 2;
    if (/^(la|thi|ban|minh|chung ta|can)$/.test(T[j] || '')) j++;
    const take = [];
    for (let k = j; k < Math.min(ws.length, j + 5); k++) {
      if (k > j && ws[k].s - ws[k - 1].e > 0.3) break;
      take.push(ws[k].w.replace(/[.,;:!?…"“”]/g, ''));
      if (/[.,;:!?…]$/.test(ws[k].w)) break;
    }
    if (take.length >= 2 && (!items.length || ws[i].s - items[items.length - 1].start > 1.5)) items.push({start: ws[i].s, text: take.join(' ').replace(/^\p{Ll}/u, (c) => c.toUpperCase())});
  }
  return items.length >= 2 ? {items: items.slice(0, 6), title: '', kind: 'buoc'} : null;
}

export function localPlan(p, {keys = null, hook = '', pics = null, sfx: sfxPicks = null, place = '', animBy = null, steps = null, versus = null, chapters = null} = {}) {
  const D = duration(p);
  const ops = [];
  if (D < 1) return ops;
  // phong cách của video (bộ phong cách — styles.js): chuyển cảnh, chữ, phụ đề, màu, đồ hoạ theo MỘT công thức
  const rec = recipeOf(p);
  const pack = PACKS[p.pack] || PACKS[rec?.pack] || packsFor(p.genre)[0] || PACKS.mau1;
  // nhịp dựng: theo thể loại, phong cách ngành có nhịp riêng thì ghi đè (chuyên gia nói chậm, live chốt đơn rất nhanh…)
  const st = {...(genreOf(p).edit || {pace: 3.2, cover: 0.4, punch: 1.1}), ...(pack.edit || {}), base: pack.trans.base, accent: pack.trans.accent, jump: pack.jump};
  const words = timelineWords(p);
  const cuts = segStarts(p).slice(1).filter((c) => c > 0.2 && c < D - 0.2);
  const ctaLen = p.cta?.len || 4;

  // cụm lời: tách ở dấu câu, chỗ ngừng > 0,3 s hoặc 9 chữ
  const phrases = [];
  let cur = null;
  words.forEach((w, i) => {
    const prev = words[i - 1];
    const brk = !prev || /[.,!?…:;]$/.test(prev.w) || w.s - prev.e > 0.3 || cur.n >= 9;
    if (brk) {
      cur = {s: w.s, e: w.e, n: 0, text: ' ', sent: !prev || /[.!?…]$/.test(prev.w) || w.s - prev.e > 0.6};
      phrases.push(cur);
    }
    cur.e = w.e;
    cur.n++;
    cur.text += plain(w.w).replace(/[.,!?…:;]/g, '') + ' ';
  });
  const anchors = phrases.length ? phrases.map((x) => x.s) : [0, ...cuts];
  const stops = phrases.length ? [...phrases.map((x) => x.e), ...phrases.map((x) => x.s)] : [...cuts, D];
  const sentAt = (t, i = 0) => {
    const ph = phrases.find((x) => Math.abs(x.s - t) < 0.06);
    return ph ? ph.sent : phrases.length ? false : i % 2 === 0;
  };

  // vùng: hook | thân (có cảnh phụ) | đuôi (câu kêu gọi)
  let b0 = clamp(D * 0.12, 2, 3.2);
  const second = anchors.find((a) => a >= b0 - 0.6 && a <= 3.6);
  if (second !== undefined) b0 = Math.max(1.6, second);
  const b1 = D - ctaLen - 0.4;
  // CẢNH PHỤ DÀI + ÊM (5/11, Giang: “ra quá nhanh, không slow motion” — như máy dựng HyperFrames): BĐS / phong cách chuyển cảnh êm
  // mỗi cảnh 3,2–4,8 s (trước 2,2–4 s), cảnh 50/60 khung/giây chạy chậm 0,6/0,5× đúng khung gốc (render.js slowRateFor)
  const SMOOTH = ['soft', 'push', 'blurin'];
  const calm = (p.genre || 'chung') === 'bds' || SMOOTH.includes(st.base) || SMOOTH.includes(st.accent);
  const Ls = calm ? clamp(st.pace * 1.1, 3.2, 4.2) : clamp(st.pace * 0.9, 2.4, 3.6);
  const Lmin = calm ? 2.4 : 1.8;
  const Lmax = calm ? 4.8 : 4.2;
  const runMax = calm ? 9 : 6.5;
  const gapMin = 1.2;

  const clips = Object.values(p.sources)
    .filter((x) => x.kind === 'broll' && x.duration > 0.8)
    .map((x) => {
      const usable = Math.max(0.5, x.duration - 0.6);
      const rate = calm && !x.image ? slowRateFor(x.fps || 0) : 1;
      // rate < 1: 1 giây trên timeline chỉ dùng `rate` giây của file cảnh → cảnh ngắn cũng đủ dài, cắt được nhiều cú hơn
      return {x, rate, keys: brollKeys(x), used: 0, nWin: x.stock ? 1 : Math.max(1, Math.floor((usable + 0.2) / (Ls * rate + 0.2)))};
    });
  const score = (c, ph) => c.keys.reduce((a, {k, w}) => a + (ph.text.includes(' ' + k + ' ') ? w : 0), 0);
  const slots = [];
  // cú cảnh phụ nối liền nhau được (chuỗi cảnh) nhưng tối đa 2 cú / 6,5 s rồi phải về người nói
  const fits = (s, e, touch = false) => {
    if (e - s < 1.2 || s < b0 - 0.01 || e > b1 + 0.01) return false;
    const near = (x, y) => Math.abs(x - y) < 0.05;
    if (!slots.every((o) => e + gapMin <= o.s || s >= o.e + gapMin || (touch && (near(e, o.s) || near(s, o.e))))) return false;
    const chain = slots.filter((o) => near(o.e, s) || near(o.s, e));
    if (!chain.length) return true;
    const run = chain.reduce((a, o) => a + o.e - o.s, e - s);
    const linked = chain.some((o) => slots.some((q) => q !== o && (near(q.e, o.s) || near(q.s, o.e))));
    return run <= runMax && !linked && chain.length < 2;
  };
  // mép cảnh phụ trùng chỗ cắt (lệch ≤ 0,25 s) thì đặt đúng chỗ cắt → không lộ 2 khung người nói
  const snapCut = (t) => {
    const q = cuts.find((c) => Math.abs(c - t) <= 0.25);
    return q === undefined ? t : q;
  };
  const endFor = (s, lim, c) => {
    const want = s + Ls;
    const cand = stops.filter((t) => t >= s + Lmin && t <= Math.min(s + Lmax, lim));
    let e = cand.length ? cand.reduce((a, t) => (Math.abs(t - want) < Math.abs(a - want) ? t : a)) : Math.min(want, lim);
    if (c) e = Math.min(e, s + (c.x.duration - 0.05) / c.rate);
    return e;
  };

  if (b1 - b0 >= 2.5 && clips.length) {
    // A. cảnh khớp lời nói: vào đúng đầu cụm có nhắc tới; 2 cảnh được nhắc liền nhau → nối thành chuỗi
    const ment = clips
      .map((c) => {
        // cảnh trám Pixabay: đặt đúng câu AI chọn (src.stockAt), không đoán theo từ khoá
        // cảnh AI ghép theo nghĩa (src.brollAt, Claude đọc lời + mô tả cảnh) — cũng đặt đúng câu đó
        const at = typeof c.x.stockAt === 'number' ? c.x.stockAt : typeof c.x.brollAt === 'number' ? c.x.brollAt : null;
        if (at !== null) {
          const ph = phrases.filter((x) => x.s >= b0 - 0.3 && x.s < b1 - 1.2).sort((u, v) => Math.abs(u.s - at) - Math.abs(v.s - at))[0];
          if (ph && Math.abs(ph.s - at) < 2.5) return {c, ph};
          if (c.x.stockAt !== undefined) return {c, ph: null};
        }
        let ph = null;
        let best = 0;
        for (const x of phrases) {
          if (x.s < b0 - 0.3 || x.s >= b1 - 1.2) continue;
          const sc = score(c, x);
          if (sc > best) (best = sc), (ph = x);
        }
        return {c, ph};
      })
      .filter((m) => m.ph)
      .sort((u, v) => u.ph.s - v.ph.s);
    for (const {c, ph} of ment) {
      const s0 = snapCut(Math.max(b0, ph.s));
      const e0 = snapCut(endFor(s0, b1, c));
      const prev = slots.find((o) => o.s < s0 && o.e > s0 - gapMin);
      if (prev && s0 - prev.s >= 1.4) prev.e = Math.min(prev.e, s0);
      if (prev && prev.e > s0) continue;
      if (fits(s0, e0, !!prev && Math.abs(prev.e - s0) < 0.05)) slots.push({s: s0, e: e0, c, k: c.used++});
    }
    // B. còn lại: rải vào khoảng trống lớn nhất, bám đầu cụm, ưu tiên phủ chỗ cắt
    const target = Math.max(clips.length, Math.round(((b1 - b0) * st.cover) / Ls));
    const queue = clips.filter((c) => !c.used);
    for (let r = 1; queue.length + slots.length < target && r < 4; r++) {
      clips.filter((c) => c.nWin > r && c.used <= r).forEach((c) => queue.length + slots.length < target && queue.push(c));
    }
    for (const c of queue) {
      const occ = slots.map((o) => [o.s - gapMin, o.e + gapMin]).sort((u, v) => u[0] - v[0]);
      const free = [];
      let x0 = b0;
      for (const [u, v] of occ) {
        if (u > x0) free.push([x0, u]);
        x0 = Math.max(x0, v);
      }
      if (b1 > x0) free.push([x0, b1]);
      const iv = free.sort((u, v) => v[1] - v[0] - (u[1] - u[0]))[0];
      if (!iv || iv[1] - iv[0] < Lmin) break;
      const ideal = (iv[0] + iv[1]) / 2 - Ls / 2;
      let best = null;
      for (const a of anchors.filter((t) => t >= iv[0] - 0.01 && t <= iv[1] - Lmin)) {
        const e = endFor(a, iv[1], c);
        if (e - a < 1.2) continue;
        const covers = cuts.some((q) => q > a + 0.3 && q < e - 0.3);
        const sc = -Math.abs(a - ideal) + (covers ? 0.8 : 0);
        if (!best || sc > best.sc) best = {s: a, e, sc};
      }
      if (!best) {
        const s1 = clamp(ideal, iv[0], iv[1] - Lmin);
        best = {s: s1, e: Math.min(s1 + Ls, iv[1], s1 + (c.x.duration - 0.05) / c.rate)};
      }
      best.s = snapCut(best.s);
      best.e = snapCut(best.e);
      if (!fits(best.s, best.e)) continue;
      slots.push({s: best.s, e: best.e, c, k: c.used++});
    }
  }
  slots.sort((u, v) => u.s - v.s);
  let prevSrc = null;
  slots.forEach((o, i) => {
    const dur = +(o.e - o.s).toFixed(2);
    const d = o.c.x.duration;
    const r = o.c.rate;
    const sd = dur * r; // đoạn dùng trong file cảnh (quay chậm thì ngắn hơn trên timeline)
    const span = Math.max(0, d - 0.6 - sd);
    const inn = d <= sd + 0.6 ? Math.max(0, (d - sd) / 2) : 0.3 + (o.c.nWin > 1 ? (span * (o.k % o.c.nWin)) / (o.c.nWin - 1) : span / 2);
    let trans = i === 0 || sentAt(o.s, i) || prevSrc === o.c.x.id ? st.accent : st.base;
    // 2 lần nhấn liền nhau thì đổi kiểu cho đỡ lặp
    const ALT = {whip: 'zoom', zoom: 'slide', slide: 'zoom', wipe: 'zoomout', fade: 'zoom', push: 'blurin', blurin: 'push', soft: 'push'};
    if (trans === st.accent && ops.length && ops[ops.length - 1].item?.trans === st.accent && ops[ops.length - 1].list === 'broll') trans = ALT[st.accent] || st.accent;
    prevSrc = o.c.x.id;
    ops.push({op: 'add', list: 'broll', item: {id: uid('b'), src: o.c.x.id, start: +o.s.toFixed(2), dur, in: +Math.min(inn, Math.max(0, d - sd)).toFixed(2), trans, ...(r < 1 ? {rate: r} : {}), locked: false}});
  });

  // chữ số liệu + chữ ý chính từ lời nói (mật độ theo khách chọn: Ít / Vừa / Nhiều)
  // tiêu đề mở đầu (hook) chiếm 2–3 giây đầu ở phía trên → chữ ý chính không chen vào lúc đó; chữ số liệu sớm thì tiêu đề nhường
  let hookEnd = 0;
  const allNums = numberLockups(p, true);
  let nums = numberLockups(p);
  // CÔNG THỨC DỰNG theo ngành: bảng giá lăn số, thẻ thông số, ghim vị trí, nhãn cảnh, giá gạch ngang, tem giảm %, nút mua (recipes.js)
  const ind = industryPlan(p, rec, {nums: allNums, slots, D, ctaLen, place, color: gfxStyle(pack, 'price').color, priceColor: pack.price, pack, steps: localSteps(p, steps), versus});
  nums = nums.filter((t) => !ind.drop.has(t));
  // THẺ CHƯƠNG (5/11, như máy dựng HyperFrames: “01 · VỊ TRÍ”): video ≥ 40 s, AI chia phần (chapters) hoặc tự đoán theo lời (BĐS);
  // nhường chữ số liệu / thẻ ngành; không có khi đã có bảng các bước (kiến thức) cho khỏi rối
  const chapBusy = [];
  const chapItems = [];
  if (D >= 40 && !ind.gfx.some((g) => ['explain', 'checklist', 'chapter', 'ingredients'].includes(g.key))) {
    const CH = 2.6;
    const free = (s) => s >= 4 && s + CH < D - ctaLen - 0.5 && !nums.some((t) => s < t.start + (t.dur || 2.5) + 0.2 && s + CH > t.start - 0.2) && !ind.busy.some(([a, b]) => s < b + 0.2 && s + CH > a - 0.2);
    let last = -99;
    // số phần theo kịch bản (VỊ TRÍ = 1, DIỆN TÍCH = 2…); phần nào đã có thẻ ngành ngay đầu (ghim vị trí, thông số, bảng giá) thì thẻ đó
    // đã là “đầu chương” → bỏ thẻ chương của phần đó, không chen thẻ chương trước lời nói
    const parts = chapters?.length >= 2 ? chapters : localChapters(p, phrases);
    if (parts.length >= 2) parts.forEach((c, i) => {
      if (chapItems.length >= 4) return;
      const at = [0, -0.4, 0.5, 1, 1.6, 2.2].map((d) => c.start + d).find((s) => s - last >= 12 && free(s));
      if (at === undefined) return;
      chapItems.push({start: +at.toFixed(2), title: c.title, n: i + 1});
      chapBusy.push([at, at + CH]);
      last = at;
    });
  }
  const onCard = (t) => [...ind.busy, ...chapBusy].some(([a, b]) => t.start < b + 0.2 && t.start + (t.dur || 3) > a - 0.2);
  if (hook && pack.gfx.hook) {
    hookEnd = Math.min(2.9, Math.max(0, D - ctaLen - 1));
    const firstNum = [...nums, ...ind.busy.map(([a]) => ({start: a}))].filter((t) => t.start < hookEnd + 0.2).sort((u, v) => u.start - v.start)[0];
    if (firstNum) hookEnd = firstNum.start - 0.2;
    if (hookEnd < 1.5) hookEnd = 0;
  }
  let nKey = 0;
  // tem đóng dấu đã nói chữ khen đó (“NGON”) → bỏ cụm chữ ý chính trùng chữ quanh lúc đó
  const stamped = (k) => ind.gfx.some((g) => g.key === 'stamp' && Math.abs(g.start - k.start) < 2.5 && plain(k.main).includes(plain(g.label)));
  const keyList = (keys || localKeys(p)).filter((k) => (!hookEnd || k.start > hookEnd + 0.3) && !onCard(k) && !stamped(k));
  nums = nums.filter((t) => !onCard(t));
  let nChip = 0;
  mergeLockups(p, nums, keyList).forEach((t, i) => {
    // phong cách có nhãn kính (chuyên gia nói, bảng trắng): chữ ý chính ngắn thành nhãn kính cạnh vai, xen kẽ trái / phải
    if (ind.chip && t.kind === 'key' && String(t.main).length <= 16 && nChip < 6) {
      const it = {id: uid('g'), kind: 'gfx', key: 'chip', ...GFX_MAP.chip.def, ...gfxStyle(pack, 'chip'), label: t.main, icon: t.icon || '', start: t.start, dur: Math.min(t.dur || 2.6, 2.8), x: nChip % 2 ? 0.74 : 0.26, y: 0.46, locked: false};
      nChip++;
      ops.push({op: 'add', list: 'stickers', item: it});
      return;
    }
    // chữ đứng lâu hơn (mergeLockups) nhưng không lấn vào thẻ ngành / thẻ chương hiện sau nó
    const nb = [...ind.busy, ...chapBusy].map(([a]) => a).filter((a) => a > t.start + 0.3);
    if (nb.length) t.dur = +Math.max(1.5, Math.min(t.dur, Math.min(...nb) - 0.2 - t.start)).toFixed(2);
    // màu / font / kiểu theo phong cách; chuyển động theo ý: giá → đóng dấu, diện tích/chiều dài → phóng ra, “3 bước/5 mẹo” → trượt vào, chữ ý chính → theo phong cách
    Object.assign(t, packText(pack, t, t.kind === 'key' ? nKey++ : 0));
    if (t.kind !== 'key' && t.kind !== 'price') t.motion = /M²|MÉT/.test(t.main) ? 'zoom' : /BƯỚC|MẸO|CÁCH|LÝ DO|ĐIỀU/.test(t.main) ? 'slide' : i % 2 ? 'bounce' : 'pop';
    ops.push({op: 'add', list: 'texts', item: t});
  });

  // zoom trên mặt người nói: giật xen kẽ chặt/rộng ở mỗi chỗ cắt lộ ra; hook bắt đầu chặt
  const speak = [];
  let x0 = 0;
  for (const o of slots) {
    if (o.s > x0) speak.push([x0, o.s, true]);
    x0 = o.e;
  }
  if (D > x0) speak.push([x0, D, false]);
  let tight = true;
  const maxStill = st.pace * 1.25;
  speak.forEach(([a, z]) => {
    const pts = [a, ...cuts.filter((c) => c > a + 0.5 && c < z - 0.5), z];
    for (let j = 0; j < pts.length - 1; j++) {
      if (pts[j + 1] - pts[j] <= maxStill) continue;
      const mid = (pts[j] + pts[j + 1]) / 2;
      const cand = anchors.filter((t) => t > pts[j] + 1.2 && t < pts[j + 1] - 1.2);
      const at = cand.length ? cand.reduce((u, t) => (Math.abs(t - mid) < Math.abs(u - mid) ? t : u)) : pts[j + 1] - pts[j] > maxStill * 1.2 ? mid : null;
      if (at !== null) pts.splice(j + 1, 0, at), j--;
    }
    for (let j = 0; j < pts.length - 1; j++) {
      const s = pts[j];
      const e = pts[j + 1];
      if (tight && e - s >= 0.5) ops.push({op: 'add', list: 'zooms', item: {id: uid('z'), start: +s.toFixed(2), dur: +(e - s).toFixed(2), scale: st.punch, kind: 'punch'}});
      else if (!tight && e - s >= 3.5 && (j === pts.length - 2)) ops.push({op: 'add', list: 'zooms', item: {id: uid('z'), start: +s.toFixed(2), dur: +(e - s).toFixed(2), scale: 1.05, kind: 'push'}});
      tight = !tight;
    }
  });

  // chuyển cảnh ngay chỗ cắt trên video chính (chỗ cắt không bị cảnh phụ che): ở đầu câu, cách nhau ≥ 5 s
  const jumpOps = [];
  const starts = segStarts(p);
  const jl = st.jump || ['zoomin'];
  let lastJ = 1.5;
  for (let i = 1; i < starts.length; i++) {
    const c = starts[i];
    if (c - lastJ < 5 || c > D - ctaLen - 0.3) continue;
    if (slots.some((o) => c > o.s - 0.1 && c < o.e + 0.1)) continue;
    if (phrases.length && !sentAt(c) && !phrases.some((x) => Math.abs(x.s - c) < 0.35 && x.sent)) continue;
    const tr = jl[jumpOps.length % jl.length];
    jumpOps.push({op: 'segfx', i, tr, at: c});
    lastJ = c;
  }
  ops.push(...jumpOps);

  // HÌNH ĐI KÈM CHỮ (Giang chốt 2/11 12:09): mỗi chữ CHỈ 1 thứ đi kèm — emoji động / hình / icon BĐS gắn SÁT chữ (sticker.attach,
  // render.js tự đặt cạnh chữ mỗi khung), HOẶC icon liền chữ; không có hình đứng riêng xa chữ.
  // Ưu tiên: icon BĐS mẫu 1 (lời khớp skill) → hình AI chọn theo nghĩa câu (bản động nếu có) → bảng từ khoá → giữ icon liền chữ.
  const lks = [...ops.filter((o) => o.list === 'texts').map((o) => o.item), ...ind.gfx.filter((x) => x.key !== 'room')];
  const stks = [];
  const usedKeys = new Set();
  const usedPics = new Set();
  const toAnim = (key) => (animBy?.has(key) ? {kind: 'anim', key: animBy.get(key)} : {kind: 'emoji', key});
  const AMBIG = {moi: 'mới', nong: 'nóng', dep: 'đẹp', yeu: 'yêu', buon: 'buồn', nha: 'nhà', tien: 'tiền', gia: 'giá'};
  const low = (x) => ' ' + String(x || '').toLowerCase().normalize('NFC').replace(/[.,!?…:;"“”]/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
  const textItems = ops.filter((o) => o.list === 'texts').map((o) => o.item).sort((u, v) => u.start - v.start);
  textItems.forEach((t) => {
    if (t.start > D - ctaLen - 0.5) return;
    // lời nói ĐÚNG lúc chữ hiện (không lấy câu sau — trước đây “52 m²” bị gắn túi tiền vì câu sau nói “giá bán”)
    const said = low(words.filter((w) => w.s >= t.start - 1 && w.s <= t.start + 0.7).map((w) => w.w).join(' '));
    const own = low(`${t.lead || ''} ${t.main || ''}`);
    const hasIcon = ['ruler', 'tag', 'fire', 'bed', 'house'].includes(t.icon); // icon chung chung (ngôi sao…) thì vẫn được thay // chữ số liệu đã có icon liền chữ hợp nghĩa (thước đo, nhãn giá…) → chỉ thay khi hình khớp CHÍNH chữ đó
    let pick = null;
    if ((p.genre || 'chung') === 'bds') {
      const hit = BDS_ICON_WORDS.find(([k, v]) => !usedKeys.has('bds-' + v) && (own.includes(' ' + k + ' ') || said.includes(' ' + k + ' ')));
      if (hit) pick = {kind: 'icon', key: 'bds-' + hit[1], label: hit[0], color: '#ff6a3d', why: `lời nói có “${hit[0]}” → icon BĐS mẫu 1 cùng nghĩa, gắn sát chữ`};
    }
    if (!pick) {
      const tight = hasIcon || /\d/.test(t.main || '');
      const j = (pics || []).findIndex((x, k) => !usedPics.has(k) && !usedKeys.has(x.key) && x.start >= t.start - 1 && x.start <= t.start + (tight ? 0.7 : t.dur - 0.3));
      if (j >= 0) {
        usedPics.add(j);
        const pc = pics[j];
        // AI chọn theo 1 chữ nằm trong cụm có nghĩa khác (“tiền” trong “mặt tiền”) → dùng hình của cả cụm
        const whole = stickerForPhrase(said);
        const lab = plain(pc.label || '');
        if (whole && whole.w !== lab && (' ' + whole.w + ' ').includes(' ' + lab + ' ')) {
          const k = toAnim(whole.key);
          if (!usedKeys.has(k.key)) pick = {...k, label: whole.w, why: `lời nói “${whole.w}” (cả cụm) → ${k.kind === 'anim' ? 'emoji động' : 'hình'} đúng nghĩa`};
        } else pick = {kind: pc.kind || 'emoji', key: pc.key, label: pc.label, why: `AI hiểu câu nói “${pc.label}” → ${pc.kind === 'anim' ? 'emoji động' : 'hình'} cùng nghĩa`};
      }
    }
    if (!pick) {
      const mo = stickerForPhrase(own);
      // chữ số liệu: chỉ theo CHÍNH chữ đó (lời quanh đó dễ lạc nghĩa: “mặt TIỀN rộng 5 mét” ≠ tiền bạc); chữ ý chính mới xét lời quanh
      const m = mo || (hasIcon || /\d/.test(t.main || '') ? null : stickerForPhrase(said));
      if (m && !(AMBIG[m.w] && !(own + said).includes(' ' + AMBIG[m.w] + ' '))) {
        const k = toAnim(m.key);
        if (!usedKeys.has(k.key)) pick = {...k, label: mo ? (t.main || '').toLowerCase() : m.w, why: `chữ “${(t.main || '').toLowerCase()}” → ${k.kind === 'anim' ? 'emoji động' : 'hình'} minh hoạ đúng ý`};
      }
    }
    if (!pick) return; // không có hình hợp nghĩa → giữ icon liền chữ (nếu có)
    usedKeys.add(pick.key);
    t.icon = '';
    const it = {id: uid('s'), kind: pick.kind, key: pick.key, label: pick.label, attach: t.id, lag: 0.2, start: +(t.start + 0.2).toFixed(2), dur: +Math.max(0.5, t.dur - 0.2).toFixed(2), x: 0.82, y: t.y ?? 0.2, size: pick.kind === 'icon' ? 0.55 : 0.6, motion: pick.kind === 'anim' ? 'pop' : ['bounce', 'pop', 'wiggle'][stks.length % 3], locked: false};
    if (pick.color) it.color = pick.color;
    stks.push(it);
    ops.push({op: 'add', list: 'stickers', item: it, why: pick.why});
  });

  // ÂM THANH BỘ MẪU 1 (5/11, Giang: “SFX ồn quá, thay giống skill batdongsan-editor” — như máy dựng HyperFrames, Giang duyệt 4/11 19:41):
  // mỗi cụm chữ / thẻ CHỈ 1 tiếng lúc chữ chạm (đổi chạm A ↔ B), cảnh phụ vào = vút êm / hơi thở, phụ đề gõ phím CHỈ đầu dòng cách ≥ 3,5 s;
  // icon / nhãn / giật zoom / nút kết không tiếng. Mức thưa–dày theo phong cách (pack.sfx: hi | mid | lo | min). Mẫu 1 duyệt ≈ 26 tiếng/phút.
  const lvl = {hi: 3, mid: 2, lo: 1, min: 0}[pack.sfx || 'mid'] ?? 2;
  // mức như máy dựng HyperFrames × 0,8: ở đó giọng đã chuẩn −14 LUFS, ở app giọng điện thoại thường nhỏ hơn → tiếng nhấn hạ 2 dB cho khỏi lấn giọng
  const VOL = {m1lka: 0.72, m1lkb: 0.68, m1whoosh: 0.26, m1air: 0.24, m1thud: 0.24, key: 0.64};
  const sfxAt = [];
  const sfx = (key, t, vol, near = 0.35) => {
    if (!SFX_MAP[key] || t < 0 || t > D - 0.1 || sfxAt.some((x) => Math.abs(x - t) < near)) return false;
    sfxAt.push(t);
    ops.push({op: 'add', list: 'sfx', item: {id: uid('a'), sfx: key, name: SFX_MAP[key].name, start: +t.toFixed(2), dur: SFX_MAP[key].len, vol: +vol.toFixed(2), locked: false}});
    return true;
  };
  let lk = 0;
  const marks = lks.map((t) => ({t: t.start, late: t.kind === 'price' || t.motion === 'stamp' || t.key === 'price'}));
  if (hook && hookEnd) marks.push({t: 0.2, late: false});
  for (const m of marks.sort((u, v) => u.t - v.t)) {
    const k = lk % 2 ? 'm1lkb' : 'm1lka';
    if (sfx(k, m.t + (m.late ? 0.3 : 0.12), VOL[k] * (lvl ? 1 : 0.8))) lk++;
  }
  let lastB = -9;
  for (const b of ops.filter((x) => x.list === 'broll').map((x) => x.item).sort((u, v) => u.start - v.start)) {
    if (!(lvl >= 2 || (lvl === 1 && b.start - lastB > 8))) continue;
    const k = ['soft', 'fade', 'blurin'].includes(b.trans) ? 'm1air' : 'm1whoosh';
    if (sfx(k, Math.max(0, b.start - 0.12), VOL[k])) lastB = b.start;
  }
  if (lvl) for (const j of jumpOps) sfx(j.tr === 'whip' ? 'm1whoosh' : 'm1air', Math.max(0, j.at - 0.1), 0.3);
  // âm của thẻ ngành: thẻ đã có tiếng chạm lúc hiện → bỏ tiếng từng dòng; vút đổi sang vút êm; tiếng theo chủ đề (xèo xèo, tích tắc…) nhỏ lại
  const M1MAP = {cash: 'lk', pop: 'lk', stamp: 'lk', impact: 'lk', page: 'lk', ding: 'lk', success: 'lk', drumhit: 'lk', thud: 'm1thud', whoosh: 'm1whoosh', swoosh: 'm1whoosh', swishup: 'm1whoosh', riser: 'm1whoosh', whip: 'm1whoosh'};
  for (const [k, t, v] of ind.sfx) {
    const m = M1MAP[k];
    if (m === 'lk') continue;
    if (m) sfx(m, t, VOL[m]);
    else if (lvl >= 3 || ['sizzle', 'pour', 'tick', 'recbeep'].includes(k)) sfx(k, t, v * 0.7);
  }
  // phụ đề: gõ phím CHỈ đầu dòng, cách nhau ≥ 3,5 s (năng động 2,5 s · nhẹ 5 s · điện ảnh không gõ), nhường 0,6 s quanh tiếng khác
  if (lvl >= 1 && p.subs?.on !== false) {
    const gap = {3: 2.5, 2: 3.5, 1: 5}[lvl];
    let last = -9;
    let kk = 0;
    for (const l of subLines(p)) {
      if (l.s - last < gap || l.s > D - ctaLen - 0.3 || sfxAt.some((x) => Math.abs(x - l.s) < 0.6)) continue;
      if (sfx('m1key' + ((kk % 6) + 1), l.s, VOL.key, 0.6)) (last = l.s), kk++;
    }
  }

  // đồ hoạ động theo phong cách: tiêu đề mở đầu, thanh tiến độ, lấp lánh khi hiện giá, vệt sáng ở chỗ chuyển, nút theo dõi + pháo giấy ở đoạn kết
  const gfx = (key, start, dur, over = {}) => {
    if (dur < 0.3 || start < 0 || start > D - 0.2) return null;
    const it = {id: uid('g'), kind: 'gfx', key, start: +start.toFixed(2), dur: +Math.min(dur, D - start).toFixed(2), ...GFX_MAP[key].def, ...gfxStyle(pack, key), ...over, locked: false};
    delete it.variant;
    if (key === 'hook') it.variant = pack.gfx.hook;
    ops.push({op: 'add', list: 'stickers', item: it});
    return it;
  };
  for (const it of ind.gfx) {
    const o = {id: uid('g'), kind: 'gfx', ...GFX_MAP[it.key].def, ...it, start: +it.start.toFixed(2), dur: +Math.min(it.dur, D - it.start).toFixed(2), locked: false};
    if (o.dur >= 0.5) ops.push({op: 'add', list: 'stickers', item: o});
  }
  chapItems.forEach((c) => gfx('chapter', c.start, 2.6, {label: `PHẦN ${c.n}`, sub: c.title, x: 0.5, y: 0.2}));
  if (hookEnd) gfx('hook', 0.2, hookEnd - 0.2, {label: hook});
  if (pack.gfx.progress) gfx('progress', 0, D, {});
  if (pack.gfx.sparkle) for (const t of lks.filter((x) => x.kind === 'price')) gfx('sparkle', t.start + 0.05, 1.2, {y: (t.y ?? 0.2) + 0.03}) && lvl >= 3 && sfx('sparkle', t.start + 0.4, 0.3);
  if (pack.gfx.leak) for (const j of jumpOps.slice(0, 4)) gfx('leak', Math.max(0, j.at - 0.15), 0.8);
  if (p.cta?.on !== false && D > ctaLen + 3) {
    // bán hàng: nút “Mua ngay” thay nút theo dõi ở đoạn kết
    if (ind.buy) {
      const said = timelineWords(p).map((w) => plain(w.w)).join(' ');
      gfx('buy', D - ctaLen + 0.4, ctaLen - 0.5, {y: 0.8, label: /dat hang/.test(said) ? 'ĐẶT HÀNG NGAY' : 'MUA NGAY'}) && lvl >= 3 && sfx('click', D - ctaLen + 1.3, 0.4);
    } else if (ind.social) {
      gfx('social', D - ctaLen + 0.3, ctaLen - 0.4, {y: 0.8}) && lvl >= 3 && [0.9, 1.9, 2.9].forEach((k) => k < ctaLen - 0.5 && sfx('click', D - ctaLen + 0.3 + k, 0.35));
    } else if (pack.gfx.follow) gfx('follow', D - ctaLen + 0.5, ctaLen - 0.6, {y: 0.8}) && lvl >= 3 && sfx('click', D - ctaLen + 1.35, 0.4);
    if (pack.gfx.confetti) gfx('confetti', D - ctaLen, Math.min(3, ctaLen)) && lvl >= 3 && sfx('success', D - ctaLen + 0.15, 0.35);
  }
  // âm thanh AI chọn theo nghĩa câu nói (ting, tim đập…) — chỉ phong cách năng động; mẫu 1 giữ thưa
  if (lvl >= 3) for (const s of sfxPicks || []) if (SFX_MAP[s.key]) sfx(s.key, s.start, 0.3);

  // màu video theo phong cách (khách đã tự chỉnh màu thì giữ nguyên) + phụ đề theo phong cách (khách đã chỉnh thì giữ)
  const look = pack.look || genreOf(p).look;
  if (look && p.look?.by !== 'user') ops.push({op: 'look', set: {filter: 'none', amt: 0.6, vignette: 0, grain: 0, leak: 0, bars: false, ...look, by: 'ai'}});
  if (p.subs?.by !== 'user') ops.push({op: 'subs', set: {y: 0.7, ...pack.subs}});
  if (!p.cta?.on) ops.push({op: 'cta', set: {on: true}});
  if (rec?.cam) ops.push({op: 'cam', v: rec.cam});
  return ops;
}

// ---------- Lệnh sửa cơ bản khi chưa có AI máy chủ ----------
const COLOR_WORDS = [
  ['xanh la', '#2ad46a'],
  ['xanh duong', '#2f8cff'],
  ['xanh nuoc bien', '#2f8cff'],
  ['vang', '#ffc61a'],
  ['do', '#ff2a2a'],
  ['hong', '#ff5fb8'],
  ['cam', '#ff8a1f'],
  ['tim', '#9a6bff'],
  ['trang', '#ffffff'],
  ['xanh', '#2f8cff'],
];
export function localCommand(p, text, target) {
  const t = ' ' + plain(text) + ' ';
  const ops = [];
  let targets = [];
  const tf = target ? find(p, target) : null;
  if (tf) targets = [tf];
  else if (/ gia /.test(t)) targets = p.texts.filter((x) => x.kind === 'price' || /TỶ|TRIỆU/.test(x.main)).map((item) => ({list: 'texts', item}));
  else if (/ chu /.test(t) && !/phu de/.test(t)) targets = p.texts.map((item) => ({list: 'texts', item}));
  else if (/ canh | b-?roll /.test(t)) targets = p.broll.map((item) => ({list: 'broll', item}));
  const num = +((t.match(/(\d+([.,]\d+)?)\s*giay/) || [])[1] || '1').replace(',', '.');

  if (/phu de/.test(t)) {
    if (/hop|khung/.test(t)) ops.push({op: 'subs', set: {on: true, style: 'box'}});
    else if (/noi bat|karaoke|doi mau/.test(t)) ops.push({op: 'subs', set: {on: true, style: 'karaoke'}});
    else if (/toi gian|don gian|nhe nhang/.test(t)) ops.push({op: 'subs', set: {on: true, style: 'clean'}});
    else if (/tung chu|bat chu/.test(t)) ops.push({op: 'subs', set: {on: true, style: 'pop'}});
    else if (/tat|bo|an /.test(t)) ops.push({op: 'subs', set: {on: false}});
    else if (/to hon|lon hon/.test(t)) ops.push({op: 'subs', set: {on: true, size: Math.min(1.6, (p.subs.size || 1) * 1.15)}});
    else if (/nho hon|nho lai/.test(t)) ops.push({op: 'subs', set: {on: true, size: Math.max(0.7, (p.subs.size || 1) / 1.15)}});
    else if (/len tren/.test(t)) ops.push({op: 'subs', set: {y: Math.max(0.3, (p.subs.y ?? 0.7) - 0.08)}});
    else if (/xuong/.test(t)) ops.push({op: 'subs', set: {y: Math.min(0.88, (p.subs.y ?? 0.7) + 0.08)}});
    else ops.push({op: 'subs', set: {on: true}});
  } else if (/am thanh|hieu ung am|tieng (vut|go|cham|nhan|ding)|go phim| sfx /.test(t) && (p.sfx || []).length) {
    // “âm thanh nhỏ lại / to lên / tắt âm thanh / bỏ tiếng gõ phím / bỏ tiếng vút” — cả nhóm hoặc đúng loại
    const pick = /go phim|tieng go/.test(t) ? (s) => /^m1key|^typing$/.test(s.sfx) : /tieng vut|chuyen canh/.test(t) ? (s) => /whoosh|air|swoosh|whip/.test(s.sfx) : () => true;
    const list = p.sfx.filter(pick);
    if (/tat|bo|xoa|khong can/.test(t)) list.forEach((s) => ops.push({op: 'remove', id: s.id}));
    else if (/nho|bot|giam/.test(t)) list.forEach((s) => ops.push({op: 'update', id: s.id, set: {vol: +Math.max(0.05, (s.vol ?? 0.5) * 0.7).toFixed(2)}}));
    else if (/to|lon|tang/.test(t)) list.forEach((s) => ops.push({op: 'update', id: s.id, set: {vol: +Math.min(1.2, (s.vol ?? 0.5) * 1.35).toFixed(2)}}));
  } else if (/ nhac /.test(t) && p.music) {
    if (/bo|tat|xoa/.test(t)) ops.push({op: 'music', set: null});
    else if (/nho/.test(t)) ops.push({op: 'music', set: {vol: Math.max(0.05, (p.music.vol ?? 0.2) * 0.7)}});
    else if (/to|lon/.test(t)) ops.push({op: 'music', set: {vol: Math.min(0.8, (p.music.vol ?? 0.2) * 1.4)}});
  } else {
    for (const f of targets) {
      const it = f.item;
      const set = {};
      const col = COLOR_WORDS.find(([w]) => t.includes(' ' + w + ' ') || t.includes(' mau ' + w));
      if (col && f.list === 'texts') set.color = col[1];
      if (/to hon|lon hon/.test(t) && f.list === 'texts') set.size = Math.min(1.8, (it.size || 1) * 1.2);
      if (/nho hon|nho lai/.test(t) && f.list === 'texts') set.size = Math.max(0.5, (it.size || 1) / 1.2);
      if (/len tren|day len/.test(t) && f.list === 'texts') set.y = Math.max(0.08, (it.y ?? 0.2) - 0.08);
      if (/xuong duoi|ha xuong/.test(t) && f.list === 'texts') set.y = Math.min(0.9, (it.y ?? 0.2) + 0.08);
      if (/dai them|keo dai/.test(t)) set.dur = it.dur + num;
      if (/ngan lai|bot di/.test(t)) set.dur = Math.max(0.6, it.dur - num);
      if (/ 3d | noi /.test(t)) set.style = '3d';
      if (/ vien /.test(t)) set.style = 'outline';
      if (/ phang /.test(t)) set.style = 'flat';
      for (const [k, name] of [['anton', 'anton'], ['montserrat', 'montserrat'], ['oswald', 'oswald'], ['be vietnam', 'bvp']]) if (t.includes(k)) set.font = name;
      if (/chuyen canh/.test(t) && f.list === 'broll') {
        if (/mo/.test(t)) set.trans = 'fade';
        if (/zoom|phong/.test(t)) set.trans = 'zoom';
        if (/truot/.test(t)) set.trans = 'slide';
        if (/khong|bo/.test(t)) set.trans = 'none';
      }
      if (/ xoa | bo di | xoa di /.test(t)) ops.push({op: 'remove', id: it.id});
      else if (Object.keys(set).length) ops.push({op: 'update', id: it.id, set});
    }
  }
  const reply = ops.length
    ? `Đã làm ${ops.length} thay đổi. (Chế độ thử: AI máy chủ chưa bật nên mình chỉ hiểu lệnh cơ bản như đổi màu, cỡ, font, dời lên/xuống, dài thêm/ngắn lại, xoá, phụ đề, nhạc.)`
    : 'Mình chưa hiểu lệnh này. AI máy chủ chưa bật nên tạm thời chỉ hiểu lệnh cơ bản, ví dụ: “đổi chữ giá sang màu vàng”, “phụ đề to hơn”, “cảnh này dài thêm 1 giây”, “xoá chữ này”.';
  return {reply, ops};
}

// ---------- Tóm tắt dự án gửi cho AI ----------
function compact(p) {
  const r2 = (x) => Math.round(x * 100) / 100;
  const g = genreOf(p);
  return {
    genre: {key: p.genre || 'chung', label: g.label, style: g.ai, icons: g.icons, cta: g.cta},
    format: p.format || '9:16',
    duration: r2(duration(p)),
    words: timelineWords(p).map((w) => [w.w, r2(w.s), r2(w.e)]),
    sources: Object.values(p.sources).map((s) => ({id: s.id, kind: s.kind, name: s.name, duration: r2(s.duration), ...(s.tag ? {tag: s.tag, keywords: s.keywords || []} : {})})),
    texts: p.texts.map((t) => ({id: t.id, start: r2(t.start), dur: r2(t.dur), lead: t.lead, main: t.main, sign: t.sign, color: t.color, font: t.font, style: t.style, size: t.size, y: r2(t.y), icon: t.icon, kind: t.kind, locked: !!t.locked})),
    broll: p.broll.map((b) => ({id: b.id, src: b.src, start: r2(b.start), dur: r2(b.dur), trans: b.trans, locked: !!b.locked})),
    zooms: p.zooms.map((z) => ({id: z.id, start: r2(z.start), dur: r2(z.dur), scale: z.scale, kind: z.kind})),
    stickers: (p.stickers || []).map((s) => ({id: s.id, kind: s.kind, key: s.key, label: s.label, start: r2(s.start), dur: r2(s.dur), x: r2(s.x ?? 0.5), y: r2(s.y ?? 0.5), color: s.color, locked: !!s.locked})),
    sfx: (p.sfx || []).map((s) => ({id: s.id, sfx: s.sfx, start: r2(s.start)})),
    pack: p.pack || null,
    packs: packsFor(p.genre).map((x) => ({key: x.key, name: x.name, desc: x.desc})),
    subs: p.subs,
    cta: p.cta,
    music: p.music ? {vol: p.music.vol} : null,
    // KHO của app (AI dùng op "find" để lấy hình theo nghĩa) + khách có khoá tạo bằng model không (op "gen")
    kho: {emoji: 'Fluent phẳng 1.591', emoji3: 'Fluent nổi 3D 1.312', anim: 'emoji động Noto 604', icon: 'Lucide + BĐS 2.158', 'icon-tb': 'Tabler 4.692', 'icon-ph': 'Phosphor 1.525', sfx: 'âm thanh tự tổng hợp', gfx: 'đồ hoạ động tự vẽ'},
    gen: {image: hasKey('openai') || hasKey('fal'), video: hasKey('fal')},
  };
}

// ---------- Con trỏ diễn từng op ----------
// budget = số giây tối đa cho cả màn diễn: nhiều thao tác thì con trỏ tự nhanh dần (tới ×5), quá giờ thì áp nốt phần còn lại ngay
export async function animateOps(ed, ops, {fastAfter = 99, budget = 0} = {}) {
  const {p, tl, cur} = ed;
  cur.show();
  let n = 0;
  const t0 = performance.now();
  for (const o of ops) {
    n++;
    const el = (performance.now() - t0) / 1000;
    if (budget && el > budget && !cur.skip) {
      for (const rest of ops.slice(n - 1)) applyOp(p, rest);
      ed.changed(false);
      break;
    }
    cur.speed = n > fastAfter ? 2 : 1;
    if (budget && n > 2) {
      const need = (el / (n - 1)) * (ops.length - n + 1); // giữ tốc độ hiện tại thì còn mất bao lâu
      const room = Math.max(1, budget - el);
      if (need > room) cur.speed = Math.min(5, Math.max(cur.speed, (cur.speed * need) / room));
    }
    const text = describeOp(p, o) + (ops.length > 1 ? ` · ${n}/${ops.length}` : '');
    try {
      await animateOne(ed, o, text);
    } catch (e) {
      applyOp(p, o);
    }
    ed.changed(false);
    // nháy sáng clip vừa thêm/sửa để mắt khách theo kịp
    const id = o.item?.id || o.id;
    const type = TYPE_OF[o.list || find(p, id)?.list] || 'broll';
    if (id) tl.clipEl(type, id)?.classList.add('flash');
    await cur.pause(180);
  }
  cur.say('');
  await cur.pause(250);
  cur.hide();
  cur.speed = 1;
}

async function animateOne(ed, o, text) {
  const {p, tl, cur} = ed;
  const go = async (T) => {
    ed.seek(Math.max(0, T - 0.6));
    await cur.pause(60);
  };
  if (o.op === 'cut') {
    const T = tlOfSrc(p, o.a) ?? 0;
    await go(T);
    const pt = tl.pointAt('main', T);
    await cur.moveTo(pt.x, pt.y, 420);
    cur.say('✂︎ ' + text);
    await cur.click();
    applyOp(p, o);
    return;
  }
  if (o.op === 'segfx') {
    const T = segStarts(p)[o.i] ?? 0;
    await go(T + 0.2);
    const pt = tl.pointAt('main', T);
    await cur.moveTo(pt.x, pt.y, 420);
    cur.say('✦ ' + text + ' · ' + ({zoomin: 'phóng vào', whip: 'lia nhanh', flash: 'lóe sáng', shake: 'rung', glitch: 'nhiễu'}[o.tr] || ''));
    await cur.click();
    applyOp(p, o);
    ed.seek(Math.max(0, T - 0.3));
    return;
  }
  if (o.op === 'add') {
    const row = {texts: 'texts', zooms: 'zooms', broll: 'broll', stickers: 'stickers', sfx: 'sfx'}[o.list] || 'broll';
    const T = o.item.start;
    await go(T + 0.3);
    if (o.list === 'broll') {
      // kéo cảnh từ đầu làn vào đúng chỗ
      // lấy cảnh từ kho "chờ xếp" nếu đang hiện, không thì từ đầu làn Cảnh phụ
      const binEl = document.querySelector(`.bin-item[data-src="${o.item.src}"]`);
      const lab = (binEl && binEl.offsetParent ? binEl : document.querySelector(`.tl-label[data-row="broll"]`)).getBoundingClientRect();
      await cur.moveTo(lab.left + lab.width / 2, lab.top + lab.height / 2, 420);
      cur.say(text);
      const ghost = document.createElement('div');
      ghost.className = 'ai-ghost';
      const src = p.sources[o.item.src];
      if (src?.thumbs?.[0]) ghost.style.backgroundImage = `url(${src.thumbs[0]})`;
      ghost.textContent = src?.name || '';
      ghost.style.transform = `translate(${cur.x - 8}px, ${cur.y - 22}px)`;
      document.body.appendChild(ghost);
      const to = tl.pointAt('broll', T + 0.2);
      const x0 = cur.x;
      const y0 = cur.y;
      await cur.drag(to.x, to.y, 650, (k) => {
        ghost.style.transform = `translate(${x0 + (to.x - x0) * k - 8}px, ${y0 + (to.y - y0) * k - 22}px)`;
      });
      ghost.remove();
    } else {
      const pt = tl.pointAt(row, T + 0.2);
      await cur.moveTo(pt.x, pt.y, 450);
      cur.say(text);
      await cur.click();
    }
    applyOp(p, o);
    if (o.list === 'texts' || o.list === 'stickers') {
      ed.changed(false);
      ed.seek(T + 0.9);
      await cur.pause(700);
    }
    return;
  }
  if (o.op === 'update' || o.op === 'remove') {
    const f = find(p, o.id);
    if (!f) return;
    const type = f.list === 'texts' ? 'text' : f.list === 'zooms' ? 'zoom' : 'broll';
    await go(f.item.start + 0.3);
    let el = tl.clipEl(type, o.id);
    if (el) {
      const r = el.getBoundingClientRect();
      await cur.moveTo(r.left + Math.min(r.width / 2, 40), r.top + r.height / 2, 450);
      cur.say(text);
      await cur.click();
      if (o.op === 'update' && o.set.start !== undefined) {
        const to = tl.pointAt(f.list === 'texts' ? 'texts' : f.list, o.set.start + 0.2);
        const s0 = f.item.start;
        await cur.drag(to.x, cur.y, 600, (k) => {
          tl.updateClip(type, o.id, s0 + (o.set.start - s0) * k, f.item.dur);
        });
      }
    }
    applyOp(p, o);
    if (f.list === 'texts' && o.op === 'update') {
      ed.changed(false);
      ed.seek(f.item.start + 1);
      await cur.pause(600);
    }
    return;
  }
  // subs / cta / music / split
  const row = o.op === 'subs' ? 'subs' : o.op === 'music' ? 'music' : 'main';
  const lab = document.querySelector(`.tl-label[data-row="${row}"]`)?.getBoundingClientRect();
  if (lab) await cur.moveTo(lab.left + lab.width / 2, lab.top + lab.height / 2, 400);
  cur.say(text);
  await cur.click();
  applyOp(p, o);
}

// ---------- Chép lời bằng Whisper (máy chủ) ----------
// Chia âm thanh 16 kHz thành đoạn ~30 s, cắt tại chỗ nhỏ tiếng nhất (không chặt đôi chữ), gửi lần lượt, cộng bù thời gian.
const PROMPTS = {
  bds: 'Xin chào cả nhà, hôm nay mình giới thiệu căn nhà này. Diện tích, giá bán, pháp lý sổ hồng.',
  banhang: 'Xin chào mọi người, hôm nay mình giới thiệu sản phẩm này. Giá, ưu đãi, công dụng.',
  amthuc: 'Xin chào mọi người, hôm nay mình đi ăn thử món ngon này. Giá, địa chỉ quán.',
  kienthuc: 'Xin chào các bạn, hôm nay mình chia sẻ kiến thức hữu ích. Bước một, bước hai.',
  vlog: 'Xin chào mọi người, hôm nay mình đi chơi và kể cho các bạn nghe.',
  chung: 'Xin chào mọi người, hôm nay mình chia sẻ với các bạn.',
};
export async function transcribeAll(p, an, onProgress) {
  const SR = 16000;
  const pcm = an.pcm16;
  const total = pcm.length / SR;
  const lv = levels(an);
  const quietAt = (a, b) => {
    // giây có mức âm thấp nhất trong [a, b]
    let best = b;
    let bd = 999;
    for (let i = Math.floor(a / an.win); i < Math.min(lv.db.length, Math.ceil(b / an.win)); i++) if (lv.db[i] < bd) (bd = lv.db[i]), (best = i * an.win + an.win / 2);
    return best;
  };
  const cuts = [0];
  while (total - cuts[cuts.length - 1] > 40) {
    const t0 = cuts[cuts.length - 1];
    cuts.push(quietAt(t0 + 22, t0 + 34));
  }
  cuts.push(total);
  // Gửi các đoạn SONG SONG (tối đa 4 cùng lúc) thay vì lần lượt: video 1–2 phút nhanh gấp 2–4 lần.
  // (Bỏ “20 chữ cuối đoạn trước” làm gợi ý vì đoạn sau không còn chờ đoạn trước; gợi ý theo thể loại vẫn giữ.)
  const prompt = PROMPTS[p.genre] || PROMPTS.chung;
  const n = cuts.length - 1;
  const res = new Array(n);
  let done = 0;
  let next = 0;
  onProgress?.(0);
  const one = async (k) => {
    const a = cuts[k];
    const part = pcm.subarray(Math.floor(a * SR), Math.floor(cuts[k + 1] * SR));
    let r = null;
    for (let tryN = 0; tryN < 3 && !r; tryN++) {
      try {
        r = await api('transcribe', wav16(part), true, '?prompt=' + encodeURIComponent(prompt));
      } catch (e) {
        if (tryN === 2 || /tắt/.test(e.message)) throw e;
        await new Promise((ok) => setTimeout(ok, /nhanh/.test(e.message) ? 15000 : 1500));
      }
    }
    res[k] = (r.words || []).map((w) => ({w: w.w, s: +(w.s + a).toFixed(3), e: +(w.e + a).toFixed(3)}));
    onProgress?.(++done / n);
  };
  await Promise.all(Array.from({length: Math.min(4, n)}, async () => {
    while (next < n) await one(next++);
  }));
  const words = res.flat();
  onProgress?.(1);
  // Whisper hay tách số: “3” + “.800”, “50” + “%” → ghép lại
  const merged = [];
  for (const w of words) {
    const prev = merged[merged.length - 1];
    if (prev && /\d$/.test(prev.w) && (/^[.,]\d/.test(w.w) || /^%/.test(w.w)) && w.s - prev.e < 0.15) {
      prev.w += w.w;
      prev.e = w.e;
    } else merged.push({...w});
  }
  // bỏ chữ “bịa” rơi vào chỗ không có tiếng (mức âm cả chữ dưới ngưỡng thấp)
  return merged.filter((w) => {
    const i0 = Math.max(0, Math.floor(w.s / an.win));
    const i1 = Math.min(lv.db.length, Math.max(i0 + 1, Math.ceil(w.e / an.win)));
    let mx = -999;
    for (let i = i0; i < i1; i++) mx = Math.max(mx, lv.db[i]);
    return mx >= lv.lo;
  });
}

// Giây nguồn → giây timeline (rơi vào chỗ đã cắt thì lấy đầu đoạn kế tiếp)
function srcToTl(p, t) {
  let acc = 0;
  for (const s of p.main?.segs || []) {
    if (t < s.in) return acc;
    if (t <= s.out) return acc + (t - s.in);
    acc += s.out - s.in;
  }
  return acc;
}
// Gói gửi AI: lời nói + mật độ chữ + danh sách phong cách hợp thể loại (AI chọn 1), độ dài video (số hình / âm thanh tối đa)
function hlBody(p, phrases, dur) {
  const den = densityOf(p);
  return {mode: 'highlight', phrases, dur: Math.round(dur), count: den.every ? Math.max(1, Math.round(dur / den.every)) + 2 : 1, gap: den.gap, genre: genreOf(p).ai || genreOf(p).name, packs: packsFor(p.genre).map((x) => ({key: x.key, name: x.name, desc: x.desc}))};
}
// Kiểm lại phần AI chọn thêm: tiêu đề (không bịa số), phong cách (phải hợp thể loại), hình (tìm trong kho emoji theo nhãn tiếng Việt), âm thanh (đúng danh sách)
const SFX_MEAN = new Set(['ding', 'success', 'wrong', 'heartbeat', 'tick', 'coin', 'riser', 'boing']);
async function aiExtras(p, r) {
  const out = {};
  const said = timelineWords(p).map((w) => w.w).join(' ');
  const saidNums = new Set((said.match(/\d+/g) || []).map(String));
  let hook = String(r.hook || '').replace(/["“”]/g, '').trim().toUpperCase();
  if (hook && hook.length <= 30 && (hook.match(/\d+/g) || []).every((n) => saidNums.has(n)) && !/\d{8,}/.test(hook)) out.hook = hook;
  if (r.pack && packsFor(p.genre).some((x) => x.key === r.pack)) out.pack = r.pack;
  const D = duration(p);
  out.pics = [];
  // có bản ĐỘNG (Noto) của cùng emoji thì dùng bản động cho sinh động; không thì hình tĩnh Fluent
  const animBy = new Map(((await loadIndex('anim')).items || []).filter((x) => x.fk).map((x) => [x.fk, x.key]));
  for (const pc of (r.pics || []).slice(0, 12)) {
    const q = String(pc.tu || '').trim().toLowerCase();
    if (!q || !(pc.start >= 0) || pc.start > D) continue;
    try {
      const hit = (await searchLib('emoji', q, -1, 3))[0];
      if (hit) out.pics.push(animBy.has(hit.key) ? {start: pc.start, kind: 'anim', key: animBy.get(hit.key), label: q} : {start: pc.start, kind: 'emoji', key: hit.key, label: q});
    } catch (e) {}
  }
  if (typeof r.place === 'string' && r.place.trim().length > 1 && r.place.length <= 40) out.place = r.place.trim();
  out.sfx = (r.sfx || []).filter((s) => SFX_MEAN.has(s.key) && s.start >= 0.5 && s.start < D - 0.5).slice(0, 8);
  // cảnh trám Pixabay: chỉ ý CHUNG CHUNG; BĐS / bán hàng chặn cảnh giả làm hàng đang bán (stockAllowed)
  out.stock = (r.stock || []).map((s) => ({start: +s.start, q: String(s.q || '').trim()})).filter((s) => s.start >= 1.5 && s.start < D - 4 && stockAllowed(p.genre || 'chung', s.q)).slice(0, 4);
  // các bước / danh sách người nói liệt kê: mỗi mục phải có NGUYÊN VĂN trong lời (±3 s), tiêu đề chỉ dùng số có trong lời
  const tws = timelineWords(p);
  // tìm cụm chữ trong lời quanh lúc AI đưa (AI hay đưa giây ĐẦU CÂU, cụm có thể nằm cuối câu) → trả giây thật của chữ đầu, không thấy = null
  // các chữ phải đúng thứ tự trong lời (cho phép AI bỏ bớt ≤ 4 chữ xen giữa: “để dành [20%] thu nhập”)
  const locate = (txt, at, back = 1.5, fwd = 8) => {
    const toks = plain(txt).replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
    if (!toks.length) return null;
    const near = tws.filter((w) => w.s >= at - back && w.s <= at + fwd);
    const nt = near.map((w) => plain(w.w).replace(/[^a-z0-9]/g, ''));
    for (let i = 0; i < nt.length; i++) {
      if (nt[i] !== toks[0]) continue;
      let k = 1;
      let gap = 0;
      for (let j = i + 1; j < nt.length && k < toks.length && gap <= 4; j++) {
        if (nt[j] === toks[k]) k++;
        else gap++;
      }
      if (k === toks.length) return near[i].s;
    }
    return null;
  };
  const inSpeech = (txt, at, win = 3) => locate(txt, at, win, win) !== null;
  const items = (r.steps || []).map((x) => {
    const text = String(x.text || '').trim().replace(/[.,;:!?]+$/, '');
    return {start: locate(text, +x.start || 0), text};
  }).filter((x) => x.text && x.text.length <= 28 && x.start !== null && x.start >= 0.3 && x.start < D - 2).slice(0, 6);
  if (items.length >= 2) {
    let title = String(r.steps_title || '').trim().toUpperCase();
    if (title.length > 24 || !(title.match(/\d+/g) || []).every((n) => saidNums.has(n) || +n === items.length)) title = '';
    out.steps = {items: items.map((x) => ({...x, text: x.text.charAt(0).toUpperCase() + x.text.slice(1)})), title, kind: ['buoc', 'kiemtra', 'nguyenlieu'].includes(r.steps_kind) ? r.steps_kind : 'buoc'};
  }
  // thẻ chương AI chia: tiêu đề ngắn VIẾT HOA (≤ 3 từ, ≤ 18 ký tự, không số điện thoại), cách nhau ≥ 12 s, không ở 4 s đầu / 6 s cuối
  let lastC = -99;
  out.chapters = (r.chapters || [])
    .map((c) => ({start: +c.start, title: String(c.title || '').trim().toUpperCase().replace(/[.:!?]+$/, '')}))
    .filter((c) => Number.isFinite(c.start) && c.title && c.title.length <= 18 && c.title.split(/\s+/).length <= 3 && !/\d{5,}/.test(c.title))
    .sort((u, v) => u.start - v.start)
    .filter((c) => c.start >= 4 && c.start < D - 6 && c.start - lastC >= 12 && (lastC = c.start) >= 0)
    .slice(0, 4);
  const v = r.versus;
  const vs = v?.sai && v?.dung ? locate(String(v.sai), +v.start || 0) : null;
  const vd = vs !== null ? locate(String(v.dung), vs, 0, 10) : null;
  if (vs !== null && vd !== null && vs >= 0.5 && vs < D - 3) out.versus = {start: vs, t2: vd, sai: String(v.sai).trim(), dung: String(v.dung).trim()};
  return out;
}
// Gộp các đoạn cắt chồng / sát nhau (giây nguồn)
export function mergeRanges(list) {
  const out = [];
  for (const r of [...list].sort((x, y) => x.a - y.a)) {
    const last = out[out.length - 1];
    if (last && r.a <= last.b + 0.02) last.b = Math.max(last.b, r.b);
    else out.push({a: r.a, b: r.b, why: r.why});
  }
  return out;
}
const normW = (w) => plain(w).replace(/[^a-z0-9]/g, '');
// cụm lời theo chỗ ngừng ≥ 0,35 s (giây nguồn)
function sourcePhrases(words) {
  const ph = [];
  let cur = null;
  for (const w of words) {
    if (!cur || w.s - cur.e >= 0.35) {
      cur = {s: w.s, e: w.e, ws: []};
      ph.push(cur);
    }
    cur.e = w.e;
    const t = normW(w.w);
    if (t) cur.ws.push(t);
  }
  return ph;
}
// CÂU NÓI LẠI (nói vấp rồi nói lại từ đầu): cụm A là ĐẦU của cụm B ngay sau (≤ 4 s) → bỏ A, giữ lần nói sau
export function retakeCuts(words, pace = CUT_PACE.tight) {
  const ph = sourcePhrases(words);
  const out = [];
  for (let k = 0; k + 1 < ph.length; k++) {
    const A = ph[k];
    const B = ph[k + 1];
    if (B.s - A.e > 4 || A.ws.length < 2 || B.ws.length <= A.ws.length) continue;
    let miss = 0;
    for (let i = 0; i < A.ws.length; i++) if (A.ws[i] !== B.ws[i]) miss++;
    const ok = miss === 0 || (A.ws.length >= 5 && miss === 1 && A.ws[0] === B.ws[0] && A.ws[1] === B.ws[1]);
    if (ok) out.push({a: Math.max(0, A.s - 0.02), b: Math.max(A.s, B.s - pace.pre), why: 'retake'});
  }
  return out;
}

// ---------- CÂU NÓI LẠI XA NHAU + LỜI NÓI VỚI EKIP (2/11 17:30, video thật “Nhà Xinh” của Giang) ----------
// Câu = cụm chữ tới dấu . ? ! hoặc chỗ ngừng ≥ 0,6 s (giây nguồn). Claude đọc cả bài, chỉ ra câu phải bỏ:
// nói hỏng rồi nói lại (giữ lần sau cùng đầy đủ), câu bỏ dở, lời nói với người quay (“lại nha”, “em lia từ trên đúng không”), chào lặp.
export function sentencesOf(words) {
  const out = [];
  let cur = null;
  words.forEach((w, i) => {
    if (!cur || w.s - words[i - 1].e >= 0.6 || cur.n >= 45) {
      cur = {s: w.s, e: w.e, a: i, b: i, n: 0, text: ''};
      out.push(cur);
    }
    cur.e = w.e;
    cur.b = i;
    cur.n++;
    cur.text += (cur.text ? ' ' : '') + String(w.w).trim();
    if (/[.?!…]$/.test(String(w.w).trim())) cur = null;
  });
  return out;
}
// lời ra hiệu cho ekip đứng riêng thành câu ngắn (không cần AI)
const CUE = /^(lai nha|lam lai|quay lai|noi lai|cat cat|cat di|cat nha|em lia|xong chi buoc|xong em buoc|duoc chua|ok roi nha|lai tu dau|quay lai nha)/;
export function cueCuts(words, pace = CUT_PACE.tight) {
  const ss = sentencesOf(words);
  return ss
    .map((x, i) => ({x, i, t: plain(x.text).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()}))
    .filter(({x, t}) => x.n <= 7 && CUE.test(t))
    .map(({x, i}) => ({a: Math.max(0, i ? ss[i - 1].e + pace.post : x.s - 0.1), b: i + 1 < ss.length ? ss[i + 1].s - pace.pre : x.e + 0.3, why: 'ekip'}))
    // câu ngắn lặp y hệt câu ngay trước (“Xin chào! Xin chào!”) → bỏ câu sau
    .concat(
      ss
        .map((x, i) => ({x, i}))
        .filter(({x, i}) => i > 0 && x.n <= 4 && x.s - ss[i - 1].e < 1.5 && plain(x.text).replace(/[^a-z0-9]/g, '') === plain(ss[i - 1].text).replace(/[^a-z0-9]/g, ''))
        .map(({x, i}) => ({a: Math.min(ss[i - 1].e + pace.post, x.s), b: i + 1 < ss.length ? ss[i + 1].s - pace.pre : x.e + 0.3, why: 'lap'})),
    );
}
// kết quả Claude {cut:[{from,to,why}]} → khoảng cắt (giây nguồn), có chốt an toàn: bỏ tối đa 45% thời lượng có lời, mỗi đoạn ≤ 90 s
export function cleanCuts(words, r, pace = CUT_PACE.tight) {
  const ss = sentencesOf(words);
  const speech = words.length ? words[words.length - 1].e - words[0].s : 0;
  const toks = (t) => plain(t).replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((x) => x.length > 1);
  const nums = (t) => (String(t).match(/\d+/g) || []);
  // 1. khoảng câu Claude chỉ ra
  const cand = [];
  for (const c of (r?.cut || []).slice(0, 30)) {
    const i = Math.max(0, Math.floor(+c.from));
    const j = Math.min(ss.length - 1, Math.floor(+c.to));
    if (!(j >= i) || !ss[i]) continue;
    cand.push({i, j, why: ['noi_lai', 'ekip', 'lap'].includes(c.why) ? c.why : 'noi_lai', note: String(c.note || '')});
  }
  const inCut = (k) => cand.some((c) => k >= c.i && k <= c.j);
  const keptText = ss.filter((_, k) => !inCut(k)).map((x) => x.text).join(' ');
  const keptToks = new Set(toks(keptText));
  const keptNums = new Set(nums(keptText));
  // 2. KIỂM LẠI (Claude có lúc lệch số câu — 2/11 từng chỉ nhầm câu GIÁ “3 tỷ 990 triệu” là “chào lặp”):
  //  • số trong đoạn bỏ phải còn ở phần giữ lại (không bao giờ làm mất giá / số liệu)
  //  • nói lại: ≥ 50% chữ của đoạn bỏ phải có lại ở phần giữ (hoặc câu bỏ dở ≤ 5 chữ)
  //  • ekip: câu ngắn ≤ 12 chữ · chào lặp: giống câu liền kề
  const out = [];
  let total = 0;
  for (const c of cand) {
    const seg = ss.slice(c.i, c.j + 1);
    const text = seg.map((x) => x.text).join(' ');
    const tk = toks(text);
    if (nums(text).some((n) => !keptNums.has(n))) continue;
    if (c.why === 'ekip' && seg.some((x) => x.n > 12)) continue;
    if (c.why === 'lap') {
      const t = toks(text).join(' ');
      const nb = [ss[c.i - 1], ss[c.j + 1]].filter(Boolean).map((x) => toks(x.text).join(' '));
      if (!nb.includes(t)) continue;
    }
    if (c.why === 'noi_lai' && tk.length > 5 && tk.filter((x) => keptToks.has(x)).length / tk.length < 0.5) continue;
    const a = c.i ? Math.max(ss[c.i - 1].e + pace.post, ss[c.i].s - 0.15) : Math.max(0, ss[c.i].s - 0.15);
    const b = c.j + 1 < ss.length ? Math.min(ss[c.j + 1].s - pace.pre, ss[c.j].e + 1.5) : ss[c.j].e + 0.4;
    if (b - a <= 0.15 || b - a > 90) continue;
    if (total + (b - a) > speech * 0.45) break;
    total += b - a;
    out.push({a, b, why: c.why, text, note: c.note});
  }
  return out;
}
// “ờ / à / ừm…” đứng riêng giữa 2 chỗ ngừng → bỏ
const FILLERS = new Set(['o', 'a', 'u', 'um', 'om', 'ua', 'uh', 'hmm', 'hm', 'e', 'ay']);
const FILLER_RAW = /^(ờ+|ơ+|à+|ừ+|ừm+|ờm+|ừa|ầy|ừ ừ|hmm+|um+|uh+|ơ hay)$/i;
export function fillerCuts(words, pace = CUT_PACE.tight) {
  const out = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const raw = String(w.w).trim().toLowerCase().replace(/[.,!?…]/g, '');
    if (!FILLER_RAW.test(raw) || !FILLERS.has(normW(raw))) continue;
    const gapL = i ? w.s - words[i - 1].e : 9;
    const gapR = i + 1 < words.length ? words[i + 1].s - w.e : 9;
    if (gapL < 0.2 || gapR < 0.2) continue;
    out.push({a: Math.max(0, (i ? words[i - 1].e : 0) + pace.post), b: (i + 1 < words.length ? words[i + 1].s : w.e + 0.3) - pace.pre, why: 'filler'});
  }
  return out.filter((r) => r.b - r.a > 0.1);
}

// ---------- AI nhìn cảnh phụ: 1 ảnh ghép 3 khung / cảnh → nhãn tiếng Việt + từ khoá ----------
async function contactSheet(blob) {
  const fr = await thumbs(blob, 3, 300);
  const imgs = await Promise.all(fr.map((u) => new Promise((r) => {
    const im = new Image();
    im.onload = () => r(im);
    im.onerror = () => r(null);
    im.src = u;
  })));
  const ok = imgs.filter(Boolean);
  if (!ok.length) return null;
  const c = document.createElement('canvas');
  c.height = 300;
  c.width = ok.reduce((a, im) => a + im.width + 6, -6);
  const g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, c.width, c.height);
  let x = 0;
  for (const im of ok) g.drawImage(im, x, 0), (x += im.width + 6);
  return c.toDataURL('image/jpeg', 0.72);
}
export async function tagBrolls(ed, onEach) {
  const {p} = ed;
  const h = await aiHealth();
  const todo = Object.values(p.sources).filter((s) => s.kind === 'broll' && !s.tagBy);
  if (!h.vision || !todo.length) return 0;
  let n = 0;
  for (let i = 0; i < todo.length; i += 4) {
    const batch = todo.slice(i, i + 4);
    const items = [];
    for (const s of batch) {
      onEach?.(s, null);
      try {
        const img = await contactSheet(await ed.getBlob(s.proxyKey || s.fileKey));
        if (img) items.push({id: s.id, img});
      } catch (e) {}
    }
    if (!items.length) continue;
    let r = null;
    try {
      r = await api('vision', {genre: genreOf(p).ai, items});
    } catch (e) {
      break;
    }
    for (const s of batch) {
      const t = r?.tags?.[s.id];
      if (!t?.nhan) continue;
      s.tag = t.nhan;
      s.keywords = t.tu_khoa || [];
      s.tagBy = 'ai';
      n++;
      onEach?.(s, t.nhan);
    }
  }
  return n;
}

// AI HIỂU VIDEO: lấy khung hình video chính đúng giây trên timeline đã cắt (kiểu faces.js) → model nhìn trả chủ đề từng đoạn.
// Kết quả nuôi: thẻ chương khi AI chữ chưa chia phần + nhật ký p.sceneNotes. Lỗi/chậm thì bỏ qua, không chặn dựng.
export async function understandMain(p, getBlob) {
  if (!p.main) return [];
  const D = duration(p);
  if (D < 8) return [];
  const m = await import('./engine.js');
  const src = p.sources[p.main.src];
  if (!src) return [];
  const input = new m.Input({source: new m.BlobSource(await getBlob(src.proxyKey || src.fileKey)), formats: m.ALL_FORMATS});
  const track = await input.getPrimaryVideoTrack();
  if (!track) return [];
  const k = Math.min(1, 512 / Math.max(track.displayWidth, track.displayHeight));
  const sink = new m.CanvasSink(track, {width: Math.max(2, Math.round(track.displayWidth * k)), height: Math.max(2, Math.round(track.displayHeight * k)), fit: 'fill', poolSize: 1});
  const n = Math.min(6, Math.max(2, Math.round(D / 12)));
  const items = [];
  const times = [];
  for (let i = 0; i < n; i++) {
    const T = (D * (i + 0.5)) / n;
    const at = srcAt(p, T);
    if (!at) continue;
    const fr = await sink.getCanvas(at.t).catch(() => null);
    if (!fr) continue;
    const img = fr.canvas.toDataURL('image/jpeg', 0.72);
    if (img.length > 220000) continue;
    items.push({id: 'm' + i, img});
    times.push({id: 'm' + i, T: +T.toFixed(1)});
  }
  if (!items.length) return [];
  const r = await api('vision', {mode: 'understand', genre: genreOf(p).ai, items});
  return times.map((x) => ({t: x.T, ...(r.tags?.[x.id] || {})})).filter((x) => x.nhan);
}

// Con trỏ chạy dọc làn Video theo tiến độ nghe / chép lời (k: 0→1). scan(null) để tắt.
async function startScan(ed) {
  const {tl, cur} = ed;
  ed.seek(0);
  cur.show();
  const r0 = tl.rowRect('main');
  await cur.moveTo(Math.max(r0.left + 8, tl.pointAt('main', 0).x + 6), r0.top + r0.height / 2, 500);
  return (step, text, k) => {
    if (step === null) {
      cur.step = '';
      cur.say('');
      return;
    }
    const r = tl.rowRect('main');
    const sr = tl.scroll.getBoundingClientRect();
    const D = duration(ed.p);
    // quét trên phần làn Video đang thấy (timeline có thể dài hơn màn hình)
    const x0 = Math.max(sr.left, tl.pointAt('main', 0).x) + 6;
    const x1 = Math.min(sr.right - 12, tl.pointAt('main', D).x - 6);
    const x = x0 + clamp(k) * Math.max(0, x1 - x0);
    cur.step = step;
    cur.jump(x, r.top + r.height / 2);
    cur.say(text);
  };
}

// ---------- AI dựng từ A–Z ----------
// Chọn phong cách theo NỘI DUNG video khi không có Claude/rớt mạng: chấm pack hợp thể loại theo từ khóa trong lời + nhãn cảnh AI nhìn.
// Không có tín hiệu nào → null (để rotatePack xoay vòng như cũ). Từ khóa viết không dấu, so theo từ nguyên vẹn.
const PACK_HINTS = {
  sangtrong: ['biet thu', 'cao cap', 'sang trong', 'penthouse', 'can ho cao cap', 'du an cao cap', 'villa'],
  luxevilla: ['hoang gia', 'luxury', 'resort', 'villa', 'biet thu ven song'],
  viralhouse: ['chot nhanh', 'nha pho', 'ban gap', 'phai ban', 'gia tot', 'nha dep gia', 'chot nha'],
  heritage: ['nha cu', 'tho cu', 'co dien', 'dat vuon', 'nha vuon', 'xua nay'],
  chuyengia: ['chuyen gia', 'moi gioi', 'tu van', 'phap ly', 'so hong'],
  tintuc: ['thi truong', 'tin tuc', 'cap nhat', 'chinh sach', 'quy hoach', 'gia dat'],
  salesoc: ['sale', 'giam gia', 'xa hang', 'san deal', 'khuyen mai', 'uu dai lon', 'flash sale', 'sieu re'],
  livestream: ['live', 'truc tiep', 'chot don', 'dat hang ngay', 'gio hang', 'len don'],
  nangdong: ['review', 'trai nghiem', 'danh gia', 'thu xem', 'test thu'],
  boutique: ['hang hieu', 'my pham', 'nuoc hoa', 'trang suc', 'dich vu cao cap'],
  caocap: ['cao cap', 'hang hieu', 'sang trong', 'thu muc'],
  dethuong: ['dang yeu', 'cute', 'meo con', 'cho be', 'em be', 'de thuong'],
  amap: ['am cung', 'gia dinh', 'me nau', 'que huong', 'bep nha', 'nha minh'],
  duongpho: ['an vat', 'via he', 'quan ven duong', 'duong pho', 'quan nhau'],
  bepnha: ['cong thuc', 'nau an', 'lam mon', 'cac buoc nau', 'nguyen lieu', 'cach nau'],
  naturalkitchen: ['an sach', 'healthy', 'lanh manh', 'rau sach', 'it dau mo', 'an kieng'],
  streetviral: ['an vat', 'via he', 'ngon bat bai', 'hot trend', 'quan dong', 'sieu ngon'],
  bistrosang: ['nha hang', 'fine dining', 'concept', 'mon cao cap', 'bistro', 'sang trong'],
  datazoom: ['so lieu', 'thong ke', 'phan tram', 'ty le', 'doanh thu', 'tang truong', 'chi so', 'dau tu'],
  notebook: ['ghi nho', 'bai hoc', 'ghi chu', 'meo hoc', 'tong ket', 'nho ky'],
  bangtrang: ['buoc', 'thu nhat', 'giai thich', 'vi du', 'cach lam', 'huong dan'],
  kienthuc: ['kien thuc', 'hoc tap', 'bai giang', 'chuong trinh hoc'],
  congnghe: ['cong nghe', 'phan mem', 'ung dung', 'may tinh', 'tri tue nhan tao'],
  wanderfilm: ['du lich', 'chuyen di', 'kham pha', 'check in', 'di dau', 'phuot'],
  nhatky: ['nhat ky', 'ky niem', 'hanh trinh', 'doi thuong', 'cuoc song'],
  trendvlog: ['trend', 'bat trend', 'hot tren', 'viral', 'xu huong'],
  phim: ['dien anh', 'tac pham', 'review phim', 'phim hay'],
  neon: ['den neon', 'quan bar', 'am nhac', 'buoi dem', 'den led'],
  manhme: ['thach thuc', 'chinh phuc', 'vuot qua', 'manh me', 'quyet tam'],
  toigian: ['toi gian', 'don gian', 'tu van', 'chia se'],
  minimalpro: ['toi gian', 'gon gang', 'nguyen tac', 'chuan muc'],
};
export function pickPackLocal(p) {
  const text = plain([...timelineWords(p).map((w) => w.w), ...(p.sceneNotes || []).map((x) => `${x.nhan || ''} ${x.chu_de || ''}`)].join(' '));
  if (!text.trim()) return null;
  const hay = ' ' + text + ' ';
  let best = null;
  let bs = 0;
  for (const pk of packsFor(p.genre || 'chung')) {
    const words = PACK_HINTS[pk.key];
    if (!words) continue;
    let s = 0;
    for (const w of words) if (hay.includes(' ' + w + ' ')) s++;
    if (s > bs) {
      bs = s;
      best = pk.key;
    }
  }
  return bs > 0 ? best : null;
}

export async function autoEdit(ed, log) {
  const {p} = ed;
  const src = p.sources[p.main.src];
  const h = await aiHealth();

  // 1. nghe & tìm khoảng lặng
  log('nghe', 'run', 'Nghe video, tìm khoảng lặng & chỗ nói vấp');
  const blob = await ed.getBlob(src.fileKey);
  const scan = await startScan(ed);
  scan('Bước 1/5', 'Nghe video, tìm chỗ im lặng', 0);
  let an = null;
  try {
    an = await analyzeAudio(blob, (k) => {
      log('nghe', 'run', `Nghe video… ${Math.round(k * 100)}%`);
      scan('Bước 1/5', `Nghe video… ${Math.round(k * 100)}%`, k);
    });
  } catch (e) {
    log('nghe', 'warn', 'Không phân tích được âm thanh: ' + e.message);
  }
  // 2. chép lời trước khi cắt (để phụ đề + tìm thêm chỗ nghỉ ở video ồn)
  let words = null;
  if (p.transcript?.words?.length) {
    // Dựng lại: dùng lời đã chép (không tốn lượt chép lời)
    words = p.transcript.words;
    log('nghe2', 'ok', `Dùng lời đã chép (${words.length} chữ)`);
  } else if (h.stt && an) {
    log('nghe2', 'run', 'Chép lời để làm phụ đề');
    try {
      scan('Bước 2/5', 'Chép lời làm phụ đề', 0);
      words = await transcribeAll(p, an, (k) => {
        log('nghe2', 'run', `Chép lời… ${Math.round(k * 100)}%`);
        scan('Bước 2/5', `Chép lời làm phụ đề… ${Math.round(k * 100)}%`, k);
      });
      if (words.length) log('nghe2', 'ok', `Đã chép ${words.length} chữ`);
      else log('nghe2', 'warn', 'Không nghe rõ lời nói');
    } catch (e) {
      log('nghe2', 'warn', 'Chưa chép được lời: ' + e.message);
    }
  } else log('nghe2', 'skip', 'Phụ đề: máy chủ chép lời đang tắt');

  scan(null);
  let hlReq = null;
  if (an) {
    src.peaks = an.peaks;
    // khoảng lặng theo nhịp khách chọn (VAD theo cao độ giọng + lời chép Whisper) + câu nói lại + “ờ/à” đứng riêng
    const pace = CUT_PACE[p.cutPace] || CUT_PACE.tight;
    let sil = findSilences(an, {...pace, words: words?.length > 3 ? words : null});
    let extra = words?.length > 3 ? [...retakeCuts(words, pace), ...fillerCuts(words, pace), ...cueCuts(words, pace)] : [];
    // Claude đọc cả bài: câu nói lại cách xa nhau, câu bỏ dở, lời nói với ekip, chào lặp (≈ 0,001 USD / video 4 phút)
    if (h.ai && words?.length > 30) {
      ed.cur.say('AI đọc lời, tìm câu nói lại và lời nói với người quay…');
      const ss = sentencesOf(words);
      const r = await Promise.race([api('ai', {mode: 'clean', lines: ss.map((x, i) => [i, +x.s.toFixed(1), x.text]), genre: genreOf(p).ai || genreOf(p).name}).catch(() => null), new Promise((res) => setTimeout(() => res(null), 20000))]);
      const cc = cleanCuts(words, r, pace);
      if (cc.length) {
        const sec = cc.reduce((x, c) => x + c.b - c.a, 0);
        const why = {noi_lai: 'nói lại', ekip: 'nói với người quay', lap: 'lặp'};
        log('nghe', 'run', `AI bỏ ${cc.length} đoạn ${[...new Set(cc.map((c) => why[c.why]))].join(' / ')} (${sec.toFixed(1).replace('.', ',')} giây) — xem ở tab Lời thoại, bấm Khôi phục nếu muốn giữ`);
        p._cleanCuts = cc; // để kiểm thử (không lưu)
        extra = [...extra, ...cc];
      }
    }
    sil = mergeRanges([...sil, ...extra]);
    // Gửi AI chọn chữ điểm nhấn NGAY (theo giây nguồn), chạy song song với lúc con trỏ diễn cắt — không bắt khách chờ thêm
    const den0 = densityOf(p);
    if (h.ai && words?.length > 8) {
      const left = src.duration - sil.reduce((a, s) => a + Math.max(0, Math.min(s.b, src.duration) - s.a), 0);
      hlReq = api('ai', hlBody(p, timelinePhrases(p, words), left)).catch(() => null);
    }
    const nRetake = extra.filter((x) => x.why === 'retake').length;
    const nCue = extra.filter((x) => x.why === 'ekip' && !x.text).length;
    if (nCue) log('nghe', 'run', `Bỏ ${nCue} câu ra hiệu cho người quay (“lại nha”…)`);
    if (nRetake) log('nghe', 'run', `Phát hiện ${nRetake} câu nói lại — giữ lần nói sau`);
    const total = sil.reduce((a, s) => a + Math.min(s.b, src.duration) - s.a, 0);
    log('nghe', 'ok', `Tìm thấy ${sil.length} khoảng lặng (${total.toFixed(1).replace('.', ',')} giây)`);
    // 3. cắt — diễn từ cuối lên đầu để vị trí phía trước không xê dịch
    log('cat', 'run', 'Cắt khoảng lặng');
    const cuts = sil.map((s) => ({op: 'cut', a: s.a, b: Math.min(s.b, src.duration + 0.5)})).reverse();
    ed.cur.step = 'Bước 3/5';
    await animateOps(ed, cuts, {fastAfter: 12, budget: 9});
    log('cat', 'ok', `Đã cắt ${sil.length} chỗ · còn ${duration(p).toFixed(1).replace('.', ',')} giây`);
  } else log('cat', 'skip', 'Bỏ qua bước cắt');
  if (words?.length && words !== p.transcript?.words) {
    applyOp(p, {op: 'transcript', value: {words}});
    if (p.subs) p.subs.on = true;
    ed.changed(false);
  }

  // 4. AI nhìn cảnh phụ (chỉ cảnh chưa có nhãn; khách gắn tay thì giữ nguyên) rồi lên kế hoạch dựng
  if (Object.values(p.sources).some((s) => s.kind === 'broll' && !s.tagBy) && (await aiHealth()).vision) {
    log('ke', 'run', 'AI xem cảnh phụ để đặt đúng chỗ');
    const {tl, cur} = ed;
    cur.show();
    cur.step = 'Bước 4/5';
    const got = await tagBrolls(ed, async (s, nhan) => {
      const el = document.querySelector(`.bin-item[data-src="${s.id}"]`);
      const r = (el && el.offsetParent ? el : tl.rowRect('broll') && document.querySelector('.tl-label[data-row="broll"]'))?.getBoundingClientRect();
      if (r) cur.jump(r.left + r.width / 2, r.top + r.height / 2);
      cur.say(nhan ? `Cảnh “${s.name}” là: ${nhan}` : `Đang xem cảnh “${s.name}”…`);
    });
    if (got) log('ke', 'ok', `AI đã nhận ra ${got} cảnh phụ`);
    cur.say('');
  }
  // 4b. GHÉP CẢNH PHỤ THEO NGHĨA (Claude đọc lời + mô tả cảnh): chạy song song lúc chờ AI chọn chữ; hỏng thì về khớp từ khoá
  const own = Object.values(p.sources).filter((s) => s.kind === 'broll' && !s.stock);
  for (const s of own) delete s.brollAt;
  let brReq = null;
  if (h.ai && own.length && timelineWords(p).length > 8) {
    const desc = (s) => [s.tag, ...(s.keywords || []), String(s.name || '').replace(/[_\-.]+/g, ' ')].filter(Boolean).join(' · ');
    brReq = api('ai', {mode: 'broll', phrases: timelinePhrases(p), brolls: own.map((s) => ({desc: desc(s)})), genre: genreOf(p).ai || genreOf(p).name})
      .then((r) => {
        const D0 = duration(p);
        let n = 0;
        for (const x of r?.broll || []) {
          const s = own[x.i];
          if (s && x.start >= 1.5 && x.start < D0 - 3 && s.brollAt === undefined) (s.brollAt = +x.start), n++;
        }
        if (n) log('ke', 'run', `AI ghép ${n} cảnh phụ theo nghĩa câu nói`);
      })
      .catch(() => null);
  }
  log('ke', 'run', 'Lên kịch bản dựng: cảnh phụ, chữ, hiệu ứng');
  // AI (Claude, hoặc AI miễn phí Cloudflare khi Claude tắt/hết hạn mức) đọc lời nói và chọn CHỮ Ý CHÍNH;
  // còn nhịp cắt, cảnh phụ, chuyển cảnh, zoom, âm thanh do bộ dựng chuyên nghiệp trên máy làm (đúng thời điểm, không tốn tiền)
  let keys = null;
  let extraAi = {};
  const den = densityOf(p);
  if (h.ai && timelineWords(p).length > 8) {
    try {
      ed.cur.show();
      ed.cur.step = 'Bước 4/5';
      const lane = document.querySelector('.tl-label[data-row="texts"]')?.getBoundingClientRect();
      if (lane) ed.cur.jump(lane.right + 60, lane.top + lane.height / 2);
      ed.cur.say('AI đọc lời nói, chọn chữ điểm nhấn…');
      let r = hlReq ? await hlReq : null;
      const toTl = (list) => (list || []).map((it) => ({...it, start: srcToTl(p, +it.start || 0)}));
      if (r) r = {...r, items: toTl(r.items), pics: toTl(r.pics), sfx: toTl(r.sfx), stock: toTl(r.stock), steps: toTl(r.steps), chapters: toTl(r.chapters), versus: r.versus ? toTl([r.versus])[0] : null};
      else r = await api('ai', hlBody(p, timelinePhrases(p), duration(p)));
      extraAi = await aiExtras(p, r);
      p._aiRaw = {steps: r.steps, versus: r.versus, title: r.steps_title}; // để kiểm thử (không lưu)
      if (extraAi.pack) log('ke', 'run', `AI chọn phong cách “${PACKS[extraAi.pack].name}”`);
      keys = den.every ? keyLockups(p, r.items) : [];
      const loc = localKeys(p).filter((k) => !keys.some((x) => Math.abs(x.start - k.start) < den.gap));
      keys = [...keys, ...loc];
      log('ke', 'run', `AI chọn ${keys.length - loc.length} chữ điểm nhấn`);
    } catch (e) {
      keys = null;
    }
    ed.cur.say('');
  }
  // AI HIỂU VIDEO TRƯỚC KHI DỰNG: nhìn khung hình video chính → chủ đề từng đoạn (nuôi chọn phong cách + thẻ chương dự phòng)
  let chaptersAuto = extraAi.chapters || null;
  try {
    const hs2 = await aiHealth();
    if (hs2.vision) {
      const notes = await Promise.race([understandMain(p, ed.getBlob), new Promise((res) => setTimeout(() => res([]), 25000))]);
      if (notes.length) {
        p.sceneNotes = notes;
        log('ke', 'run', `AI nhìn video: ${notes.map((x) => x.nhan).filter(Boolean).slice(0, 4).join(' · ')}`);
        if ((!chaptersAuto || !chaptersAuto.length) && duration(p) >= 40) {
          const seen = [];
          for (const x of notes) {
            const title = String(x.nhan || '').toUpperCase().slice(0, 18);
            if (!title || seen.some((c) => c.title === title || Math.abs(c.start - x.t) < 12)) continue;
            seen.push({start: x.t, title});
          }
          if (seen.length >= 2) chaptersAuto = seen;
        }
      }
    }
  } catch (e) {}
  // SKILL (công thức dựng) chỉ dùng khi khách gọi trong ô chat (@ hoặc nút Skill ▾) — Giang chốt 2/11 11:52.
  // Không gọi skill: AI dựng theo PHONG CÁCH (khách chọn thì giữ; không thì AI chọn theo nội dung, không có AI thì xoay vòng);
  // đồ hoạ ngành (bảng giá, thẻ thông số…) vẫn tự ra theo lời nói của thể loại đó.
  const recs = recipesFor(p.genre);
  if (p.recipeBy === 'user' && recs.some((r) => r.key === p.recipe)) {
    if (p.packBy !== 'user') {
      p.pack = recipeOf(p).pack;
      p.packBy = 'ai';
    }
    log('ke', 'run', `Skill “${recipeOf(p).name}” · phong cách “${PACKS[p.pack]?.name || ''}”`);
  } else {
    p.recipe = null;
    p.recipeBy = null;
    if (p.packBy !== 'user' || !PACKS[p.pack]) {
      const local = extraAi.pack ? null : pickPackLocal(p);
      p.pack = extraAi.pack || local || rotatePack(p.genre || 'chung');
      p.packBy = 'ai';
      if (local) log('ke', 'run', `Đọc lời + cảnh video: hợp phong cách “${PACKS[p.pack].name}”`);
    }
    log('ke', 'run', `Phong cách “${PACKS[p.pack]?.name || ''}”`);
  }
  // CẢNH TRÁM PIXABAY (2/11, Giang): khi thiếu cảnh phụ, lấy vài cảnh chung chung theo ý câu nói (AI chọn từ khoá),
  // tải về máy khách như cảnh phụ khách tự thêm; localPlan đặt đúng câu nói đó (src.stockAt). Hỏng / chậm thì bỏ qua.
  let stockPicks = [];
  try {
    const hs = await aiHealth();
    const plan = stockWant(p, duration(p));
    const want = plan.n;
    if (hs.stock && p.stockAuto !== false && want && extraAi.stock?.length) {
      log('ke', 'run', 'Tìm cảnh trám trên Pixabay');
      const f = formatOf(p);
      const orient = f.w > f.h ? 'horizontal' : 'vertical';
      const one = async (s, i) => {
        try {
          // video kiến thức: xen kẽ ảnh minh hoạ (ảnh dọc vừa khổ, nhẹ) và cảnh video
          const imgFirst = plan.prefImage && i % 2 === 1;
          const pickV = async () => (await stockSearch(s.q, 'video')).find((x) => x.dur >= 4 && (!x.size || x.size < 15e6));
          const pickI = async () => (await stockSearch(s.q, 'image', orient))[0];
          let it = imgFirst ? (await pickI()) || (await pickV()) : (await pickV()) || (await pickI());
          if (!it) return null;
          const src = await stockImport(p, it, s.q);
          src.stockAt = s.start;
          return {src, it, q: s.q, start: s.start};
        } catch (e) {
          return null;
        }
      };
      const got = await Promise.race([Promise.all(extraAi.stock.slice(0, want).map(one)), new Promise((res) => setTimeout(() => res([]), 25000))]);
      stockPicks = got.filter(Boolean);
      if (stockPicks.length) {
        await ed.player.attach(p, ed.getBlob);
        log('ke', 'run', `Lấy ${stockPicks.length} cảnh trám Pixabay`);
      }
    }
  } catch (e) {}
  let animBy = null;
  try {
    animBy = new Map(((await loadIndex('anim')).items || []).filter((x) => x.fk).map((x) => [x.fk, x.key]));
  } catch (e) {}
  if (brReq) await Promise.race([brReq, new Promise((r) => setTimeout(r, 8000))]);
  // cảnh phụ nạp trước bản 5/11 chưa có số khung/giây → đo nhanh (đọc thông tin gói) để biết cảnh nào quay chậm được
  for (const s of Object.values(p.sources)) {
    if (s.kind !== 'broll' || s.image || s.fps !== undefined) continue;
    try {
      s.fps = await Promise.race([ed.getBlob(s.fileKey).then(videoFps), new Promise((r) => setTimeout(() => r(0), 4000))]);
    } catch (e) {
      s.fps = 0;
    }
  }
  const ops = localPlan(p, {keys, hook: extraAi.hook || '', pics: extraAi.pics, sfx: extraAi.sfx, place: extraAi.place || '', animBy, steps: extraAi.steps || null, versus: extraAi.versus || null, chapters: chaptersAuto});
  // AI TỰ KIỂM (chạy ngầm, không tốn tiền): dựng thử từng chữ → tràn khung / chồng thẻ / chìm nền / hình đè → tự đổi
  let fixes = [];
  try {
    await Promise.all([...new Set(ops.filter((o) => o.list === 'texts').map((o) => o.item.font))].map((k) => ensureFont(k).catch(() => {})));
    fixes = await reviewPlan(p, ops);
  } catch (e) {
    console.warn('reviewPlan', e);
  }
  log('ke', 'ok', `Kịch bản dựng: ${ops.length} thao tác${fixes.length ? ` · tự kiểm sửa ${fixes.length} chỗ` : ''}`);

  // 5. con trỏ vào Kho lấy phong cách, màu, chữ mẫu, emoji động/icon, âm thanh + diễn lại chỗ tự kiểm; rồi diễn phần còn lại
  log('dung', 'run', 'Lấy từ kho, ghép cảnh, thêm chữ');
  ed.cur.step = 'Bước 5/5';
  const toured = await kitTour(ed, ops, {fixes, packBy: p.packBy, budget: 16, stock: stockPicks});
  const rest = ops.filter((o) => !toured.has(o));
  const order = {broll: 0, texts: 1, stickers: 2, zooms: 3, sfx: 4};
  rest.sort((a, b) => (order[a.list] ?? 3) - (order[b.list] ?? 3) || (a.item?.start || 0) - (b.item?.start || 0));
  await animateOps(ed, rest, {fastAfter: 14, budget: 16});
  ed.cur.step = '';
  // chữ né mặt: lỗi (máy cũ, không tải được mô hình) thì giữ bố cục như cũ
  try {
    log('dung', 'run', 'Dời chữ khỏi mặt người nói');
    const n = await avoidFaces(p, ed.getBlob);
    if (n) log('dung', 'run', `Dời ${n} chỗ chữ khỏi mặt người nói`);
  } catch (e) {
    console.warn('avoidFaces', e);
  }
  log('dung', 'ok', 'Xong phần dựng');
  p.aiDone = true;
  ed.changed(true);
}

// ---------- Khách nhờ AI sửa (chat hoặc bấm vào clip) ----------
// opt.skill = skill đang gọi (skills.js): AI nhận luật riêng của skill + app chỉ giữ thao tác trong phạm vi skill
export async function askAi(ed, text, target, opt = {}) {
  const {p} = ed;
  let sk = SKILL_MAP[opt.skill] || null;
  // BỘ NÃO APP (brain.js): câu lệnh điều khiển app rõ ràng (“mở kho”, “phát”, “khổ ngang”…) chạy ngay trên máy, không tốn lượt AI
  const pre = localApp(p, text);
  if (pre) return {reply: pre.reply, ops: [], acts: pre.acts, gens: []};
  if (!p.main) return {reply: answerLocal(p, text) || 'Thêm video chính trước đã nhé — bấm “＋ Thêm video” hoặc nhắn “thêm video”.', ops: [], acts: [], gens: []};
  const h = await aiHealth();
  let res = null;
  let gens = [];
  let acts = [];
  let autoSkill = null;
  if (h.ai) {
    const call = async (skill) => {
      const im = skill ? skillImpl(skill.key) : {};
      const project = compact(p);
      project.app = appState(); // AI đọc được trạng thái app → trả lời câu hỏi, điều khiển app (op "app")
      if (im.context) Object.assign(project, await im.context(p));
      const r = await api('ai', {mode: 'edit', instruction: text, target: target || null, project, ...(skill ? {skill: skill.key} : {})});
      return {r, raw: Array.isArray(r.ops) ? r.ops : []};
    };
    const build = async (skill, raw) => {
      const im = skill ? skillImpl(skill.key) : {};
      let ops = [...sanitizeOps(p, raw, target), ...(await findOps(p, raw)), ...(im.sanitize ? await im.sanitize(p, raw, target) : [])];
      if (skill) ops = scopeOps(skill.key, p, ops);
      return ops;
    };
    try {
      let {r, raw} = await call(sk);
      acts = sanitizeApp(raw);
      // AI TỰ CHỌN SKILL (khách chưa gọi): {"op":"app","do":"skill","key","auto":true} → lọc thao tác theo phạm vi skill đó;
      // chưa có thao tác dùng được (vd Chỉnh màu cần luật + số đo riêng) → hỏi lại AI 1 lần với skill bật
      const pick = !sk && acts.find((a) => a.do === 'skill' && a.auto && a.key);
      if (pick) {
        acts = acts.filter((a) => a !== pick);
        autoSkill = SKILL_MAP[pick.key];
        let ops = await build(autoSkill, raw);
        if (!ops.length) {
          ({r, raw} = await call(autoSkill));
          ops = await build(autoSkill, raw);
          acts = acts.concat(sanitizeApp(raw).filter((a) => a.do !== 'skill'));
        }
        sk = autoSkill;
        res = {reply: r.reply || 'Đã sửa.', ops, provider: r.provider};
      } else res = {reply: r.reply || 'Đã sửa.', ops: await build(sk, raw), provider: r.provider};
      gens = !sk || sk.scope.ops.includes('gen') ? genOps(p, raw) : [];
    } catch (e) {
      res = null;
    }
  }
  const im = sk ? skillImpl(sk.key) : {};
  // AI không ra thao tác nào dùng được → thử bộ hiểu lệnh trên máy (của skill nếu có); vẫn không có thì giữ câu trả lời của AI (vd khách hỏi, không nhờ sửa)
  if (!res || (!res.ops.length && !gens.length && !acts.length)) {
    const ans = !res ? answerLocal(p, text) : null; // không có AI: câu hỏi đơn giản trả lời trên máy
    let loc = ans ? {reply: ans, ops: []} : im.local ? await im.local(p, text, target) : null;
    if (!loc && !sk) loc = localCommand(p, text, target);
    if (loc && sk) loc.ops = scopeOps(sk.key, p, loc.ops);
    if (!loc) loc = {reply: `Skill ${sk.name} chưa hiểu yêu cầu này. Thử: ${sk.quick.map((x) => '“' + x[1] + '”').slice(0, 2).join(', ')}.`, ops: []};
    if (!res || loc.ops.length) res = loc;
  }
  res.gens = gens;
  res.acts = acts;
  if (autoSkill) res.autoSkill = autoSkill.key;
  if (res.ops.length) {
    ed.history.push(p);
    await animateOps(ed, res.ops);
    ed.changed(true);
  }
  return res;
}

// AI LẤY HÌNH TỪ KHO THEO NGHĨA (op find): AI tả bằng tiếng Việt → tìm trong mục lục kho (nhãn tiếng Việt) → chèn hình khớp nhất
const FIND_KINDS = ['emoji', 'emoji3', 'anim', 'icon', 'icon-tb', 'icon-ph'];
async function findOps(p, ops) {
  const out = [];
  const D = duration(p);
  for (const o of ops) {
    if (o?.op !== 'find' || !o.q) continue;
    const kind = FIND_KINDS.includes(o.kind) ? o.kind : 'emoji';
    let hit = (await searchLib(kind, String(o.q).slice(0, 40), -1, 1))[0];
    if (!hit && kind !== 'emoji') hit = (await searchLib('emoji', String(o.q).slice(0, 40), -1, 1))[0];
    if (!hit) continue;
    const sk = kind === 'anim' ? 'anim' : kind.startsWith('icon') ? 'icon' : 'emoji';
    const start = clamp(+o.start || 0, 0, Math.max(0, D - 1));
    const it = {id: uid('s'), kind: sk, key: hit.key, label: hit.label, start, dur: clamp(+o.dur || 2.5, 1, 6), x: clamp(+o.x || 0.78, 0.1, 0.9), y: clamp(+o.y || 0.4, 0.1, 0.9), size: 1, motion: sk === 'icon' ? 'pop' : 'bounce', locked: false};
    if (sk === 'icon') it.color = String(hit.key).startsWith('bds-') ? '#ff6a3d' : '#2f8cff';
    out.push({op: 'add', list: 'stickers', item: it});
    if (out.length >= 8) break;
  }
  return out;
}
// AI ĐỀ XUẤT TẠO CẢNH BẰNG MODEL (op gen): KHÔNG tự chạy — main.js hiện thẻ cho khách bấm Tạo (tốn tiền khoá của khách)
function genOps(p, ops) {
  const D = duration(p);
  return ops
    .filter((o) => o?.op === 'gen' && o.prompt)
    .slice(0, 3)
    .map((o) => ({kind: o.kind === 'video' ? 'video' : 'image', prompt: String(o.prompt).slice(0, 1200), D: clamp(Math.round(+o.dur || 4), 2, 10), at: clamp(+o.start || 0, 0, Math.max(0, D - 2))}));
}
