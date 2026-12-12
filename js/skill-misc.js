// 5 SKILL CÒN LẠI (9/12, giai đoạn 1): Phụ đề · Chữ & tiêu đề · Âm thanh · Nhịp cắt & zoom · Cảnh phụ.
// Bộ hiểu lệnh trên máy dùng lại localCommand (ai.js) — askAi tự lọc phạm vi (scopeOps); ở đây chỉ thêm phần riêng của từng skill.
import {registerSkillImpl, scopeOps} from './skills.js';
import {newText, uid} from './model.js';
import {localCommand, plain} from './ai.js';
import {PACKS} from './styles.js';
import {genreOf} from './templates.js';
import {segStarts, srcAt, duration, SUB_STYLES} from './render.js';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const num = (s) => +String(s).replace(',', '.');
const COLORS = [
  [/vàng|vang/, '#ffd21f'],
  [/đỏ|do /, '#ff3b30'],
  [/cam/, '#ff8a1f'],
  [/hồng|hong/, '#ff5fb8'],
  [/xanh lá|xanh la|lục/, '#2ad46a'],
  [/xanh dương|xanh duong|xanh biển|xanh/, '#2f8cff'],
  [/tím|tim /, '#9a6bff'],
  [/trắng|trang/, '#ffffff'],
];

// ---------- PHỤ ĐỀ ----------
const tok = (w) => String(w || '').toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
// sửa chữ chép sai trong lời: "Nhà Sinh" → "Nhà Xinh" (cả cụm nhiều chữ; mọi chỗ xuất hiện). Trả mảng words mới hoặc null.
export function spellWords(words, from, to) {
  const f = String(from || '').trim().split(/\s+/).map(tok).filter(Boolean);
  const t = String(to || '').trim().split(/\s+/).filter(Boolean);
  if (!f.length || !t.length || !words?.length) return null;
  const out = [];
  let hit = 0;
  for (let i = 0; i < words.length; ) {
    if (f.every((x, j) => tok(words[i + j]?.w) === x)) {
      const first = words[i];
      const last = words[i + f.length - 1];
      const lead = String(first.w).match(/^[^\p{L}\p{N}]*/u)[0];
      const tail = String(last.w).match(/[^\p{L}\p{N}]*$/u)[0];
      if (t.length === f.length) t.forEach((x, j) => out.push({...words[i + j], w: (j === 0 ? lead : '') + x + (j === t.length - 1 ? tail : '')}));
      else out.push({...first, w: lead + t.join(' ') + tail, e: last.e});
      i += f.length;
      hit++;
    } else out.push(words[i++]);
  }
  return hit ? out : null;
}
function phudeLocal(p, text) {
  const raw = String(text || '');
  const m = raw.match(/(?:sửa|sua|đổi|doi)\s+(?:chữ\s+|chu\s+)?["“']?(.+?)["”']?\s+(?:thành|thanh|->|→)\s+["“']?(.+?)["”']?\s*$/i);
  if (m) {
    const words = spellWords(p.transcript?.words, m[1], m[2]);
    return words ? {reply: `Đã sửa “${m[1]}” → “${m[2]}” trong lời thoại + phụ đề.`, ops: [{op: 'transcript', value: {...p.transcript, words}}]} : {reply: `Không thấy “${m[1]}” trong lời thoại. Xem đúng chữ ở tab Lời thoại rồi gõ lại nhé.`, ops: []};
  }
  const low = ' ' + raw.toLowerCase() + ' ';
  const t = ' ' + plain(raw) + ' ';
  const col = COLORS.find(([re]) => re.test(low));
  if (col && /mau|nhan/.test(t)) return {reply: 'Đã đổi màu nhấn phụ đề.', ops: [{op: 'subs', set: {on: true, hl: col[1], by: 'user'}}]};
  if (/ cao hon | len cao | day len | doi len | dua len /.test(t)) return {reply: 'Đã dời phụ đề lên cao hơn.', ops: [{op: 'subs', set: {y: clamp((p.subs?.y ?? 0.7) - 0.08, 0.3, 0.9), by: 'user'}}]};
  const r = localCommand(p, /phu de/.test(t) ? raw : 'phụ đề ' + raw);
  if (!r.ops.length) return null;
  for (const o of r.ops) if (o.op === 'subs') o.set = {...o.set, by: 'user'};
  return {reply: 'Đã chỉnh phụ đề.', ops: r.ops};
}
function phudeSanitize(p, raw) {
  // op "subs" đã qua sanitizeOps của ai.js; ở đây đổi op "spell" (AI) → op transcript (sửa lời đã chép)
  let words = p.transcript?.words;
  const done = [];
  for (const o of Array.isArray(raw) ? raw : []) {
    if (o?.op !== 'spell' || !o.from || !o.to) continue;
    const w = spellWords(words, String(o.from).slice(0, 60), String(o.to).slice(0, 60));
    if (w) {
      words = w;
      done.push(`${o.from} → ${o.to}`);
    }
  }
  return done.length ? [{op: 'transcript', value: {...p.transcript, words}, say: 'Sửa chữ: ' + done.join(', ')}] : [];
}
function phudeRun(ed) {
  const p = ed.p;
  if (!p.transcript?.words?.length) return {reply: 'Chưa có lời để làm phụ đề — bấm AI dựng để AI nghe và chép lời trước nhé.', ops: []};
  const ps = PACKS[p.pack]?.subs || {};
  const style = SUB_STYLES[ps.style] ? ps.style : 'karaoke';
  return {reply: `Đã bật phụ đề kiểu “${SUB_STYLES[style].label}” theo phong cách ${PACKS[p.pack]?.name || 'đang dùng'}.`, ops: [{op: 'subs', set: {on: true, ...ps, style}}]};
}

// ---------- CHỮ ----------
function chuLocal(p, text, target) {
  const raw = String(text || '');
  const m = raw.match(/(?:thêm|them)\s+(?:chữ|chu|tiêu đề|tieu de)\s+["“']?(.+?)["”']?(?:\s+(?:ở|o|lúc|luc|tại|tai)\s+(?:giây|giay)\s*(\d+(?:[.,]\d+)?))?\s*$/i);
  if (m && !/^(mở đầu|mo dau|thu hút)/i.test(m[1])) {
    const T = m[2] ? clamp(num(m[2]), 0, Math.max(0, duration(p) - 1)) : 0.5;
    const it = newText(+T.toFixed(2), {main: m[1].toUpperCase().slice(0, 40)});
    return {reply: `Đã thêm chữ “${it.main}” ở giây ${T.toFixed(1)}.`, ops: [{op: 'add', list: 'texts', item: it}]};
  }
  const r = localCommand(p, text, target);
  return r.ops.length ? r : null;
}

// ---------- NHỊP CẮT & ZOOM ----------
const covered = (p, T) => p.broll.some((b) => T > b.start - 0.1 && T < b.start + b.dur + 0.1);
function nhipRun(ed) {
  const p = ed.p;
  const st = segStarts(p);
  const D = duration(p);
  const punch = genreOf(p).edit?.punch || 1.12;
  const ops = [];
  let tight = true;
  for (let i = 1; i < st.length; i++) {
    const T = st[i];
    const e = Math.min(st[i + 1] ?? D, T + 4);
    if (e - T < 0.5 || covered(p, T) || p.zooms.some((z) => T >= z.start - 0.3 && T < z.start + z.dur)) {
      tight = true;
      continue;
    }
    if (tight) ops.push({op: 'add', list: 'zooms', item: {id: uid('z'), start: +T.toFixed(2), dur: +(e - T).toFixed(2), scale: punch, kind: 'punch'}});
    tight = !tight;
  }
  return {reply: ops.length ? `Đã thêm ${ops.length} zoom giật che chỗ cắt lộ trên người nói (xen kẽ chặt / rộng).` : 'Các chỗ cắt đã được che (cảnh phụ hoặc zoom) — không cần thêm.', ops};
}
function nhipLocal(p, text, target) {
  const raw = String(text || '');
  const t = ' ' + plain(raw) + ' ';
  const m = t.match(/cat (?:doan |tu )?(\d+(?:[.,]\d+)?)\s*(?:s|giay)?\s*(?:-|–|den|toi)\s*(\d+(?:[.,]\d+)?)/);
  if (m) {
    const a = srcAt(p, num(m[1]));
    const b = srcAt(p, num(m[2]));
    if (a && b && b.t > a.t) return {reply: `Đã cắt đoạn ${m[1]}–${m[2]} giây.`, ops: [{op: 'cut', a: +a.t.toFixed(2), b: +b.t.toFixed(2)}]};
  }
  if (/may quay|chuyen dong/.test(t)) {
    const v = /tat|bo|khong/.test(t) ? null : /manh/.test(t) ? 'strong' : 'drift';
    return {reply: v ? 'Đã bật chuyển động máy quay.' : 'Đã tắt chuyển động máy quay.', ops: [{op: 'cam', v}]};
  }
  if (/bot zoom|bo zoom|xoa zoom|it zoom/.test(t)) {
    const all = /bo|xoa|het/.test(t);
    const list = all ? p.zooms : p.zooms.filter((z, i) => i % 2 === 1);
    return {reply: `Đã bỏ ${list.length} zoom.`, ops: list.map((z) => ({op: 'remove', id: z.id}))};
  }
  if (/zoom giat|che cho cat|nhip nhanh|nhanh hon/.test(t)) return nhipRun({p});
  if (/them zoom|zoom nhan/.test(t)) {
    const D = duration(p);
    const ops = [];
    for (const x of p.texts) {
      if (x.start > D - 1 || p.zooms.some((z) => Math.abs(z.start - x.start) < 1.5) || covered(p, x.start)) continue;
      ops.push({op: 'add', list: 'zooms', item: {id: uid('z'), start: +Math.max(0, x.start - 0.1).toFixed(2), dur: +Math.min(2.5, x.dur).toFixed(2), scale: 1.1}});
    }
    return {reply: ops.length ? `Đã thêm ${ops.length} zoom nhấn đúng lúc hiện chữ ý chính.` : 'Chưa có chỗ nào cần thêm zoom nhấn.', ops};
  }
  const r = localCommand(p, text, target);
  return r.ops.length ? r : null;
}
function nhipSanitize(p, raw) {
  const out = [];
  for (const o of Array.isArray(raw) ? raw : []) {
    if (o?.op === 'uncut' && isFinite(o.a) && isFinite(o.b) && +o.b > +o.a) out.push({op: 'uncut', a: +o.a, b: +o.b});
    else if (o?.op === 'cam') out.push({op: 'cam', v: ['drift', 'strong'].includes(o.v) ? o.v : null});
  }
  return out;
}

// ---------- CẢNH PHỤ ----------
function canhLocal(p, text, target) {
  const t = ' ' + plain(text) + ' ';
  if (/chuyen canh/.test(t) && / em | mo em | mem /.test(t) && p.broll.length) return {reply: `Đã đổi ${p.broll.length} cảnh phụ sang chuyển cảnh mờ êm.`, ops: p.broll.map((b) => ({op: 'update', id: b.id, set: {trans: 'soft'}}))};
  const r = localCommand(p, /canh/.test(t) || target ? text : 'cảnh ' + text, target);
  return r.ops.length ? r : null;
}

// ---------- ÂM THANH ----------
function amLocal(p, text, target) {
  const t = ' ' + plain(text) + ' ';
  const r = localCommand(p, / nhac | am thanh | tieng | sfx /.test(t) ? text : 'âm thanh ' + text, target);
  return r.ops.length ? r : null;
}

// bộ hiểu lệnh chỉ trả thao tác trong phạm vi skill; không còn gì → null (askAi báo “skill chưa hiểu”, không báo nhầm “đã làm n thay đổi”)
function scoped(key, fn) {
  return async (p, text, target) => {
    const r = await fn(p, text, target);
    if (!r) return null;
    const ops = scopeOps(key, p, r.ops);
    return ops.length || !r.ops.length ? {...r, ops} : null;
  };
}
registerSkillImpl('phude', {local: scoped('phude', phudeLocal), sanitize: phudeSanitize, run: phudeRun});
registerSkillImpl('chu', {local: scoped('chu', chuLocal)});
registerSkillImpl('amthanh', {local: scoped('amthanh', amLocal)});
registerSkillImpl('nhip', {local: scoped('nhip', nhipLocal), sanitize: nhipSanitize, run: nhipRun});
registerSkillImpl('canh', {local: scoped('canh', canhLocal)});
