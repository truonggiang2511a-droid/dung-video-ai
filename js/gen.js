// TẠO CẢNH PHỤ BẰNG MODEL AI, dùng KHOÁ CỦA KHÁCH (9/12, Giang chốt).
// Ảnh: ưu tiên OpenAI (gpt-image-2) nếu khách có khoá, không thì Nano Banana qua fal.ai.
// Video: fal.ai (MiniMax H3, Veo 3.1, Kling O3). Model cần ảnh đầu mà khách chỉ gõ mô tả → tạo ảnh trước rồi làm động.
// Kết quả tải về máy khách (IndexedDB) thành cảnh phụ như kho Pixabay: src.gen = {prov, model, prompt}, tagBy 'gen' (AI nhìn cảnh bỏ qua).
// Giá chỉ là ƯỚC TÍNH (tra 12/2026) — tiền trừ thẳng vào tài khoản của khách ở fal.ai / OpenAI.
import {getKey, hasKey} from './keys.js';
import {importFile} from './media.js';

export const GEN_MODELS = [
  // ---- ảnh ----
  {id: 'gpt-image-2', prov: 'openai', kind: 'image', name: 'ChatGPT Image 2', note: 'OpenAI · ảnh chân thực, hiểu tiếng Việt', perImg: 0.05},
  {id: 'fal-ai/nano-banana-2', prov: 'fal', kind: 'image', name: 'Nano Banana 2', note: 'Google qua fal.ai · đẹp, nhanh', perImg: 0.08},
  {id: 'fal-ai/nano-banana', prov: 'fal', kind: 'image', name: 'Nano Banana', note: 'Google qua fal.ai · rẻ', perImg: 0.04},
  // ---- video ----
  {id: 'minimax/h3', prov: 'fal', kind: 'video', name: 'MiniMax H3', note: 'Cân bằng giá / đẹp · 5–15 giây', t2v: 'minimax/h3/text-to-video', i2v: 'minimax/h3/image-to-video', durs: [5, 6, 7, 8, 9, 10, 12, 15], perSec: 0.08},
  {id: 'minimax/h3-max-turbo', prov: 'fal', kind: 'video', name: 'MiniMax H3 Turbo', note: 'Rẻ nhất · làm động từ ảnh', i2v: 'minimax/h3-max-turbo/image-to-video', durs: [5, 6, 7, 8, 10], perSec: 0.015},
  {id: 'kling-o3', prov: 'fal', kind: 'video', name: 'Kling O3', note: 'Chuyển động đẹp · làm động từ ảnh · 3–15 giây', i2v: 'fal-ai/kling-video/o3/standard/image-to-video', durs: [3, 4, 5, 6, 7, 8, 10, 12, 15], perSec: 0.1},
  {id: 'veo3.1', prov: 'fal', kind: 'video', name: 'Veo 3.1', note: 'Google · đẹp nhất, đắt · 4/6/8 giây', t2v: 'fal-ai/veo3.1', durs: [4, 6, 8], perSec: 0.4},
];
export const GEN_MAP = Object.fromEntries(GEN_MODELS.map((m) => [m.id, m]));
export const GEN_DURS = [2, 3, 4, 5, 6, 8, 10];

export const modelsFor = (kind) => GEN_MODELS.filter((m) => m.kind === kind);
export const canUse = (m) => hasKey(m.prov);
// ảnh: ưu tiên khoá OpenAI (Giang chốt); video: MiniMax H3
export function defaultModel(kind) {
  const ok = modelsFor(kind).filter(canUse);
  return (ok[0] || modelsFor(kind)[0]).id;
}
export const imageModelForChain = () => (hasKey('openai') ? 'gpt-image-2' : 'fal-ai/nano-banana');
// thời lượng gốc model sẽ tạo (≥ thời lượng cảnh khách chọn; cảnh trên timeline vẫn đúng thời lượng khách chọn)
export const genDur = (m, D) => (m.durs ? m.durs.find((x) => x >= D) || m.durs[m.durs.length - 1] : 0);
export function estimate(m, D, start) {
  if (m.kind === 'image') return m.perImg;
  const chain = m.i2v && !m.t2v && start === 'text' ? GEN_MAP[imageModelForChain()].perImg : 0;
  return +(genDur(m, D) * m.perSec + chain).toFixed(2);
}
export const usd = (x) => '~' + (x < 0.1 ? x.toFixed(3) : x.toFixed(2)).replace('.', ',') + ' USD';

const AR = {'9:16': '9:16', '16:9': '16:9', '1:1': '1:1', '4:5': '4:5'};
const OPENAI_SIZE = {'9:16': '1024x1536', '16:9': '1536x1024', '1:1': '1024x1024', '4:5': '1024x1280'};
function inputFor(m, {prompt, D, format, image}) {
  if (m.prov === 'openai') return {prompt, size: OPENAI_SIZE[format] || '1024x1536', quality: 'medium'};
  if (m.kind === 'image') return {prompt, aspect_ratio: AR[format] || '9:16', num_images: 1, output_format: 'jpeg'};
  const n = genDur(m, D);
  if (m.id === 'veo3.1') return {prompt, aspect_ratio: format === '16:9' ? '16:9' : '9:16', duration: n + 's', resolution: '720p', generate_audio: false};
  if (m.id === 'kling-o3') return {prompt, image_url: image, duration: String(n), generate_audio: false};
  const o = {prompt, duration: n, resolution: '768P', prompt_expansion_mode: 'fast'};
  if (image) o.image_url = image;
  else o.aspect_ratio = format === '4:5' ? '3:4' : AR[format] || '9:16';
  return o;
}

async function call(path, prov, body) {
  const r = await fetch('api/gen/' + path, {method: 'POST', headers: {'content-type': 'application/json', 'x-user-key': getKey(prov)}, body: JSON.stringify(body)});
  const j = await r.json().catch(() => ({}));
  if (r.status === 404 && !j.state) throw new Error('Máy chủ chưa có phần Tạo bằng AI (bản thử cục bộ không có máy chủ)');
  if (j.state === 'error' || (!r.ok && !j.state)) throw new Error(j.error || 'Lỗi ' + r.status);
  return j;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const STATE_VI = {IN_QUEUE: 'Đang xếp hàng', IN_PROGRESS: 'Đang tạo'};
// chạy 1 lượt tạo trên model (ảnh OpenAI trả ngay; fal xếp hàng → hỏi lại mỗi 3 s, tối đa 12 phút)
async function runModel(m, input, onMsg, job) {
  const path = m.kind === 'image' ? m.id : input.image_url ? m.i2v : m.t2v || m.i2v;
  const sub = await call('submit', m.prov, {prov: m.prov, model: path, input});
  if (sub.state === 'done' && sub.b64) {
    const bin = atob(sub.b64);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return new Blob([u8], {type: sub.mime || 'image/jpeg'});
  }
  if (job) Object.assign(job, {status_url: sub.status_url, response_url: sub.response_url});
  const t0 = Date.now();
  while (Date.now() - t0 < 12 * 60e3) {
    await sleep(3000);
    if (job?.cancel) throw new Error('Đã huỷ');
    const st = await call('poll', m.prov, {status_url: sub.status_url, response_url: sub.response_url});
    if (st.state === 'done') {
      const u = st.urls[0];
      let r = await fetch(u).catch(() => null); // máy chủ fal cho tải thẳng thì nhanh hơn
      if (!r?.ok) r = await fetch('api/gen-file?u=' + encodeURIComponent(u));
      if (!r.ok) throw new Error('Không tải được file kết quả');
      return await r.blob();
    }
    onMsg?.(`${STATE_VI[st.state] || 'Đang tạo'}${st.pos ? ` · còn ${st.pos} lượt trước` : ''} · ${Math.round((Date.now() - t0) / 1000)} s`);
  }
  throw new Error('Quá 12 phút chưa xong — thử lại sau');
}

// job: {kind, model, prompt, D, start:'text'|'frame', frame (dataURL), format}
export async function generate(p, job, onMsg) {
  const m = GEN_MAP[job.model];
  if (!m) throw new Error('Không có model này');
  if (!hasKey(m.prov)) throw new Error(`Chưa có khoá ${m.prov === 'fal' ? 'fal.ai' : 'OpenAI'} — gõ /connect trong ô chat để dán khoá`);
  let image = job.start === 'frame' ? job.frame : null;
  if (m.kind === 'video' && !m.t2v && !image) {
    // model chỉ làm động từ ảnh → tạo ảnh đầu bằng model ảnh rồi làm động
    const im = GEN_MAP[imageModelForChain()];
    if (!hasKey(im.prov)) throw new Error('Model này cần ảnh đầu — chọn “Khung đang xem” hoặc thêm khoá để tạo ảnh trước');
    onMsg?.('Bước 1/2: tạo ảnh đầu…');
    const blob = await runModel(im, inputFor(im, {prompt: job.prompt, format: job.format}), onMsg, job);
    image = await blobToDataUrl(blob, 1280);
    onMsg?.('Bước 2/2: làm động ảnh…');
  }
  const blob = await runModel(m, inputFor(m, {prompt: job.prompt, D: job.D, format: job.format, image}), onMsg, job);
  const isImg = m.kind === 'image';
  const short = job.prompt.replace(/\s+/g, ' ').trim().slice(0, 40);
  const file = new File([blob], `AI ${m.name} · ${short}.${isImg ? 'jpg' : 'mp4'}`, {type: isImg ? blob.type || 'image/jpeg' : 'video/mp4', lastModified: Date.now()});
  return importFile(p, file, 'broll', onMsg, {gen: {prov: m.prov, model: m.id, prompt: job.prompt.slice(0, 500), at: Date.now()}, tag: short.toLowerCase(), keywords: [], tagBy: 'gen'});
}

// ảnh → data URL JPEG cạnh dài ≤ max (gửi làm ảnh đầu cho model video)
export async function blobToDataUrl(blob, max = 1280) {
  const bm = await createImageBitmap(blob);
  const s = Math.min(1, max / Math.max(bm.width, bm.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bm.width * s);
  c.height = Math.round(bm.height * s);
  c.getContext('2d').drawImage(bm, 0, 0, c.width, c.height);
  bm.close?.();
  return c.toDataURL('image/jpeg', 0.88);
}
export function canvasToDataUrl(img, w, h, max = 1280) {
  const s = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * s);
  c.height = Math.round(h * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.88);
}
