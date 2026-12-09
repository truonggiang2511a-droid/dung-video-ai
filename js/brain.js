// BỘ NÃO ĐIỀU KHIỂN APP (giai đoạn 3, 9/12): khách nhắn trong ô chat → AI (hoặc bộ hiểu lệnh trên máy) điều khiển CẢ APP, không chỉ sửa dự án.
//  • Op mới `app` trong ops AI trả: {"op":"app","do":"open|genre|format|pack|density|pace|stock|seek|play|pause|select|skill|auto|approve|export|connect|gen|undo|addVideo|addBroll", …}
//  • main.js đăng ký hành động bằng registerAction(name, fn, {confirm}) + registerState(fn) + registerUi({confirm, mobile}) — brain.js KHÔNG import main.js.
//  • Hành động tốn tiền / ghi đè (dựng lại khi đã dựng, duyệt bản nháp) → thẻ xác nhận trong tin nhắn chat (điện thoại: hộp xác nhận), khách bấm mới chạy.
//    Xuất video KHÔNG tự chạy: chỉ mở hộp Xuất, khách bấm “Bắt đầu xuất”.
//  • appState() = tóm tắt trạng thái app gửi kèm dự án cho AI (tab đang mở, skill, khoá AI, đã duyệt, danh sách skill + lệnh) → AI trả lời câu hỏi về app.
//  • localApp() = bộ hiểu lệnh trên máy (không cần AI, không tốn lượt) cho câu lệnh app phổ biến; answerLocal() = trả lời câu hỏi đơn giản khi không có AI.
//  • chipsFor() = gợi ý nhanh trong khung chat trống theo trạng thái.
import {SKILLS, SKILL_MAP, skillByCmd} from './skills.js';
import {GENRES, FORMATS} from './templates.js';
import {CUT_PACE} from './media.js';
import {PACKS} from './styles.js';

const plain = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
const fmtT = (s) => {
  s = Math.max(0, +s || 0);
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
};

// ---------- đăng ký từ main.js ----------
const ACTIONS = {};
let stateFn = () => ({});
let ui = {confirm: async () => false, mobile: () => false, say: () => {}};
export function registerAction(name, fn, opt = {}) {
  ACTIONS[name] = {fn, confirm: opt.confirm || false};
}
export const registerState = (fn) => (stateFn = fn);
export const registerUi = (o) => Object.assign(ui, o);

// ---------- danh mục ----------
export const LIB_TABS = {video: 'Video', skill: 'Skill', gen: 'Tạo bằng AI', text: 'Chữ mẫu', emoji: 'Hình', anim: 'Emoji động', icon: 'Icon', gfx: 'Đồ hoạ', sfx: 'Âm thanh', fx: 'Hiệu ứng', stock: 'Pixabay'};
const PANES = {media: 'Kho', script: 'Lời thoại', video: 'bảng Video (thể loại, khổ, nhịp cắt)', chat: 'Trợ lý AI', skill: 'Kho › Skill', keys: 'Kết nối AI'};
const DENSITY = {it: 'Ít', vua: 'Vừa', nhieu: 'Nhiều'};
const PACE_ORDER = ['natural', 'tight', 'snappy'];
// tên gọi tiếng Việt (không dấu) → khoá
const TAB_WORDS = [
  [/am thanh|sfx|tieng/, 'sfx'],
  [/emoji dong|hinh dong/, 'anim'],
  [/chu mau|mau chu/, 'text'],
  [/do hoa/, 'gfx'],
  [/hieu ung|mau video|loc mau/, 'fx'],
  [/pixabay|canh mang|canh tram/, 'stock'],
  [/tao bang ai|tao anh|tao canh/, 'gen'],
  [/skill|ky nang/, 'skill'],
  [/icon|bieu tuong/, 'icon'],
  [/hinh|emoji|sticker/, 'emoji'],
  [/video|canh phu|file/, 'video'],
];
const GENRE_WORDS = [
  [/bat dong san|bds|nha dat/, 'bds'],
  [/ban hang|san pham/, 'banhang'],
  [/am thuc|mon an|nau an|do an/, 'amthuc'],
  [/kien thuc|giao duc|chia se kien thuc/, 'kienthuc'],
  [/vlog|du lich|doi song/, 'vlog'],
  [/chung|mac dinh/, 'chung'],
];
const FORMAT_WORDS = [
  [/16 ?[:x/] ?9|ngang|youtube/, '16:9'],
  [/1 ?[:x/] ?1|vuong/, '1:1'],
  [/4 ?[:x/] ?5/, '4:5'],
  [/9 ?[:x/] ?16|doc|tiktok|reels|shorts/, '9:16'],
];

// ---------- KIỂM TRA op app do AI trả ----------
export function sanitizeApp(raw) {
  const out = [];
  for (const o of Array.isArray(raw) ? raw : []) {
    if (o?.op !== 'app' || typeof o.do !== 'string') continue;
    const a = cleanAct(o);
    if (a) out.push(a);
    if (out.length >= 6) break;
  }
  return out;
}
function cleanAct(o) {
  const d = o.do;
  switch (d) {
    case 'open': {
      let pane = String(o.pane || '').toLowerCase();
      if (['kho', 'lib', 'library'].includes(pane)) pane = 'media';
      if (['loithoai', 'transcript', 'lời thoại'].includes(pane)) pane = 'script';
      if (['edit', 'settings', 'bangvideo'].includes(pane)) pane = 'video';
      if (['connect', 'ketnoi'].includes(pane)) pane = 'keys';
      const tab = LIB_TABS[o.tab] ? o.tab : '';
      if (tab && !pane) pane = 'media';
      if (!PANES[pane]) return null;
      if (pane === 'skill') return {do: 'open', pane: 'media', tab: 'skill'};
      return {do: 'open', pane, ...(pane === 'media' && tab ? {tab} : {})};
    }
    case 'genre':
      return GENRES[o.key] ? {do: 'genre', key: o.key} : null;
    case 'format':
      return FORMATS[o.key] ? {do: 'format', key: o.key} : null;
    case 'pack':
      return PACKS[o.key] ? {do: 'pack', key: o.key} : null;
    case 'density':
      return DENSITY[o.key] ? {do: 'density', key: o.key} : null;
    case 'pace':
      return CUT_PACE[o.key] ? {do: 'pace', key: o.key} : null;
    case 'stock':
      return {do: 'stock', on: o.on !== false && o.on !== 'off'};
    case 'seek':
      return isFinite(+o.t) && +o.t >= 0 ? {do: 'seek', t: +o.t} : null;
    case 'play':
    case 'pause':
    case 'auto':
    case 'approve':
    case 'export':
    case 'connect':
    case 'undo':
    case 'addVideo':
    case 'addBroll':
      return {do: d};
    case 'select':
      return typeof o.id === 'string' && o.id ? {do: 'select', id: o.id.slice(0, 40)} : null;
    case 'skill': {
      if (o.key === null || o.key === '' || o.key === 'off') return {do: 'skill', key: null};
      const sk = SKILL_MAP[o.key] || skillByCmd(o.key);
      return sk ? {do: 'skill', key: sk.key, ...(o.auto ? {auto: true} : {}), ...(o.run ? {run: true} : {})} : null;
    }
    case 'gen':
      return {do: 'gen', kind: o.kind === 'image' ? 'image' : 'video', prompt: String(o.prompt || '').slice(0, 1200), dur: Math.max(2, Math.min(10, Math.round(+o.dur || 4)))};
  }
  return null;
}

// ---------- mô tả bằng lời (hiện trong tin nhắn + con trỏ) ----------
export function describe(a) {
  switch (a.do) {
    case 'open':
      return a.pane === 'media' ? `Mở Kho${a.tab ? ' › ' + LIB_TABS[a.tab] : ''}` : `Mở ${PANES[a.pane]}`;
    case 'genre':
      return `Đổi thể loại: ${GENRES[a.key].label}`;
    case 'format':
      return `Đổi khổ hình: ${FORMATS[a.key].label}`;
    case 'pack':
      return `Phong cách: ${PACKS[a.key].name}`;
    case 'density':
      return `Chữ điểm nhấn: ${DENSITY[a.key]}`;
    case 'pace':
      return `Nhịp cắt khoảng lặng: ${CUT_PACE[a.key].label}`;
    case 'stock':
      return a.on ? 'Bật cảnh trám Pixabay' : 'Tắt cảnh trám Pixabay';
    case 'seek':
      return `Tua tới ${fmtT(a.t)}`;
    case 'play':
      return 'Phát video';
    case 'pause':
      return 'Tạm dừng';
    case 'select':
      return 'Chọn clip';
    case 'skill':
      return a.key ? `Gọi skill ${SKILL_MAP[a.key].icon} ${SKILL_MAP[a.key].name}` : 'Tắt skill';
    case 'auto':
      return 'AI dựng lại từ đầu';
    case 'approve':
      return 'Duyệt bản xem nhanh';
    case 'export':
      return 'Mở hộp Xuất video';
    case 'connect':
      return 'Mở Kết nối AI (dán khoá)';
    case 'gen':
      return `Mở Tạo ${a.kind === 'image' ? 'ảnh' : 'video'} bằng AI`;
    case 'undo':
      return 'Hoàn tác bước trước';
    case 'addVideo':
      return 'Chọn video chính';
    case 'addBroll':
      return 'Chọn cảnh phụ';
  }
  return a.do;
}
function needsConfirm(a) {
  const c = ACTIONS[a.do]?.confirm;
  return typeof c === 'function' ? !!c(a) : !!c;
}
const CONFIRM_TEXT = {
  auto: ['AI sẽ dựng lại toàn bộ: cảnh phụ, chữ, hiệu ứng hiện tại được thay mới (chỗ bạn sửa tay cũng mất).', 'Dựng lại'],
  approve: ['Duyệt nghĩa là bạn đã xem hết bản xem nhanh và ưng ý — sau đó mới xuất được file video.', 'Duyệt'],
};

// ---------- chạy ----------
async function runOne(a) {
  const h = ACTIONS[a.do];
  if (!h) return false;
  try {
    await h.fn(a);
    return true;
  } catch (e) {
    ui.say?.('Không làm được: ' + (e.message || e));
    return false;
  }
}
const pending = new Map();
let pid = 0;
// HTML gắn vào tin nhắn trả lời: dòng “đã làm” + thẻ xác nhận (máy tính). Gọi TRƯỚC runActs.
export function actsHtml(acts) {
  if (!acts?.length) return '';
  const mob = ui.mobile();
  return acts
    .map((a) => {
      if (needsConfirm(a) && !mob) {
        const id = 'ap' + ++pid;
        pending.set(id, a);
        const [why, ok] = CONFIRM_TEXT[a.do] || ['Bạn xác nhận nhé?', 'Đồng ý'];
        return `<div class="app-prop" data-appcard="${id}"><small>Cần bạn xác nhận · ${esc(describe(a))}</small><p>${esc(why)}</p><div class="msg-act"><button type="button" class="btn primary xs" data-appgo="${id}">${esc(ok)}</button><button type="button" class="btn ghost xs" data-appno="${id}">Thôi</button></div></div>`;
      }
      return `<div class="app-done">→ ${esc(describe(a))}</div>`;
    })
    .join('');
}
// chạy các hành động không cần xác nhận (điện thoại: hành động cần xác nhận → hộp xác nhận). Gọi SAU khi máy rảnh (ed.busy = false).
export async function runActs(acts) {
  const mob = ui.mobile();
  for (const a of acts || []) {
    if (needsConfirm(a)) {
      if (!mob) continue; // máy tính: chờ khách bấm thẻ xác nhận
      const [why, ok] = CONFIRM_TEXT[a.do] || ['Bạn xác nhận nhé?', 'Đồng ý'];
      if (!(await ui.confirm(describe(a), why, ok))) continue;
    }
    await runOne(a);
  }
}
document.addEventListener('click', async (e) => {
  const go = e.target.closest?.('[data-appgo]');
  const no = e.target.closest?.('[data-appno]');
  const b = go || no;
  if (!b) return;
  const id = b.dataset.appgo || b.dataset.appno;
  const a = pending.get(id);
  const card = document.querySelector(`[data-appcard="${id}"]`);
  if (!a) return;
  pending.delete(id);
  if (card) card.querySelector('.msg-act').innerHTML = `<span>${go ? '✓ Đã xác nhận' : 'Đã bỏ qua'}</span>`;
  if (go) await runOne(a);
});

// ---------- tóm tắt trạng thái app cho AI ----------
export function appState() {
  let s = {};
  try {
    s = stateFn() || {};
  } catch (e) {
    s = {};
  }
  return {
    ...s,
    skills: SKILLS.map((k) => ({key: k.key, cmd: k.cmd, name: k.name, desc: k.desc})),
    actions: Object.keys(ACTIONS),
  };
}

// ---------- BỘ HIỂU LỆNH TRÊN MÁY (không cần AI) ----------
// Chỉ nhận câu LỆNH NGẮN rõ ràng (khớp cả câu) để không giành việc sửa video của AI. Trả {reply, acts} hoặc null.
const POLITE = /\b(giup|giun|dum|ho|cho minh|cho toi|minh|nhe|nha|voi|a|lam on|vui long|duoc khong|dc khong|luon|ngay)\b/g;
const squash = (t) => t.replace(POLITE, ' ').replace(/[.,!?;…"“”]+/g, ' ').replace(/\s+/g, ' ').trim();
export function localApp(p, text) {
  const raw = String(text || '').trim();
  if (!raw || raw.length > 80 || raw.startsWith('/')) return null;
  const t0 = plain(raw);
  // câu HỎI (“skill nào chỉnh màu?”, “xuất video thế nào?”) không phải lệnh → để AI / answerLocal trả lời
  if (/\?\s*$/.test(raw) || / (nao|gi|sao|vay|chua|bao nhieu|the nao|nhu nao|o dau)( |$)/.test(' ' + t0 + ' ')) return null;
  const t = squash(t0);
  const acts = [];
  let m;
  const st = appState();
  // hoàn tác
  if (/^(hoan tac|undo|quay lai buoc truoc|tro lai buoc truoc)$/.test(t)) acts.push({do: 'undo'});
  // phát / dừng / tua
  else if (/^(phat|play|chay|xem|phat video|chay video|xem lai|phat lai)( tu dau| lai tu dau)?$/.test(t)) {
    if (/tu dau|lai$/.test(t)) acts.push({do: 'seek', t: 0});
    acts.push({do: 'play'});
  } else if (/^(dung|tam dung|dung lai|pause|stop|ngung)( video| phat)?$/.test(t)) acts.push({do: 'pause'});
  else if ((m = t.match(/^(tua|nhay|chuyen|di|den|toi)( toi| den| ve| sang)? (giay (thu )?)?(\d+([.,]\d+)?|\d+:\d{1,2})( giay| s)?( (roi|va) (phat|chay|xem))?$/))) {
    const v = m[5].includes(':') ? +m[5].split(':')[0] * 60 + +m[5].split(':')[1] : +m[5].replace(',', '.');
    acts.push({do: 'seek', t: v});
    if (m[8]) acts.push({do: 'play'});
  } else if (/^(tua|nhay|ve|quay ve)( ve| toi)? (dau|dau video|0)$/.test(t)) acts.push({do: 'seek', t: 0});
  else if (/^(tua|nhay|toi|den)( toi| den| ve)? (cuoi|cuoi video)$/.test(t)) acts.push({do: 'seek', t: Math.max(0, (st.duration || 0) - 1)});
  // mở bảng
  else if ((m = t.match(/^(mo|xem|vao|bat|hien|tim)( ra)? (kho|thu vien)( (.+))?$/)) || (m = t.match(/^(mo|xem|vao|hien)( ra)? (tab |muc )?(am thanh|hinh|icon|emoji dong|chu mau|do hoa|hieu ung|pixabay|tao bang ai)()$/))) {
    const rest = m[5] || m[4] || '';
    const tab = (TAB_WORDS.find(([re]) => re.test(rest)) || [])[1] || '';
    acts.push({do: 'open', pane: 'media', ...(tab ? {tab} : {})});
  } else if (/^((mo|xem|vao|hien) )?(tab |muc |bang )?loi thoai$/.test(t) || /^(mo|xem|hien) (ban )?(chep loi|transcript)$/.test(t)) acts.push({do: 'open', pane: 'script'});
  else if (/^((mo|xem|vao) )?(bang video|cai dat video|thiet lap video)$/.test(t)) acts.push({do: 'open', pane: 'video'});
  else if (/^((mo|xem) )?(danh sach )?(skill|cac skill|ky nang)$/.test(t)) acts.push({do: 'open', pane: 'media', tab: 'skill'});
  else if (/^(ket noi( ai| khoa( api)?)?|dan khoa( api)?|nhap khoa( api)?|connect|them khoa( api)?)$/.test(t)) acts.push({do: 'connect'});
  // khổ hình
  else if ((m = t.match(/^((doi|chuyen|dung|chon|lam)( sang| thanh| qua)? )?(kho|khung|ti le|video)( hinh)? (.+)$/)) && FORMAT_WORDS.some(([re]) => re.test(m[6]))) {
    acts.push({do: 'format', key: FORMAT_WORDS.find(([re]) => re.test(m[6]))[1]});
  } else if ((m = t.match(/^(doi|chuyen|lam)( sang| thanh| qua)? (video )?(ngang|doc|vuong|16 ?[:x] ?9|9 ?[:x] ?16|1 ?[:x] ?1|4 ?[:x] ?5)$/))) {
    acts.push({do: 'format', key: FORMAT_WORDS.find(([re]) => re.test(m[4]))[1]});
  }
  // thể loại
  else if ((m = t.match(/^((doi|chuyen|chon|dung)( sang| thanh| qua)? )?the loai (.+)$/)) && GENRE_WORDS.some(([re]) => re.test(m[4]))) {
    acts.push({do: 'genre', key: GENRE_WORDS.find(([re]) => re.test(m[4]))[1]});
  }
  // skill
  else if (/^(tat|bo|thoi dung|khong dung) skill( nay)?$/.test(t)) acts.push({do: 'skill', key: null});
  else if ((m = t.match(/^((goi|bat|dung|mo|chon) )?skill (.+)$/))) {
    const sk = findSkill(m[3]);
    if (sk) acts.push({do: 'skill', key: sk.key});
    else acts.push({do: 'open', pane: 'media', tab: 'skill'});
  }
  // nhịp cắt
  else if ((m = t.match(/^(nhip( cat)?|cat( khoang lang)?) (nhanh|gon|cham|thua|tu nhien|rat gon)( hon)?( chut| mot chut)?$/))) {
    const cur = PACE_ORDER.indexOf(st.cutPace || 'tight');
    const w = m[4];
    const key = w === 'tu nhien' ? 'natural' : w === 'rat gon' ? 'snappy' : /nhanh|gon/.test(w) ? (m[5] ? PACE_ORDER[Math.min(2, cur + 1)] : 'tight') : PACE_ORDER[Math.max(0, cur - 1)];
    acts.push({do: 'pace', key});
    if (st.aiDone) acts.push({do: 'auto'});
  }
  // mật độ chữ
  else if ((m = t.match(/^((it|nhieu|bot|them) chu( diem nhan| nhan)?( hon| lai| thoi)?|chu( diem nhan)? (it|vua|nhieu)( hon| lai| thoi)?)$/))) {
    const w = m[2] || m[6];
    acts.push({do: 'density', key: /it|bot/.test(w) ? 'it' : w === 'vua' ? 'vua' : 'nhieu'});
    if (st.aiDone) acts.push({do: 'auto'});
  }
  // Pixabay
  else if ((m = t.match(/^(bat|tat|bo|khong|dung)( lay)? (canh )?(tram|pixabay|canh tram|canh mang)( pixabay)?( nua)?$/))) acts.push({do: 'stock', on: m[1] === 'bat' || m[1] === 'dung'});
  // AI dựng
  else if (/^((ai|tu dong) )?dung( lai)?( video)?( tu dau)?$/.test(t) || /^(ai dung|tu dong dung|dung tu dong)$/.test(t)) acts.push({do: 'auto'});
  // duyệt / xuất
  else if (/^duyet( ban nhap| ban xem nhanh| video| ban nay)?$/.test(t)) acts.push({do: 'approve'});
  else if (/^(xuat|render|tai|luu)( file)?( video| mp4| ve( may)?| ra)*$/.test(t) && /xuat|render|video|mp4/.test(t)) acts.push({do: 'export'});
  // thêm video
  else if (/^(them|chon|tai|up|nap)( len)? video( chinh)?( len)?$/.test(t)) acts.push({do: 'addVideo'});
  else if (/^(them|chon|tai|nap)( len)? (canh phu|b-?roll)$/.test(t)) acts.push({do: 'addBroll'});
  // tạo cảnh bằng AI (giữ nguyên mô tả có dấu)
  else if ((m = t0.match(/^(tao|lam) (canh|video|anh|hinh)( phu)?( bang ai)? (.{3,})$/))) {
    const words = raw.split(/\s+/);
    const skip = t0.split(/\s+/).length - m[5].split(/\s+/).length;
    acts.push({do: 'gen', kind: /anh|hinh/.test(m[2]) ? 'image' : 'video', prompt: words.slice(skip).join(' '), dur: 4});
  } else return null;
  const ok = acts.map(cleanAct).filter(Boolean).filter((a) => ACTIONS[a.do]);
  if (!ok.length) return null;
  return {reply: replyFor(ok, st), acts: ok};
}
function findSkill(w) {
  const q = plain(w).replace(/^(skill|ky nang) /, '');
  const byCmd = skillByCmd(q.replace(/\s/g, ''));
  if (byCmd) return byCmd;
  const hint = [
    [/mau|color|grade|toi|sang/, 'mau'],
    [/phu de|sub/, 'phude'],
    [/chu|tieu de|text/, 'chu'],
    [/am thanh|tieng|nhac|sfx/, 'amthanh'],
    [/nhip|cat|zoom/, 'nhip'],
    [/canh|b-?roll/, 'canh'],
  ].find(([re]) => re.test(q));
  if (hint && SKILL_MAP[hint[1]]) return SKILL_MAP[hint[1]];
  return SKILLS.find((k) => plain(k.name).includes(q) || q.includes(plain(k.name))) || null;
}
function replyFor(acts, st) {
  const a = acts[0];
  if (a.do === 'pace' && acts[1]?.do === 'auto') return `Đã đổi nhịp cắt sang “${CUT_PACE[a.key].label}”. Nhịp mới áp khi AI cắt lại — bấm xác nhận để dựng lại (không tốn lượt chép lời).`;
  if (a.do === 'pace') return `Đã đổi nhịp cắt sang “${CUT_PACE[a.key].label}” — AI dựng sẽ cắt theo nhịp này.`;
  if (a.do === 'density' && acts[1]?.do === 'auto') return `Đã đổi chữ điểm nhấn: ${DENSITY[a.key]}. Bấm xác nhận để AI làm lại chữ.`;
  if (a.do === 'auto' && st.aiDone) return 'Video đã dựng rồi — dựng lại sẽ thay toàn bộ cảnh phụ, chữ, hiệu ứng. Bạn xác nhận nhé.';
  if (a.do === 'auto') return 'Mình bắt đầu AI dựng: nghe, chép lời, cắt khoảng lặng, ghép cảnh, chữ, hiệu ứng.';
  if (a.do === 'export') return st.approved ? 'Mình mở hộp Xuất video — bạn chọn chất lượng rồi bấm “Bắt đầu xuất”.' : 'Mình mở bước duyệt + xuất — bạn xem lại rồi bấm đồng ý, chọn chất lượng và bấm “Bắt đầu xuất”.';
  if (a.do === 'approve') return 'Bạn xác nhận đã xem hết và ưng ý thì mình duyệt bản này.';
  if (a.do === 'gen') return 'Mình mở Kho › Tạo bằng AI với mô tả điền sẵn — bạn xem giá, thời lượng rồi bấm Tạo (tốn tiền khoá của bạn).';
  if (a.do === 'skill' && a.key) return `Đã gọi skill ${SKILL_MAP[a.key].icon} ${SKILL_MAP[a.key].name} — giờ AI chỉ làm đúng việc này. Nhắn yêu cầu nhé.`;
  return 'Xong — mình làm ngay trên máy (không tốn lượt AI).';
}

// ---------- TRẢ LỜI CÂU HỎI trên máy (khi không có AI máy chủ) ----------
export function answerLocal(p, text) {
  const t = ' ' + plain(text) + ' ';
  const st = appState();
  if (/(dai|thoi luong|bao lau|may phut|may giay).*(bao nhieu|bao lau|\?|may)|video dai/.test(t) && /dai|thoi luong|bao lau/.test(t)) {
    if (!st.hasVideo) return 'Chưa có video chính — thêm video rồi mình báo thời lượng nhé.';
    return `Video hiện dài ${fmtT(st.duration)} (${(+st.duration || 0).toFixed(1)} giây sau khi cắt).`;
  }
  if (/(may|bao nhieu) (canh phu|b-?roll)/.test(t)) return `Dự án có ${st.brollFiles || 0} file cảnh phụ, ${st.brollClips || 0} cú cảnh phụ trên timeline.`;
  if (/(may|bao nhieu) (cum )?chu/.test(t)) return `Có ${st.texts || 0} cụm chữ điểm nhấn.`;
  if (/(lam sao|cach|the nao|o dau|nhu nao).*(xuat|tai video|luu video)|xuat (video )?(o dau|the nao|nhu nao)/.test(t))
    return 'Bấm nút “Xuất video” góc trên bên phải (hoặc nhắn “xuất video”): xem lại bản nháp → bấm đồng ý duyệt → chọn 720p/1080p → “Bắt đầu xuất”. Video dựng ngay trên máy bạn.';
  if (/skill nao|dung skill gi|co (nhung )?skill|skill gi/.test(t)) {
    const sk = findSkill(t.replace(/skill nao|dung skill gi|skill gi|co nhung skill|co skill/g, ' ').trim());
    if (sk && !/co (nhung )?skill/.test(t)) return `Dùng skill ${sk.icon} ${sk.name} — gõ ${sk.cmd} hoặc nhắn “gọi skill ${sk.name.toLowerCase()}”. ${sk.desc}`;
    return 'Các skill: ' + SKILLS.map((k) => `${k.icon} ${k.name} (${k.cmd})`).join(', ') + '. Gõ /skill để xem chi tiết.';
  }
  if (/(da duyet|duyet chua)/.test(t)) return st.approved ? 'Bản này đã duyệt — bấm Xuất video được rồi.' : 'Chưa duyệt. Xem hết bản xem nhanh rồi nhắn “duyệt” hoặc bấm Duyệt & xuất.';
  if (/(the loai|kho hinh).*(gi|nao|\?)/.test(t)) return `Thể loại: ${GENRES[st.genre]?.label || 'Chung'} · khổ ${st.format || '9:16'}.`;
  return null;
}

// ---------- GỢI Ý NHANH trong khung chat trống ----------
export function chipsFor() {
  const st = appState();
  if (!st.hasVideo) return [{label: '＋ Thêm video', act: 'addVideo'}, {label: 'Mở kho', q: 'mở kho'}, {label: 'Có những skill gì?', q: 'có những skill gì?'}, {label: 'Kết nối AI', q: 'kết nối AI'}];
  if (!st.aiDone) return [{label: '✦ AI dựng giúp mình', q: 'AI dựng giúp mình'}, {label: '＋ Thêm cảnh phụ', act: 'addBroll'}, {label: 'Đổi sang khổ ngang', q: 'đổi sang khổ ngang'}, {label: 'Video dài bao nhiêu?', q: 'video dài bao nhiêu?'}];
  const out = [{label: 'Video hơi tối', q: 'video hơi tối'}, {label: 'Thêm phụ đề', q: 'bật phụ đề'}, {label: 'Phát từ đầu', q: 'phát từ đầu'}];
  out.push(st.approved ? {label: 'Xuất video', q: 'xuất video'} : {label: 'Duyệt & xuất', q: 'xuất video'});
  return out;
}
export function chipsHtml() {
  return `<div class="chat-chips">${chipsFor()
    .map((c) => `<button type="button" class="chip-b" ${c.act ? `data-chipact="${c.act}"` : `data-chipq="${esc(c.q)}"`}>${esc(c.label)}</button>`)
    .join('')}</div>`;
}
