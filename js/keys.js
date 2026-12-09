// KHOÁ API CỦA KHÁCH (9/12, Giang chốt: khách gõ /connect trong ô chat để dán khoá).
// Khoá chỉ lưu trên máy này (localStorage dv.keys), gửi kèm từng lần gọi qua header x-user-key; máy chủ chỉ chuyển tiếp, không lưu.
// fal.ai = tạo video + ảnh; OpenAI = tạo ảnh (ưu tiên, Giang chốt) + trợ lý chat; Claude / Gemini = trợ lý chat.
export const PROVIDERS = [
  {
    key: 'fal',
    name: 'fal.ai',
    use: 'Tạo video cảnh phụ (MiniMax, Veo, Kling) và ảnh',
    link: 'https://fal.ai/dashboard/keys',
    steps: ['Đăng nhập fal.ai (Google / GitHub)', 'Vào Dashboard › Keys › Create key (quyền API)', 'Nạp tiền ở Billing rồi chép khoá dán vào đây'],
    hint: 'xxxxxxxx-xxxx-…:xxxxxxxx',
  },
  {
    key: 'openai',
    name: 'OpenAI (ChatGPT)',
    use: 'Tạo ảnh (ưu tiên) + trợ lý chat',
    link: 'https://platform.openai.com/api-keys',
    steps: ['Đăng nhập platform.openai.com', 'Vào API keys › Create new secret key', 'Nạp tiền ở Billing (gói ChatGPT Plus KHÔNG dùng cho API)'],
    hint: 'sk-proj-…',
    brain: true,
  },
  {
    key: 'anthropic',
    name: 'Claude (Anthropic)',
    use: 'Trợ lý chat sửa video',
    link: 'https://console.anthropic.com/settings/keys',
    steps: ['Đăng nhập console.anthropic.com', 'Vào Settings › API keys › Create key', 'Nạp tiền ở Billing rồi chép khoá'],
    hint: 'sk-ant-…',
    brain: true,
  },
  {
    key: 'gemini',
    name: 'Google Gemini',
    use: 'Trợ lý chat sửa video',
    link: 'https://aistudio.google.com/apikey',
    steps: ['Đăng nhập aistudio.google.com bằng Gmail', 'Bấm Get API key › Create API key', 'Chép khoá dán vào đây'],
    hint: 'AIza…',
    brain: true,
  },
];
export const PROV = Object.fromEntries(PROVIDERS.map((p) => [p.key, p]));

// đoán hãng theo dạng khoá
export function detectProvider(k) {
  k = String(k || '').trim();
  if (/^sk-ant-/.test(k)) return 'anthropic';
  if (/^sk-/.test(k)) return 'openai';
  if (/^AIza[\w-]{20,}$/.test(k)) return 'gemini';
  if (/^[\w-]{8,}:[\w]{16,}$/.test(k)) return 'fal';
  return '';
}

const LS = 'dv.keys';
function load() {
  try {
    return JSON.parse(localStorage.getItem(LS) || '{}') || {};
  } catch (e) {
    return {};
  }
}
export const getKey = (prov) => load()[prov]?.key || '';
export const hasKey = (prov) => !!getKey(prov);
export function setKey(prov, key, ok) {
  const o = load();
  o[prov] = {key: String(key).trim(), ok: ok !== false, at: Date.now()};
  localStorage.setItem(LS, JSON.stringify(o));
}
export function delKey(prov) {
  const o = load();
  delete o[prov];
  if (o.brain === prov) delete o.brain;
  localStorage.setItem(LS, JSON.stringify(o));
}
export const mask = (k) => (k ? k.slice(0, 4) + '••••' + k.slice(-4) : '');
export const keyInfo = (prov) => load()[prov] || null;

// trợ lý chat: 'app' = AI của app (mặc định) | anthropic | openai | gemini (khoá của khách)
export function brain() {
  const o = load();
  const b = o.brain;
  if (b && b !== 'app' && o[b]?.key) return b;
  return '';
}
export function setBrain(b) {
  const o = load();
  o.brain = b;
  localStorage.setItem(LS, JSON.stringify(o));
}
// header gửi kèm /api/ai khi khách chọn trợ lý bằng khoá của mình
export function brainHeaders() {
  const b = brain();
  return b ? {'x-user-llm': b, 'x-user-key': getKey(b)} : {};
}

export async function checkKey(prov, key) {
  const r = await fetch('api/key-check?p=' + prov, {headers: {'x-user-key': key}, cache: 'no-store'});
  const j = await r.json().catch(() => ({}));
  if (r.status === 404 && !j.ok) return {ok: null, error: 'Máy chủ chưa có phần kiểm khoá (bản thử cục bộ)'};
  return {ok: !!j.ok, error: j.error || (r.ok ? '' : 'Lỗi ' + r.status)};
}
