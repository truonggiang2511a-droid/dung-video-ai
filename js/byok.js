// AI CỦA TÔI (BYOK): khách tự gắn khóa API của mình (Claude / OpenAI-compatible).
// Khóa chỉ ở trên máy khách: mặc định nhớ trong phiên mở app (sessionStorage), tick "nhớ trên máy này" mới ghi localStorage.
// Mỗi lần gọi AI, khóa đi kèm qua máy chủ của app rồi bỏ — máy chủ không lưu, không ghi nhật ký (worker.js parseByok).
export const BYOK_PROVIDERS = [
  {
    id: 'anthropic',
    label: 'Claude (Anthropic)',
    base: 'https://api.anthropic.com/v1',
    models: ['claude-haiku-4-5', 'claude-sonnet-4-5', 'claude-opus-4-5'],
    vision: ['claude-haiku-4-5', 'claude-sonnet-4-5'],
    keyHint: 'Khóa bắt đầu bằng sk-ant-…',
  },
  {
    id: 'openai',
    label: 'OpenAI và tương thích OpenAI (DeepSeek, OpenRouter…)',
    base: 'https://api.openai.com/v1',
    models: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4o'],
    vision: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini'],
    keyHint: 'Khóa của hãng (OpenAI, DeepSeek, OpenRouter…)',
  },
];
const SES = 'dv.byok';
const KEEP = 'dv.byok.keep';
const read = (store, k) => {
  try {
    const v = JSON.parse(store.getItem(k));
    return v && typeof v === 'object' && v.key ? v : null;
  } catch {
    return null;
  }
};
export function byokCfg() {
  const c = read(sessionStorage, SES) || read(localStorage, KEEP);
  if (!c || !String(c.key || '').trim()) return null;
  const prov = BYOK_PROVIDERS.find((x) => x.id === c.provider) || BYOK_PROVIDERS[1];
  return {
    provider: prov.id,
    key: String(c.key).trim().slice(0, 400),
    baseURL: String(c.baseURL || prov.base).trim().slice(0, 300),
    model: String(c.model || '').trim().slice(0, 120),
    visionModel: String(c.visionModel || '').trim().slice(0, 120),
  };
}
export function byokReady() {
  return !!byokCfg();
}
export function byokLabel() {
  const c = byokCfg();
  if (!c) return '';
  const prov = BYOK_PROVIDERS.find((x) => x.id === c.provider);
  return `AI của bạn (${prov?.label.split(' (')[0] || 'riêng'}${c.model ? ' · ' + c.model : ''})`;
}
export function saveByok(cfg, remember) {
  const clean = {
    provider: cfg.provider === 'anthropic' ? 'anthropic' : 'openai',
    key: String(cfg.key || '').trim(),
    baseURL: String(cfg.baseURL || '').trim(),
    model: String(cfg.model || '').trim(),
    visionModel: String(cfg.visionModel || '').trim(),
  };
  try {
    sessionStorage.setItem(SES, JSON.stringify(clean));
    if (remember) localStorage.setItem(KEEP, JSON.stringify(clean));
    else localStorage.removeItem(KEEP);
  } catch {}
  return clean;
}
export function clearByok() {
  try {
    sessionStorage.removeItem(SES);
    localStorage.removeItem(KEEP);
  } catch {}
}
// Kiểm tra kết nối bằng 1 câu hỏi rẻ nhất; máy chủ trả lỗi tiếng Việt nếu khóa sai/hết tiền.
export async function testByok(cfg) {
  const r = await fetch('api/ai', {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({mode: 'ping', byok: cfg}),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Máy chủ AI lỗi ' + r.status);
  return j;
}
