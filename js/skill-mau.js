// SKILL CHỈNH MÀU CHUYÊN NGHIỆP (9/12, giai đoạn 1) — phần chạy của skill `mau` (skills.js).
// Bộ màu: grade.js (WebGL). Ở đây: tự cân màu (đo ảnh nhỏ timeline → src.fix từng cảnh + look hợp thể loại),
// bộ hiểu lệnh tiếng Việt trên máy (không cần AI), lọc op AI trả về, bảng chỉnh tay trong Kho › Skill.
// Mọi thay đổi qua applyOp + ed.history → Hoàn tác được. Chỉnh tay → p.grade.by = 'user' (Tự cân màu không đổi look khách đã chọn).
import {registerSkillImpl} from './skills.js';
import {applyOp} from './model.js';
import {drawFrame, W, H} from './render.js';
import {LOOKS, LOOK_MAP, GRADE_KEYS, GRADE_LABELS, analyzeSources, fixFromStats, statsText, setGradeBypass, gradeBypassed, hasWebGl, softGl, applyGrade, gradeParams, measure} from './grade.js';

// để kiểm thử (test/skills.cjs đo ms/khung + màu da) — như window.__dv
globalThis.__dvGrade = {applyGrade, gradeParams, measure, fixFromStats, hasWebGl, softGl, LOOKS, setGradeBypass, gradeBypassed};

const defAmt = (k) => LOOK_MAP[k]?.amt ?? 0.6;
const clamp = (x, a = -1, b = 1) => Math.max(a, Math.min(b, x));
const r2 = (x) => Math.round(x * 100) / 100;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
const plain = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd');

// look mặc định theo thể loại (phong cách đặc biệt thì theo phong cách)
const GENRE_LOOK = {bds: 'bdssang', banhang: 'sanpham', amthuc: 'ngonmat', kienthuc: 'tunhien', vlog: 'tuoi', chung: 'tunhien'};
const PACK_LOOK = {phim: 'film', sangtrong: 'sangtrong', caocap: 'sangtrong', neon: 'tealorange', nhatky: 'film', bepnha: 'ngonmat', chuyengia: 'bdssang'};
export function lookFor(p) {
  return PACK_LOOK[p.pack] || GENRE_LOOK[p.genre || 'chung'] || 'tunhien';
}
// video chính + mọi cảnh phụ (cả cảnh chưa đặt lên timeline — cân sẵn để lúc AI dựng ghép vào là đều màu)
const srcList = (p) => Object.values(p.sources || {}).filter((s) => s.kind === 'main' || s.kind === 'broll').sort((a, b) => (a.kind === 'main' ? -1 : b.kind === 'main' ? 1 : 0));
const srcName = (s) => (s.kind === 'main' ? 'Video chính' : `Cảnh “${s.name}”`);

// fix → lời dễ hiểu
export function fixSay(f) {
  if (!f) return 'giữ nguyên';
  const o = [];
  if (f.exposure > 0.04) o.push('sáng thêm');
  else if (f.exposure < -0.04) o.push('giảm sáng');
  if (f.temp < -0.04) o.push('bớt ám vàng');
  else if (f.temp > 0.04) o.push('bớt ám xanh');
  if (f.tint > 0.04) o.push('bớt ám xanh lá');
  else if (f.tint < -0.04) o.push('bớt ám hồng');
  if (f.contrast > 0.04) o.push('thêm tương phản');
  return o.length ? o.join(', ') : 'màu đã chuẩn, giữ nguyên';
}
const tiny = (f) => !f || ['exposure', 'temp', 'tint', 'contrast'].every((k) => Math.abs(f[k] || 0) < 0.02);

// đo mọi cảnh (lưu src.stats — số đo, không cần hoàn tác)
const tried = new Set(); // nguồn đã thử đo (ảnh hỏng thì không đo lại mãi)
const needMeasure = (p) => Object.values(p.sources || {}).some((s) => s.thumbs?.length && !s.stats && !tried.has(s.id));
async function measureAll(p, force = false) {
  if (!force && !needMeasure(p)) return;
  for (const s of Object.values(p.sources || {})) tried.add(s.id);
  const res = await analyzeSources(p);
  for (const [id, r] of Object.entries(res)) if (p.sources[id]) p.sources[id].stats = r.stats;
}

// TỰ CÂN MÀU: fix từng cảnh + look hợp thể loại (khách đã tự chọn look thì giữ)
export async function autoBalance(p) {
  await measureAll(p, true);
  const ops = [];
  const said = [];
  for (const s of srcList(p)) {
    if (!s.stats) continue;
    const f = fixFromStats(s.stats);
    const set = tiny(f) ? null : f;
    ops.push({op: 'fix', src: s.id, set, say: `Cân màu ${srcName(s).toLowerCase()}`});
    said.push(`${srcName(s)}: ${fixSay(set)}`);
  }
  const g = p.grade || {};
  let lookTxt = '';
  if (g.by === 'user' && (g.look || g.on === false)) {
    if (g.on === false) ops.push({op: 'grade', set: {on: true}, say: 'Bật lại chỉnh màu'});
    lookTxt = g.look ? `Giữ look bạn đã chọn “${LOOK_MAP[g.look]?.name || g.look}”.` : '';
  } else {
    const lk = lookFor(p);
    ops.push({op: 'grade', set: {on: true, look: lk, amt: 0.6, by: 'ai'}, say: `Phủ look “${LOOK_MAP[lk].name}”`});
    lookTxt = `Phủ look “${LOOK_MAP[lk].name}” 60% — ${LOOK_MAP[lk].desc.toLowerCase()}.`;
  }
  if (!said.length) return {reply: 'Chưa đo được cảnh nào (chưa có ảnh xem trước của video). Đợi video nạp xong rồi thử lại nhé.', ops: ops.filter((o) => o.op === 'grade')};
  return {reply: `Đã tự cân màu ${said.length} cảnh cho đều nhau — ${said.join('; ')}. ${lookTxt}`.trim(), ops};
}

function resetOps(p) {
  const ops = [{op: 'grade', reset: true, set: {on: true, look: null}, say: 'Về màu gốc'}];
  for (const s of Object.values(p.sources || {})) if (s.fix) ops.push({op: 'fix', src: s.id, set: null});
  return ops;
}

// ---------- BỘ HIỂU LỆNH TIẾNG VIỆT TRÊN MÁY ----------
// từ khoá → look (xét chữ CÓ DẤU trước vì “sáng trong” ≠ “sang trọng”)
const LOOK_WORDS = [
  [/sang trọng|trầm sang|cao cấp|luxury/, 'sangtrong'],
  [/sáng trong|nhà sáng|trắng sạch|bđs sáng/, 'bdssang'],
  [/phim nhựa|film|cổ điển|retro|hoài niệm|kodak/, 'film'],
  [/xanh[\s–-]*cam|teal|hollywood|điện ảnh|như phim|kiểu phim|cinematic/, 'tealorange'],
  [/hàn quốc|kiểu hàn|korea|trong trẻo/, 'hanquoc'],
  [/đen trắng|trắng đen|b&w/, 'dentrang'],
  [/ấm cúng|về nhà/, 'nhaam'],
  [/ngon mắt|món ăn|đồ ăn|ẩm thực/, 'ngonmat'],
  [/sản phẩm|đúng màu thật|trung thực/, 'sanpham'],
  [/trầm|buồn|cảm xúc|lạnh lùng/, 'tram'],
  [/vlog tươi|năng lượng/, 'tuoi'],
  [/tự nhiên|sạch sẽ/, 'tunhien'],
];
const PLAIN_LOOK = [
  [/sang trong|cao cap/, null], // không dấu: không đoán sang trọng / sáng trong
  [/phim nhua|co dien|hoai niem/, 'film'],
  [/xanh cam|dien anh|nhu phim|kieu phim/, 'tealorange'],
  [/han quoc|kieu han/, 'hanquoc'],
  [/den trang|trang den/, 'dentrang'],
  [/am cung/, 'nhaam'],
  [/ngon mat|mon an|do an|am thuc/, 'ngonmat'],
  [/san pham/, 'sanpham'],
  [/tu nhien/, 'tunhien'],
];
export function mauLocal(p, text) {
  const raw = ' ' + String(text || '').toLowerCase() + ' ';
  const t = ' ' + plain(text) + ' ';
  if (/mau goc|bo chinh mau|tat chinh mau|xoa chinh mau|bo het mau|ve ban goc|ban goc|reset/.test(t)) return {reply: 'Đã về màu gốc: bỏ look, bỏ cân màu từng cảnh.', ops: resetOps(p)};
  if (/tu can|can mau|can bang mau|tu dong|tu chinh|auto|can sang|deu mau|cho deu/.test(t)) return autoBalance(p);
  const amt = /hoi |chut|mot xiu| xiu|nhe |ti |mot it|it thoi/.test(t) ? 0.08 : /nhieu|rat |that |manh|han len|qua di/.test(t) ? 0.26 : 0.15;
  const g = p.grade || {};
  const set = {};
  const say = [];
  // look
  let lk = null;
  for (const [re, k] of LOOK_WORDS) if (re.test(raw)) {
    lk = k;
    break;
  }
  if (!lk) for (const [re, k] of PLAIN_LOOK) if (re.test(t)) {
    lk = k;
    break;
  }
  for (const l of LOOKS) if (!lk && raw.includes(l.name.toLowerCase())) lk = l.key;
  if (lk) {
    set.look = lk;
    set.amt = /nhe|hoi|chut/.test(t) ? 0.4 : /manh|dam|nhieu/.test(t) ? 0.9 : g.look === lk ? g.amt ?? defAmt(lk) : defAmt(lk);
    say.push(`phủ look “${LOOK_MAP[lk].name}” ${Math.round(set.amt * 100)}%`);
  }
  const add = (k, d, s) => {
    set[k] = r2(clamp((set[k] ?? g[k] ?? 0) + d));
    say.push(s);
  };
  // sáng / tối
  if (/sáng quá|chói|cháy sáng/.test(raw) || / sang qua | choi | toi lai | toi hon | giam sang | bot sang | toi di /.test(t)) add('exposure', -amt, 'giảm sáng');
  else if (/sáng hơn|sáng lên|tăng sáng|sáng thêm|tối quá|bị tối|hơi tối|sáng ra/.test(raw) || / sang hon | sang len | tang sang | sang them | toi qua | bi toi /.test(t)) add('exposure', amt, 'sáng hơn');
  if (/cửa sổ|vùng sáng|bầu trời|cháy/.test(raw) || / cua so | vung sang | bau troi /.test(t)) add('highlights', -amt * 1.8, 'giữ vùng sáng / cửa sổ không cháy');
  if (/vùng tối|chỗ tối|mở tối|bóng tối/.test(raw) || / vung toi | cho toi /.test(t)) add('shadows', amt * 1.8, 'mở vùng tối');
  // nhiệt độ màu
  if (/bớt ấm|bớt vàng|ám vàng|ngả vàng|lạnh|mát|xanh dương|bớt cam/.test(raw) || / bot am | bot vang | am vang | nga vang | lanh | mat hon | mat me | mat len /.test(t)) add('temp', -amt, 'mát hơn (bớt vàng)');
  else if (/ấm|nắng chiều|vàng hơn|hoàng hôn|bớt xanh|bớt lạnh|ám xanh/.test(raw) || / am hon | am len | am ap | nang chieu | bot lanh | am xanh /.test(t)) add('temp', amt, 'ấm hơn');
  // tông hồng / xanh lá
  if (/da hồng|hồng hơn|bớt xanh lá|ám xanh lá/.test(raw) || / hong hon | bot xanh la | am xanh la /.test(t)) add('tint', amt * 0.6, 'da hồng hào hơn (bớt xanh lá)');
  else if (/bớt hồng|ám hồng|ám tím/.test(raw) || / bot hong | am hong /.test(t)) add('tint', -amt * 0.6, 'bớt ám hồng');
  // độ rực
  if (/nhạt|bớt màu|ít màu|dịu|bớt rực|bớt đậm/.test(raw) || / nhat | bot mau | it mau | diu | bot ruc /.test(t)) add('sat', -amt * 1.3, 'màu dịu hơn');
  else if (/rực|tươi|đậm màu|màu đậm|nhiều màu|bão hoà|bão hòa|nổi màu/.test(raw) || / ruc | tuoi | dam mau | mau dam | noi mau /.test(t)) {
    add('vib', amt * 1.6, 'màu rực hơn (giữ màu da)');
    set.sat = r2(clamp((g.sat || 0) + amt * 0.3));
  }
  // tương phản
  if (/bớt tương phản|giảm tương phản|mềm|bớt gắt/.test(raw) || / bot tuong phan | giam tuong phan | mem | bot gat /.test(t)) add('contrast', -amt, 'mềm hơn (bớt tương phản)');
  else if (/tương phản|có chiều sâu|rõ nét|nét hơn|đậm đà|sắc nét/.test(raw) || / tuong phan | chieu sau | ro net | net hon /.test(t)) add('contrast', amt, 'tương phản hơn');
  if (/phai|bạc màu|film nhẹ/.test(raw) || / phai | bac mau /.test(t)) add('fade', amt * 1.5, 'đen phai kiểu film');
  if (!Object.keys(set).length) return null;
  set.on = true;
  set.by = 'user';
  return {reply: `Đã chỉnh màu: ${say.join(', ')}. Không đúng ý thì bấm Hoàn tác hoặc nói “${amt > 0.1 ? 'hơi' : 'nhiều'} hơn chút”.`, ops: [{op: 'grade', set, say: 'Chỉnh màu: ' + say[0]}]};
}

// ---------- LỌC OP AI ----------
export function mauSanitize(p, raw) {
  const out = [];
  for (const o of Array.isArray(raw) ? raw : []) {
    if (o?.op === 'grade') {
      const set = {};
      const s = o.set && typeof o.set === 'object' ? o.set : {};
      for (const k of GRADE_KEYS) if (isFinite(s[k]) && s[k] !== null && s[k] !== '') set[k] = r2(clamp(+s[k]));
      if ('look' in s) set.look = LOOK_MAP[s.look] ? s.look : null;
      if (isFinite(s.amt) && s.amt !== null) set.amt = r2(clamp(+s.amt, 0, 1));
      if (typeof s.on === 'boolean') set.on = s.on;
      if (!Object.keys(set).length && !o.reset) continue;
      set.by = 'user'; // khách nhờ → coi như khách chọn (Tự cân màu không ghi đè)
      out.push({op: 'grade', set, ...(o.reset ? {reset: true} : {}), ...(o.say ? {say: String(o.say).slice(0, 80)} : {})});
    } else if (o?.op === 'fix' && p.sources?.[o.src]) {
      let set = null;
      if (o.set && typeof o.set === 'object') {
        set = {};
        for (const k of ['exposure', 'temp', 'tint', 'contrast']) set[k] = r2(clamp(+o.set[k] || 0, -1, 1));
        if (tiny(set)) set = null;
      }
      out.push({op: 'fix', src: o.src, set});
    }
    // op "look" (lớp phủ) đã được sanitizeOps của ai.js nhận — không lặp lại ở đây
  }
  return out.slice(0, 20);
}

export async function mauContext(p) {
  await measureAll(p);
  return {
    grade: p.grade || null,
    grade_looks: LOOKS.map((l) => ({key: l.key, name: l.name, desc: l.desc})),
    grade_sources: srcList(p).map((s) => ({id: s.id, name: s.name, kind: s.kind, do: statsText(s.stats), fix: s.fix || null})),
  };
}

// ---------- BẢNG CHỈNH TAY (Kho › Skill › Chỉnh màu) ----------
const thumbCache = new Map();
function thumbKey(p, T, lk) {
  const g = p.grade || {};
  const fx = Object.values(p.sources || {}).map((s) => s.id + ':' + (s.fix ? Object.values(s.fix).join(',') : '')).join('|');
  return [lk, p.format, (T || 0).toFixed(1), GRADE_KEYS.map((k) => g[k] || 0).join(','), g.amt, fx, p.broll.length].join('~');
}
function drawLookThumbs(ed, box) {
  const p = ed.p;
  if (!ed.player?.p || !p.main) return;
  const T = ed.player.T;
  let fr = null;
  const bare = {...p, look: null, texts: [], stickers: [], subs: {on: false}, cta: {on: false}};
  for (const c of box.querySelectorAll('canvas[data-mlp]')) {
    const lk = c.dataset.mlp;
    const key = thumbKey(p, T, lk);
    const g = c.getContext('2d');
    let hit = thumbCache.get(key);
    if (!hit) {
      fr = fr || ed.player.frames();
      hit = document.createElement('canvas');
      hit.width = c.width;
      hit.height = c.height;
      const hg = hit.getContext('2d');
      hg.setTransform(c.width / W, 0, 0, c.height / H, 0, 0);
      const grade = lk === '-' ? {...(p.grade || {}), on: true, look: null} : {...(p.grade || {}), on: true, look: lk, amt: Math.max(defAmt(lk), p.grade?.look === lk ? p.grade.amt ?? 0 : 0)};
      drawFrame(hg, {...bare, grade}, T, fr, {placeholder: true});
      thumbCache.set(key, hit);
      if (thumbCache.size > 60) thumbCache.delete(thumbCache.keys().next().value);
    }
    g.drawImage(hit, 0, 0);
  }
}
const pc = (x) => Math.round((x || 0) * 100);
export function mauPanel(ed) {
  const p = ed.p;
  if (!p?.main) return '<p class="hint">Thêm video chính để chỉnh màu.</p>';
  const g = p.grade || {};
  const on = g.on !== false;
  const genre = p.genre || 'chung';
  const looks = [...LOOKS].sort((a, b) => (b.g.includes(genre) ? 1 : 0) - (a.g.includes(genre) ? 1 : 0));
  const th = Math.round((72 * H) / W);
  const lookBtn = (k, name, title) => `<button type="button" class="mau-lk${(g.look || '-') === k && on ? ' on' : ''}" data-mlook="${k}" title="${esc(title)}"><canvas width="72" height="${th}" data-mlp="${k}"></canvas><small>${esc(name)}</small></button>`;
  const sl = (k, l, min, max, val, fmt) => `<label class="fl mau-sl"><span>${l}</span><output>${fmt(val)}</output><input type="range" min="${min}" max="${max}" step="0.01" value="${val}" data-mg="${k}"></label>`;
  const sgn = (v) => (v > 0.004 ? '+' : '') + pc(v);
  const srcs = srcList(p);
  return `<div class="mau">
    <div class="mau-top">
      <button type="button" class="chip-b acc" data-runskill="mau">✦ Tự cân màu</button>
      <button type="button" class="chip-b" data-mau-ab title="Giữ để xem màu gốc, thả ra để xem sau khi chỉnh">◐ Giữ xem Trước / Sau</button>
      <button type="button" class="chip-b" data-mau="reset">↺ Về màu gốc</button>
    </div>
    ${!hasWebGl() ? '<p class="hint">Máy này không có WebGL — dùng bộ lọc gần đúng (màu có thể khác chút so với máy khác).</p>' : softGl() ? '<p class="hint">Máy chưa bật tăng tốc đồ hoạ — xem nhanh dùng bộ lọc gần đúng cho mượt, video xuất ra vẫn đúng màu.</p>' : ''}
    <h5>Look màu <small class="mau-sub">${on && LOOK_MAP[g.look] ? esc(LOOK_MAP[g.look].name) : 'Chưa phủ look'}</small></h5>
    <div class="mau-looks">${lookBtn('-', 'Không look', 'Chỉ giữ cân màu từng cảnh')}${looks.map((l) => lookBtn(l.key, l.name, l.desc)).join('')}</div>
    ${LOOK_MAP[g.look] && on ? sl('amt', 'Độ mạnh look', 0, 1, g.amt ?? 1, (v) => pc(v) + '%') : ''}
    <h5>Chỉnh tay</h5>
    <div class="mau-sliders">${GRADE_KEYS.map((k) => sl(k, GRADE_LABELS[k], -1, 1, g[k] || 0, sgn)).join('')}</div>
    <h5>Cân màu từng cảnh</h5>
    <div class="mau-srcs">${srcs
      .map((s) => `<label class="mau-src"><span class="mau-th"${s.thumbs?.[0] ? ` style="background-image:url(${s.thumbs[Math.floor((s.thumbs.length - 1) / 2)]})"` : ''}></span>
        <span class="mau-tx"><b>${esc(srcName(s))}</b><small>${s.stats ? esc(statsText(s.stats)) : 'Chưa đo'}${s.fix ? ' · ' + esc(fixSay(s.fix)) : ''}</small></span>
        <input type="checkbox" class="mau-sw" data-mfix="${esc(s.id)}" ${s.fix ? 'checked' : ''} aria-label="Cân màu ${esc(s.name)}"></label>`)
      .join('')}</div>
    <p class="hint">Màu chỉ áp lên video (chữ, hình, phụ đề giữ nguyên màu). Xem trước = bản xuất.</p>
  </div>`;
}

export function mauBind(box, ed, {toast}) {
  const root = box.querySelector('.skl-panel .mau');
  if (!root) return;
  const p = ed.p;
  // ảnh xem trước look (đợi khung hình có)
  requestAnimationFrame(() => drawLookThumbs(ed, root));
  const commit = (ops) => {
    ed.history.push(ed.p);
    for (const o of ops) applyOp(ed.p, o);
    ed.changed(true, true);
  };
  root.addEventListener('click', async (e) => {
    const lk = e.target.closest('[data-mlook]');
    if (lk) {
      const k = lk.dataset.mlook;
      commit([{op: 'grade', set: k === '-' ? {on: true, look: null, by: 'user'} : {on: true, look: k, amt: ed.p.grade?.look === k ? ed.p.grade.amt ?? defAmt(k) : defAmt(k), by: 'user'}}]);
      return;
    }
    if (e.target.closest('[data-mau="reset"]')) {
      commit(resetOps(ed.p));
      toast('Đã về màu gốc');
    }
  });
  // giữ để xem Trước / Sau
  const ab = root.querySelector('[data-mau-ab]');
  const hold = (v) => {
    setGradeBypass(v);
    ab.classList.toggle('on', v);
    ed.player.dirty = true;
  };
  ab.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    hold(true);
  });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) ab.addEventListener(ev, () => hold(false));
  ab.addEventListener('keydown', (e) => (e.key === ' ' || e.key === 'Enter') && hold(true));
  ab.addEventListener('keyup', () => hold(false));
  // thanh trượt: kéo = xem ngay (không dựng lại bảng), thả = lưu + hoàn tác được
  let pushed = false;
  root.addEventListener('input', (e) => {
    const k = e.target.dataset?.mg;
    if (!k) return;
    if (!pushed) {
      ed.history.push(ed.p);
      pushed = true;
    }
    const v = +e.target.value;
    ed.p.grade = {...(ed.p.grade || {}), on: true, [k]: v, by: 'user'};
    const o = e.target.closest('label')?.querySelector('output');
    if (o) o.textContent = k === 'amt' ? pc(v) + '%' : (v > 0.004 ? '+' : '') + pc(v);
    ed.p._rev = (ed.p._rev || 0) + 1;
    ed.player.dirty = true;
  });
  root.addEventListener('change', async (e) => {
    if (e.target.dataset?.mg) {
      pushed = false;
      ed.changed(true, true);
      return;
    }
    const id = e.target.dataset?.mfix;
    if (!id) return;
    const s = ed.p.sources[id];
    if (!s) return;
    let set = null;
    if (e.target.checked) {
      if (!s.stats) await measureAll(ed.p, true);
      set = s.stats ? fixFromStats(s.stats) : null;
      if (tiny(set)) {
        toast(`${srcName(s)}: màu đã chuẩn, không cần cân`);
        set = null;
      }
    }
    commit([{op: 'fix', src: id, set}]);
  });
  // cảnh phụ cần đo → đo ngầm rồi vẽ lại bảng (1 lần)
  if (needMeasure(p)) {
    measureAll(p).then(() => {
      if (document.contains(root)) ed.changed(false);
    });
  }
}

registerSkillImpl('mau', {
  run: (ed) => autoBalance(ed.p),
  local: (p, text) => mauLocal(p, text),
  context: mauContext,
  sanitize: (p, raw) => mauSanitize(p, raw),
  panel: mauPanel,
  bind: mauBind,
});
