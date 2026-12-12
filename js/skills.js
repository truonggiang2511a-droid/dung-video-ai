// HỆ THỐNG SKILL (9/12, Giang duyệt kế hoạch giai đoạn 1).
// Skill = 1 việc chuyên môn, KHOÁ PHẠM VI: khách gọi skill “Chỉnh màu” thì AI chỉ được đụng tới màu — thao tác ngoài phạm vi bị app bỏ,
// kể cả khi AI trả nhầm (scopeOps). Gọi bằng: gõ /skill (danh sách) hoặc /mau, /phude… ; nút Skill ▾ trên ô chat; Kho › Skill.
// Khác “công thức ngành” (recipes.js — dựng cả video theo ngành): công thức không giới hạn phạm vi.
//
// Mỗi skill: key, cmd (lệnh gạch chéo), name, icon (emoji), desc, can (khách đọc: làm được gì), quick [[nhãn, câu gửi AI]],
//   scope = {ops: [...], lists: [...]} — op 'add'/'update'/'remove' chỉ được với list trong `lists`,
//   hint (chữ mờ trong ô chat khi skill bật).
// Phần chạy riêng của skill (bộ hiểu lệnh trên máy khi không có AI, việc mặc định khi gọi không kèm lời, dữ liệu gửi kèm cho AI)
// do module của skill đăng ký qua registerSkillImpl(key, {local, run, context, sanitize}) — để mỗi skill nằm ở file riêng.
import {find} from './model.js';

export const SKILLS = [
  {
    key: 'mau',
    cmd: '/mau',
    name: 'Chỉnh màu chuyên nghiệp',
    icon: '🎨',
    desc: 'Cân màu, cân sáng từng cảnh cho đều, phủ “look” điện ảnh. Chỉ đổi màu video — không đụng chữ, cảnh, âm thanh.',
    can: ['Tự cân màu + cân sáng từng cảnh (bấm 1 lần, miễn phí)', 'Cân màu giữa video chính và cảnh phụ cho đều nhau', '12 look chuyên nghiệp theo ngành', 'Chỉnh tay: phơi sáng, tương phản, vùng sáng/tối, nhiệt độ màu, bão hoà, độ rực giữ màu da'],
    quick: [['Tự cân màu', 'tự cân màu cho cả video'], ['Sáng trong hơn', 'sáng và trong hơn, cửa sổ không cháy'], ['Ấm hơn chút', 'ấm hơn một chút'], ['Như phim', 'màu điện ảnh như phim'], ['Về màu gốc', 'bỏ chỉnh màu, về màu gốc']],
    scope: {ops: ['grade', 'fix', 'look'], lists: []},
    hint: 'Skill Chỉnh màu: “sáng hơn”, “ấm như nắng chiều”, “như phim”…',
  },
  {
    key: 'phude',
    cmd: '/phude',
    name: 'Phụ đề',
    icon: '💬',
    desc: 'Bật/tắt, kiểu, màu nhấn, cỡ, vị trí phụ đề; sửa chữ chép sai. Không đụng chữ nhấn, màu, cảnh.',
    can: ['4 kiểu phụ đề (Nổi bật, Hộp màu, Bật từng chữ, Tối giản)', 'Đổi màu nhấn, cỡ chữ, vị trí, font', 'Sửa chữ chép sai (tên riêng, địa danh)'],
    quick: [['Bật phụ đề', 'bật phụ đề'], ['Kiểu hộp màu', 'phụ đề kiểu hộp màu'], ['To hơn', 'phụ đề to hơn'], ['Dời lên', 'dời phụ đề lên cao hơn']],
    scope: {ops: ['subs', 'transcript'], lists: []},
    hint: 'Skill Phụ đề: “to hơn”, “màu vàng”, “sửa Nhà Sinh thành Nhà Xinh”…',
  },
  {
    key: 'chu',
    cmd: '/chu',
    name: 'Chữ & tiêu đề',
    icon: '🔤',
    desc: 'Thêm, sửa, xoá cụm chữ nhấn và tiêu đề: font, kiểu, màu, cỡ, chuyển động. Không đụng màu video, cảnh, âm thanh.',
    can: ['Thêm cụm chữ đúng lúc nói (không bịa số)', 'Đổi font / kiểu / màu / cỡ / chuyển động hàng loạt', 'Xoá chữ thừa, dời chữ'],
    quick: [['Thêm tiêu đề mở đầu', 'thêm tiêu đề mở đầu thu hút'], ['Chữ to hơn', 'tất cả chữ nhấn to hơn'], ['Đổi font', 'đổi font chữ nhấn cho sang hơn']],
    scope: {ops: ['add', 'update', 'remove'], lists: ['texts']},
    hint: 'Skill Chữ: “thêm chữ GIÁ TỐT ở giây 5”, “đổi tất cả chữ sang màu vàng”…',
  },
  {
    key: 'amthanh',
    cmd: '/amthanh',
    name: 'Âm thanh',
    icon: '🔊',
    desc: 'Hiệu ứng âm thanh và nhạc nền: thêm, bớt, to nhỏ. Không đụng hình.',
    can: ['Thêm tiếng vút / bụp / ka-ching đúng lúc', 'Bớt âm thừa, chỉnh to nhỏ', 'Nhạc nền to / nhỏ / bỏ'],
    quick: [['Nhỏ lại', 'âm thanh hiệu ứng nhỏ lại'], ['Thêm tiếng chuyển cảnh', 'thêm tiếng vút ở các chỗ chuyển cảnh'], ['Bỏ hết', 'bỏ hết hiệu ứng âm thanh']],
    scope: {ops: ['add', 'update', 'remove', 'music'], lists: ['sfx']},
    hint: 'Skill Âm thanh: “thêm tiếng ka-ching lúc nói giá”, “nhỏ lại”…',
  },
  {
    key: 'nhip',
    cmd: '/nhip',
    name: 'Nhịp cắt & zoom',
    icon: '✂️',
    desc: 'Cắt đoạn thừa, khôi phục đoạn cắt nhầm, zoom nhấn, chuyển cảnh ngay chỗ cắt video chính. Không đụng chữ, màu, âm thanh.',
    can: ['Cắt / khôi phục đoạn lời', 'Thêm / bớt zoom nhấn, zoom giật che chỗ cắt', 'Chuyển cảnh tại chỗ cắt video chính'],
    quick: [['Thêm zoom nhấn', 'thêm zoom nhấn vào các ý chính'], ['Bớt zoom', 'bớt zoom, chỉ giữ chỗ quan trọng'], ['Nhịp nhanh hơn', 'nhịp nhanh hơn, thêm zoom giật ở chỗ cắt']],
    scope: {ops: ['cut', 'uncut', 'split', 'segfx', 'add', 'update', 'remove', 'cam'], lists: ['zooms']},
    hint: 'Skill Nhịp cắt: “cắt đoạn 12–15 giây”, “thêm zoom lúc nói giá”…',
  },
  {
    key: 'canh',
    cmd: '/canh',
    name: 'Cảnh phụ',
    icon: '🎞️',
    desc: 'Đặt, đổi, kéo dài, chuyển cảnh cho cảnh phụ; đề xuất tạo cảnh bằng AI. Không đụng chữ, màu, âm thanh.',
    can: ['Đặt cảnh phụ đúng câu nói', 'Đổi chuyển cảnh, dài / ngắn', 'Đề xuất tạo cảnh bằng model AI (khách bấm xác nhận)'],
    quick: [['Chuyển cảnh êm', 'tất cả cảnh phụ chuyển cảnh mờ êm'], ['Dài hơn', 'cảnh phụ dài thêm 1 giây'], ['Tạo cảnh minh hoạ', 'đề xuất tạo 1 cảnh minh hoạ cho đoạn đầu']],
    scope: {ops: ['add', 'update', 'remove', 'gen'], lists: ['broll']},
    hint: 'Skill Cảnh phụ: “cảnh bếp đặt lúc nói nấu nướng”, “chuyển cảnh trượt”…',
  },
];
export const SKILL_MAP = Object.fromEntries(SKILLS.map((s) => [s.key, s]));
// lệnh gạch chéo → skill (cả dạng có dấu / tiếng Anh hay gõ)
const ALIAS = {mau: 'mau', 'màu': 'mau', color: 'mau', grade: 'mau', phude: 'phude', 'phụđề': 'phude', sub: 'phude', subs: 'phude', chu: 'chu', 'chữ': 'chu', text: 'chu', amthanh: 'amthanh', 'âmthanh': 'amthanh', sfx: 'amthanh', sound: 'amthanh', nhip: 'nhip', 'nhịp': 'nhip', cat: 'nhip', cut: 'nhip', canh: 'canh', 'cảnh': 'canh', broll: 'canh'};
export function skillByCmd(c) {
  c = String(c || '').toLowerCase().replace(/^\//, '').replace(/[\s-]/g, '');
  return SKILL_MAP[ALIAS[c] || c] || SKILLS.find((s) => s.cmd === '/' + c || s.alias?.includes(c)) || null;
}

// phần chạy riêng của từng skill (đăng ký từ file của skill)
const IMPL = {};
export function registerSkillImpl(key, impl) {
  IMPL[key] = Object.assign(IMPL[key] || {}, impl);
}
export const skillImpl = (key) => IMPL[key] || {};
// thêm skill mới từ module khác (vd giai đoạn 2: Tạo tài nguyên)
export function registerSkill(def, impl) {
  if (!SKILL_MAP[def.key]) {
    SKILLS.push(def);
    SKILL_MAP[def.key] = def;
  }
  if (impl) registerSkillImpl(def.key, impl);
}

// LỌC PHẠM VI: chỉ giữ thao tác skill được phép (AI trả nhầm cũng bị bỏ)
export function scopeOps(key, p, ops) {
  const sk = SKILL_MAP[key];
  if (!sk) return ops;
  const {ops: okOps, lists} = sk.scope;
  return (ops || []).filter((o) => {
    if (!o || !okOps.includes(o.op)) return false;
    if (o.op === 'add') return lists.includes(o.list);
    if (o.op === 'update' || o.op === 'remove') {
      const f = find(p, o.id);
      return !!f && lists.includes(f.list);
    }
    return true;
  });
}
