// Máy chủ Cloudflare Worker: phục vụ giao diện (thư mục site/) + 2 route AI.
//  POST /api/transcribe  (audio/wav 16 kHz mono) → Workers AI Whisper → {words:[{w,s,e}]}
//  POST /api/ai          ({mode:'highlight'|'edit'|'plan', ...}) → Claude / AI Cloudflare → {items} | {note|reply, ops:[...]}
//  POST /api/vision     ({genre, items:[{id, img:'data:image/jpeg;base64,…'}]}) → Workers AI Llama 4 Scout xem cảnh phụ → {tags:{id:{nhan, tu_khoa}}}
//  GET  /api/health      → {ai, stt, vision, stock}
//  GET  /api/stock?q=&type=video|image&orient=   → tìm cảnh / ảnh Pixabay (Secret PIXABAY_KEY; nếu có key video riêng: PIXABAY_VIDEO_KEY; tắt khẩn cấp STOCK_OFF = "on"),
//       kết quả lưu đệm 24 giờ (luật Pixabay), giới hạn chung STT_LIMIT khoá s:<ip>
//  GET  /api/stock-file?u=<url pixabay>          → tải hộ file (chỉ máy chủ *.pixabay.com) để app lưu vào máy khách (ảnh KHÔNG được nhúng link thẳng)
// AI nhìn cảnh phụ (/api/vision, ~0,0003 USD/cảnh, dùng chung 10.000 neuron/ngày miễn phí với Whisper) BẬT sẵn từ 1/11; tắt khẩn cấp: VISION_OFF = "on".
// Chép lời (/api/transcribe, Whisper ~0,0005 USD/phút, 10.000 neuron/ngày miễn phí ≈ 214 phút) BẬT sẵn từ 1/11;
// tắt khẩn cấp: đặt biến STT_OFF = "on" trong Cloudflare (wrangler.toml có keep_vars nên deploy không xoá).
// Giới hạn: STT_LIMIT (ratelimits, theo IP) + mỗi lần gửi ≤ ~75 giây âm thanh (máy khách tự chia đoạn ~30 giây).
// AI hiểu lời (/api/ai, mode highlight | edit | plan): Claude Haiku 5.5 khi AI_OPEN = "on" + Secret ANTHROPIC_API_KEY (Giang chọn
// hướng A 1/11 21:39), gọi qua trạm Mỹ AiGate có giới hạn lượt/IP/ngày + tiền/ngày; chưa bật / lỗi / hết hạn mức → AI miễn phí
// của Cloudflare Workers AI (Llama 4 Scout). Tắt khẩn cấp phần Workers AI: AI_OFF = "on". GET /api/ai-usage = tiền Claude hôm nay.
// DỰNG CHUYÊN NGHIỆP (HyperFrames, 5/11): máy dựng (laptop Giang / VPS, repo dung-video-ai-xuong) tự báo địa chỉ; app cấp mã cho khách có mã mời.
//  POST /api/pro/register  (máy dựng; x-pro-ts + x-pro-sign = HMAC-SHA256(PRO_SECRET, ts + "\n" + url), lệch ≤ 5 phút) {url, queue, ver}
//  GET  /api/pro/info      → {on, url, at, queue}   (on = máy dựng báo trong 15 phút gần nhất)
//  POST /api/pro/token     {code} → {token, name, exp, adm}   mã mời: biến PRO_CODES = "ten:ma,ten2:ma2"; mã admin: Secret PRO_ADMIN
// Secret PRO_SECRET phải giống XUONG_SECRET trong cau-hinh.txt của máy dựng. Tắt khẩn cấp: PRO_OFF = "on".

const json = (o, s = 200) => new Response(JSON.stringify(o), {status: s, headers: {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store'}});

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const open = env.AI_OPEN === 'on';
    const stt = env.STT_OFF !== 'on' && !!env.AI;
    const gemini = env.GEMINI_OFF !== 'on' && !!env.GEMINI_API_KEY; // khóa Gemini miễn phí của chủ app: cửa chính nhìn cảnh/video, hết hạn mức/lỗi → AI Cloudflare
    const vision = env.VISION_OFF !== 'on' && (!!env.AI || gemini);
    const claude = open && !!env.ANTHROPIC_API_KEY;
    const cf = env.AI_OFF !== 'on' && !!env.AI; // AI miễn phí của Cloudflare: dùng khi chưa bật Claude, hoặc Claude lỗi / hết hạn mức
    const stock = env.STOCK_OFF !== 'on' && !!(env.PIXABAY_KEY || env.PIXABAY_VIDEO_KEY);
    try {
      if (url.pathname === '/api/health') return json({ai: claude || cf, provider: claude ? 'claude' : cf ? 'cf' : null, stt, vision, gemini, stock, byok: env.BYOK_OFF !== 'on', gen: env.GEN_OFF !== 'on'});
      if (url.pathname === '/api/stock') {
        if (!stock) return json({error: 'Kho Pixabay chưa bật (thiếu PIXABAY_KEY)'}, 503);
        if (env.STT_LIMIT) {
          const {success} = await env.STT_LIMIT.limit({key: 's:' + (req.headers.get('cf-connecting-ip') || 'x')});
          if (!success) return json({error: 'Tìm quá nhanh — thử lại sau 1 phút'}, 429);
        }
        return stockSearch(url, env);
      }
      if (url.pathname === '/api/stock-file') {
        if (!stock) return json({error: 'Kho Pixabay chưa bật'}, 503);
        return stockFile(url);
      }
      if (url.pathname === '/api/vision' && req.method === 'POST') {
        const body = await req.json().catch(() => ({}));
        const bk = parseByok(body.byok, env);
        if (bk?.error) return json({error: bk.error}, 400);
        if (!vision && !bk) return json({error: 'AI nhìn cảnh đang tắt'}, 503);
        if (env.STT_LIMIT && !bk && !(await fromXuong(req, env, url.pathname))) {
          const {success} = await env.STT_LIMIT.limit({key: 'v:' + (req.headers.get('cf-connecting-ip') || 'x')});
          if (!success) return json({error: 'Gửi quá nhanh — thử lại sau 1 phút'}, 429);
        }
        if (env.STT_LIMIT && bk) {
          const {success} = await env.STT_LIMIT.limit({key: 'byok-v:' + (req.headers.get('cf-connecting-ip') || 'x')});
          if (!success) return json({error: 'Gửi quá nhanh — thử lại sau 1 phút'}, 429);
        }
        return json(await see(body, env, bk));
      }
      if (url.pathname === '/api/transcribe' && req.method === 'POST') {
        if (!stt) return json({error: 'Chép lời đang tắt'}, 503);
        if (env.STT_LIMIT && !(await fromXuong(req, env, url.pathname))) {
          const {success} = await env.STT_LIMIT.limit({key: req.headers.get('cf-connecting-ip') || 'x'});
          if (!success) return json({error: 'Gửi quá nhanh — thử lại sau 1 phút'}, 429);
        }
        return json(await transcribe(req, env, url));
      }
      if (url.pathname === '/api/ai' && req.method === 'POST') {
        const body = await req.json().catch(() => ({}));
        const bk = parseByok(body.byok, env);
        if (bk?.error) return json({error: bk.error}, 400);
        if (!claude && !cf && !bk) return json({error: 'AI chưa bật'}, 503);
        if (env.STT_LIMIT) {
          const {success} = await env.STT_LIMIT.limit({key: (bk ? 'byok:' : 'a:') + (req.headers.get('cf-connecting-ip') || 'x')});
          if (!success) return json({error: 'Gửi quá nhanh — thử lại sau 1 phút'}, 429);
        }
        return json(await ai(body, env, url, req.headers.get('cf-connecting-ip') || 'x', claude, cf, bk));
      }
      if (url.pathname.startsWith('/api/gen/') || url.pathname === '/api/gen-file' || url.pathname === '/api/key-check') return gen(req, url, env);
      if (url.pathname.startsWith('/api/pro/')) return pro(req, url, env);
      // Xem chi tiêu Claude hôm nay (chỉ số tổng, không có dữ liệu khách)
      if (url.pathname === '/api/ai-usage' && env.AI_GATE) return env.AI_GATE.get(env.AI_GATE.idFromName(GATE_NAME), {locationHint: 'enam'}).fetch('https://gate.internal/usage');
      if (url.pathname.startsWith('/api/')) return json({error: 'Không có route này'}, 404);
    } catch (e) {
      return json({error: String(e.message || e).slice(0, 300)}, 500);
    }
    return env.ASSETS.fetch(req);
  },
};

// ---------- Phiên âm ----------
// Câu Whisper hay "bịa" ở đoạn im lặng / nhạc (tiếng Việt)
const HALLU = /(subscribe|đăng ký kênh|ghiền mì gõ|like và share|bấm chuông|cảm ơn các bạn đã (theo dõi|xem)|hẹn gặp lại các bạn trong (những|các) video|vietsub|phụ đề (bởi|được))/i;
async function transcribe(req, env, url) {
  const buf = await req.arrayBuffer();
  if (buf.byteLength > 2.6 * 1024 * 1024) throw new Error('Đoạn âm thanh quá dài (tối đa ~75 giây mỗi lần)');
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const input = {audio: btoa(bin), task: 'transcribe', language: 'vi', vad_filter: true};
  const prompt = (url.searchParams.get('prompt') || '').slice(0, 200).trim();
  if (prompt) input.initial_prompt = prompt;
  let r;
  try {
    r = await env.AI.run('@cf/openai/whisper-large-v3-turbo', input);
  } catch (e) {
    // phòng khi tham số tuỳ chọn bị từ chối: thử lại tối giản
    r = await env.AI.run('@cf/openai/whisper-large-v3-turbo', {audio: input.audio, language: 'vi'});
  }
  const words = [];
  let dropped = 0;
  for (const seg of r.segments || []) {
    const text = String(seg.text || '').trim();
    const nsp = +seg.no_speech_prob || 0;
    if (nsp > 0.75 || (HALLU.test(text) && (nsp > 0.15 || (+seg.avg_logprob || 0) < -0.5))) {
      dropped++;
      continue;
    }
    if (seg.words?.length) for (const w of seg.words) words.push({w: String(w.word).trim(), s: +w.start, e: +w.end});
    else if (text) {
      const ts = text.split(/\s+/);
      const d = (seg.end - seg.start) / Math.max(1, ts.length);
      ts.forEach((t, i) => words.push({w: t, s: seg.start + i * d, e: seg.start + (i + 1) * d}));
    }
  }
  if (!words.length && !(r.segments || []).length && r.words) for (const w of r.words) words.push({w: String(w.word).trim(), s: +w.start, e: +w.end});
  return {words: words.filter((w) => w.w && isFinite(w.s) && isFinite(w.e)), text: r.text || '', dropped, info: r.transcription_info || null};
}

// ---------- AI nhìn cảnh phụ ----------
// Mỗi cảnh: 1 ảnh ghép 3 khung (đầu · giữa · cuối) ≤ ~150 KB. Trả nhãn tiếng Việt + từ khoá người nói hay dùng khi nhắc tới cảnh đó.
const VISION_MODEL = '@cf/meta/llama-4-scout-17b-16e-instruct';
const VISION_SCHEMA = {
  type: 'object',
  properties: {nhan: {type: 'string'}, tu_khoa: {type: 'array', items: {type: 'string'}}},
  required: ['nhan', 'tu_khoa'],
};
// ---------- Tự gắn khóa AI của khách (BYOK): key chỉ qua Worker 1 lần rồi bỏ, không lưu, không ghi nhật ký ----------
// Tắt khẩn cấp: BYOK_OFF = "on". Lỗi khóa → báo khách, TUYỆT ĐỐI không rơi xuống Claude của chủ app (đốt ngân sách).
function parseByok(raw, env) {
  if (!raw || typeof raw !== 'object') return null;
  if (env.BYOK_OFF === 'on') return {error: 'Tính năng tự gắn khóa AI đang tắt tạm thời'};
  const key = String(raw.key || '').trim().slice(0, 400);
  if (key.length < 8) return {error: 'Khóa AI chưa đúng — hãy dán lại khóa thật của bạn'};
  const provider = raw.provider === 'anthropic' ? 'anthropic' : 'openai';
  const baseURL = provider === 'anthropic' ? 'https://api.anthropic.com/v1' : safeBase(raw.baseURL);
  if (!baseURL) return {error: 'Địa chỉ máy chủ AI không hợp lệ (cần https://, không dùng địa chỉ nội bộ)'};
  return {provider, key, baseURL, model: String(raw.model || '').trim().slice(0, 120), visionModel: String(raw.visionModel || '').trim().slice(0, 120)};
}
function safeBase(s) {
  let u;
  try {
    u = new URL(String(s || '').trim() || 'https://api.openai.com/v1');
  } catch {
    return null;
  }
  if (u.protocol !== 'https:') return null;
  const h = u.hostname.toLowerCase();
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || h === 'metadata.google.internal') return null;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) {
    const [a, b] = h.split('.').map(Number);
    if (a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)) return null;
  }
  if (h.startsWith('[')) return null; // không dùng IP dạng [::1] cho endpoint tùy ý
  return u.origin + u.pathname.replace(/\/+$/, '');
}
const byokErr = (st, msg) => {
  const m = String(msg || '').replace(/\s+/g, ' ').slice(0, 140);
  if (st === 401 || st === 403) return 'Khóa AI bị từ chối — kiểm tra lại khóa của bạn';
  if (st === 402 || /insufficient|quota|billing|balance/i.test(m)) return 'Tài khoản AI của bạn đã hết tiền hoặc hết hạn mức';
  if (st === 429) return 'Hãng AI đang quá tải hoặc gửi quá nhanh — thử lại sau ít phút';
  if (st === 404) return 'Sai tên model hoặc địa chỉ máy chủ AI — kiểm tra lại';
  return 'Hãng AI lỗi (' + st + ')' + (m ? ': ' + m : '');
};
const fetchT = (url, init) => fetch(url, {...init, signal: AbortSignal.timeout(45000)});
function parseJsonObj(text) {
  const m = String(text || '').match(/\{[\s\S]*\}/);
  if (!m) throw new Error('AI trả lời không đúng dạng JSON');
  return JSON.parse(m[0]);
}
async function byokText(bk, system, user, max) {
  if (bk.provider === 'anthropic') {
    const r = await fetchT('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {'x-api-key': bk.key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json'},
      body: JSON.stringify({model: bk.model || 'claude-haiku-4-5', max_tokens: Math.max(64, max), system, messages: [{role: 'user', content: user}]}),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(byokErr(r.status, j.error?.message));
    const text = (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
    return parseJsonObj(text);
  }
  const model = bk.model || 'gpt-4o-mini';
  const call = (fmt) =>
    fetchT(bk.baseURL + '/chat/completions', {
      method: 'POST',
      headers: {authorization: 'Bearer ' + bk.key, 'content-type': 'application/json'},
      body: JSON.stringify({model, max_tokens: Math.max(64, max), ...(fmt ? {response_format: {type: 'json_object'}} : {}), messages: [{role: 'system', content: system}, {role: 'user', content: user}]}),
    });
  let r = await call(true);
  let j = await r.json().catch(() => ({}));
  if (!r.ok && /response_format|json_object|format/i.test(String(j.error?.message || ''))) {
    r = await call(false);
    j = await r.json().catch(() => ({}));
  }
  if (!r.ok) throw new Error(byokErr(r.status, j.error?.message));
  return parseJsonObj(j.choices?.[0]?.message?.content || '');
}
async function byokVision(bk, img, prompt) {
  const model = bk.visionModel || bk.model || (bk.provider === 'anthropic' ? 'claude-haiku-4-5' : 'gpt-4o-mini');
  if (bk.provider === 'anthropic') {
    const m = img.match(/^data:image\/(jpeg|png|webp);base64,(.*)$/s);
    if (!m) throw new Error('Ảnh gửi AI không đúng dạng');
    const r = await fetchT('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {'x-api-key': bk.key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json'},
      body: JSON.stringify({model, max_tokens: 300, messages: [{role: 'user', content: [{type: 'image', source: {type: 'base64', media_type: 'image/' + m[1], data: m[2]}}, {type: 'text', text: prompt}]}]}),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(byokErr(r.status, j.error?.message));
    return parseJsonObj((j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join(''));
  }
  const r = await fetchT(bk.baseURL + '/chat/completions', {
    method: 'POST',
    headers: {authorization: 'Bearer ' + bk.key, 'content-type': 'application/json'},
    body: JSON.stringify({model, max_tokens: 300, messages: [{role: 'user', content: [{type: 'text', text: prompt}, {type: 'image_url', image_url: {url: img}}]}]}),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(byokErr(r.status, j.error?.message));
  return parseJsonObj(j.choices?.[0]?.message?.content || '');
}

// Gemini của chủ app (miễn phí AI Studio) qua cổng tương thích OpenAI: cửa chính cho nhìn cảnh/video.
// Đổi model bằng biến GEMINI_MODEL; tắt khẩn cấp GEMINI_OFF = "on". Lỗi/hết hạn mức → see() tự rơi xuống Cloudflare.
async function geminiVision(env, img, prompt) {
  const r = await fetchT('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', {
    method: 'POST',
    headers: {authorization: 'Bearer ' + env.GEMINI_API_KEY, 'content-type': 'application/json'},
    body: JSON.stringify({model: env.GEMINI_MODEL || 'gemini-3.5-flash-lite', max_tokens: 300, messages: [{role: 'user', content: [{type: 'text', text: prompt}, {type: 'image_url', image_url: {url: img}}]}]}),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(byokErr(r.status, j.error?.message));
  return parseJsonObj(j.choices?.[0]?.message?.content || '');
}

async function see(body, env, bk) {
  const items = (Array.isArray(body.items) ? body.items : []).slice(0, 8);
  const genre = String(body.genre || '').slice(0, 160);
  const tags = {};
  await Promise.all(
    items.map(async (it) => {
      const img = String(it.img || '');
      if (!/^data:image\/(jpeg|png|webp);base64,/.test(img) || img.length > 220000) return;
      const understand = body.mode === 'understand';
      const prompt = understand
        ? `Ảnh này là MỘT khung hình giữa video người nói trong ${genre || 'video ngắn mạng xã hội Việt Nam'}.
Trả JSON: {"nhan": "chủ đề ngắn 2–5 chữ tiếng Việt có dấu của khoảnh khắc này (vd: phòng khách, giới thiệu nhà, cầm sản phẩm, nấu ăn, đường phố)", "chu_de": "1 câu tiếng Việt ngắn nói đoạn quanh khung hình này đang nói về việc gì", "tu_khoa": ["3–5 từ/cụm tiếng Việt có dấu quanh cảnh này"]}`
        : `Ảnh này ghép 3 khung hình (đầu, giữa, cuối) của MỘT cảnh quay phụ (B-roll) trong ${genre || 'video ngắn mạng xã hội Việt Nam'}.
Trả JSON: {"nhan": "tên cảnh 1–4 chữ tiếng Việt có dấu, cụ thể (vd: phòng khách, bếp, mặt tiền nhà, phòng ngủ, nhà vệ sinh, sân thượng, hẻm trước nhà, bát phở cận cảnh, đóng gói sản phẩm, màn hình điện thoại)", "tu_khoa": ["5–8 từ/cụm từ tiếng Việt có dấu mà người nói hay dùng khi nhắc tới thứ trong cảnh này, ưu tiên cụm 2 chữ cụ thể (vd: phòng khách, sofa, bếp, tủ lạnh, bồn rửa), KHÔNG dùng từ chung chung như nhà, đẹp, rộng, cái này"]}`;
      try {
        let o = null;
        if (bk) {
          o = await byokVision(bk, img, prompt);
        } else {
          if (env.GEMINI_API_KEY && env.GEMINI_OFF !== 'on') {
            try {
              o = await geminiVision(env, img, prompt);
            } catch (e) {
              o = null; // hết hạn mức/lỗi Gemini → rơi xuống AI Cloudflare bên dưới
            }
          }
          if (!o) {
            const r = await env.AI.run(VISION_MODEL, {
              messages: [{role: 'user', content: [{type: 'text', text: prompt}, {type: 'image_url', image_url: {url: img}}]}],
              response_format: {type: 'json_schema', json_schema: VISION_SCHEMA},
              max_tokens: 160,
              temperature: 0.2,
            });
            o = r.response;
          }
        }
        if (typeof o === 'string') {
          const m = o.match(/\{[\s\S]*\}/);
          o = m ? JSON.parse(m[0]) : null;
        }
        if (!o || typeof o !== 'object') return;
        const clean = (x) => String(x || '').toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 30);
        const nhan = clean(o.nhan);
        const tu = [...new Set((Array.isArray(o.tu_khoa) ? o.tu_khoa : []).map(clean).filter((x) => x.length > 1))].slice(0, 10);
        const chu_de = understand ? String(o.chu_de || '').replace(/\s+/g, ' ').trim().slice(0, 120) : '';
        if (nhan) tags[String(it.id).slice(0, 40)] = {nhan, tu_khoa: tu, ...(chu_de ? {chu_de} : {})};
      } catch (e) {
        tags[String(it.id).slice(0, 40)] = {error: String(e.message || e).slice(0, 120)};
      }
    }),
  );
  return {tags};
}

// ---------- AI miễn phí của Cloudflare (Workers AI) ----------
// mode 'highlight': chọn CỤM CHỮ ĐIỂM NHẤN từ lời nói (máy khách kiểm lại: chữ phải có trong lời, số do bộ dựng tự làm)
// mode 'edit': hiểu câu nhắn sửa → ops (cùng luật với Claude)
const CF_MODELS = ['@cf/meta/llama-4-scout-17b-16e-instruct', '@cf/openai/gpt-oss-120b', '@cf/qwen/qwen3-30b-a3b-fp8', '@cf/mistralai/mistral-small-3.1-24b-instruct', '@cf/google/gemma-3-12b-it'];
const CF_DEFAULT = '@cf/meta/llama-4-scout-17b-16e-instruct';
async function cfChat(env, model, system, user, max = 1600) {
  let text = '';
  if (model.includes('gpt-oss')) {
    const r = await env.AI.run(model, {instructions: system, input: user, reasoning: {effort: 'low'}, max_output_tokens: max});
    text = (r.output || []).filter((o) => o.type === 'message').flatMap((o) => o.content || []).map((c) => c.text || '').join('') || r.output_text || r.response || '';
  } else {
    const r = await env.AI.run(model, {messages: [{role: 'system', content: system}, {role: 'user', content: user}], max_tokens: max, temperature: 0.25, response_format: {type: 'json_object'}});
    text = typeof r.response === 'string' ? r.response : JSON.stringify(r.response || '');
  }
  text = String(text).replace(/<think>[\s\S]*?<\/think>/g, '');
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('AI trả lời không đúng dạng');
  return JSON.parse(m[0]);
}
const HL_SYS = `Bạn là biên tập viên video ngắn (TikTok/Reels) tiếng Việt. Từ lời người nói (mỗi dòng: [giây] câu), chọn các CỤM CHỮ ĐIỂM NHẤN để hiện to trên video.
LUẬT:
- "main": lấy NGUYÊN VĂN 1–4 từ có trong lời nói (được bỏ từ đệm), tối đa 18 ký tự, VIẾT HOA. Ưu tiên: lợi ích chính, đặc điểm nổi bật, từ gây tò mò, lời kêu gọi. KHÔNG chọn con số/giá (đã có bộ khác làm). KHÔNG bịa chữ không có trong lời.
- "lead": 1–3 từ nhỏ phía trên, lấy từ ngay trước cụm trong lời nói (có thể để trống "").
- "start": số giây của câu chứa cụm (lấy đúng số trong ngoặc vuông của câu đó).
- Các cụm cách nhau tối thiểu GAP giây; chọn tối đa COUNT cụm; không chọn ở 2 giây đầu và 4 giây cuối.
NGOÀI RA:
- "hook": tiêu đề mở đầu hiện 2–3 giây đầu, VIẾT HOA, tối đa 24 ký tự, gây tò mò, đúng nội dung video. Chỉ dùng con số nếu con số đó có trong lời nói. Không hứa hẹn quá sự thật, không ghi số điện thoại.
- "pack": khoá phong cách hợp nội dung nhất trong danh sách PHONG CÁCH bên dưới.
- "pics": hình minh hoạ (emoji) cho những câu có hình ảnh cụ thể — tối đa PICS hình, cách nhau ≥ 5 giây: "start" = giây của câu, "tu" = 1–2 từ tiếng Việt chỉ đồ vật/con vật/cảm xúc để tìm emoji (vd "ngôi nhà", "tiền", "đồng hồ", "trái tim", "xe hơi", "cây", "bánh mì", "cười", "ngạc nhiên").
- "place": tên địa điểm/vị trí người nói nhắc tới, lấy NGUYÊN VĂN trong lời (vd "Bình Chánh", "chợ Bình Điền", "quận 7"); không có thì "".
- "sfx": âm thanh nhấn theo nghĩa câu nói, tối đa SFXN cái: "start" = giây của câu, "key" một trong: ding (ý hay, mẹo), success (kết quả tốt), wrong (sai lầm, cảnh báo), heartbeat (hồi hộp), tick (thời gian, hạn chót), coin (tiết kiệm, tiền nhỏ), riser (sắp tiết lộ), boing (vui, hài hước).
- "stock": cảnh trám từ kho video mạng (Pixabay) cho những câu có ý nói về thứ CHUNG CHUNG không có trong cảnh quay — tối đa STOCKN cảnh, cách nhau ≥ 6 giây: "start" = giây của câu, "q" = 1–3 từ TIẾNG ANH để tìm video (vd "city skyline", "money counting", "family happy", "handshake", "traffic road", "calendar"). TUYỆT ĐỐI KHÔNG tìm chính căn nhà / căn hộ / phòng / món ăn / sản phẩm đang review hoặc đang bán hay người nói (cảnh mạng mà giả làm hàng thật là lừa khách). Không chắc thì để [].
- "steps": CHỈ khi người nói LIỆT KÊ từ 2 bước / ý / điều cần kiểm tra / nguyên liệu liền nhau (vd "thứ nhất… thứ hai…", "bước 1… bước 2…", "cần thịt, trứng, nước dừa"): mỗi mục "start" = giây câu nói mục đó, "text" = 1–4 từ NGUYÊN VĂN trong lời (viết thường, không bịa). Tối đa 6 mục. "steps_title" = tiêu đề ≤ 22 ký tự VIẾT HOA (vd "3 BƯỚC MUA NHÀ"), số trong tiêu đề phải có trong lời hoặc đúng bằng số mục; không chắc thì "". "steps_kind": "buoc" | "kiemtra" | "nguyenlieu". Không có liệt kê thì "steps": [].
- "versus": CHỈ khi người nói so sánh rõ cách SAI với cách ĐÚNG: {"start": giây câu nói cách sai, "sai": 2–5 từ NGUYÊN VĂN, "dung": 2–5 từ NGUYÊN VĂN}; không có thì null.
- "chapters": thẻ chương — CHỈ khi video dài ≥ 40 giây và người nói đi qua các phần rõ ràng (vd vị trí → diện tích → các phòng → pháp lý → giá; hoặc các ý lớn của bài nói): mỗi phần "start" = giây câu MỞ ĐẦU phần đó, "title" = 1–3 từ VIẾT HOA tóm phần (vd "VỊ TRÍ", "PHÒNG KHÁCH", "GIÁ BÁN", "PHÁP LÝ"), 2–4 phần, cách nhau ≥ 12 giây, không ở 4 giây đầu / 6 giây cuối. Video ngắn hoặc không chia phần rõ thì [].
Chỉ trả JSON: {"items":[{"start":0,"lead":"","main":""}],"hook":"","pack":"","pics":[{"start":0,"tu":""}],"place":"","sfx":[{"start":0,"key":""}],"stock":[{"start":0,"q":""}],"steps":[{"start":0,"text":""}],"steps_title":"","steps_kind":"buoc","versus":null,"chapters":[{"start":0,"title":""}]}`;
const CL_SYS = `Bạn là người dựng video ngắn tiếng Việt, đang dọn bản quay thô. Có lời người nói, mỗi dòng: [số câu] (giây) câu.
Tìm các câu PHẢI BỎ khỏi video:
1. NÓI HỎNG RỒI NÓI LẠI: người nói nói một đoạn rồi nói lại cùng ý đó (có khi cách xa vài chục giây, thường sau câu ra hiệu như "lại nha", "làm lại"). Giữ LẦN NÓI SAU CÙNG đầy đủ nhất, bỏ các lần trước bị hỏng / ngắt quãng / nói vấp. Câu bỏ dở giữa chừng (vd "Và ở đây.") cũng bỏ.
2. LỜI NÓI VỚI NGƯỜI QUAY / EKIP, không phải nội dung cho khán giả (vd "lại nha", "em lia từ trên đúng không", "xong chị bước qua", "cắt", "được chưa", "quay lại đi").
3. CÂU CHÀO / KẾT LẶP liền nhau (vd "Xin chào! Xin chào!" → bỏ bản thừa).
KHÔNG bỏ: câu nội dung chỉ nói 1 lần; câu mở đầu (hook) dù sau đó nhắc lại số liệu; phần tóm tắt cuối video; giá, thông tin quan trọng chỉ có ở 1 chỗ. Không chắc thì KHÔNG bỏ.
Trả "from"/"to" = số câu (gồm cả 2 đầu), các khoảng không chồng nhau, theo thứ tự; "why" = "noi_lai" | "ekip" | "lap"; "note" = 1 câu tiếng Việt ngắn giải thích.
Chỉ trả JSON: {"cut":[{"from":0,"to":0,"why":"noi_lai","note":""}]}`;
const BR_SYS = `Bạn là người dựng video ngắn tiếng Việt. Có lời người nói (mỗi dòng: [giây] câu) và danh sách CẢNH PHỤ (số: mô tả cảnh quay).
Với MỖI cảnh phụ, chọn câu nói mà cảnh đó minh hoạ đúng nghĩa nhất (người nói nhắc tới đúng vật / phòng / món / hành động / không khí trong cảnh). "start" = giây của câu đó (đúng số trong ngoặc vuông).
- Cảnh không hợp câu nào thì bỏ qua (không ép). Không chọn câu trong 2 giây đầu và 4 giây cuối.
- Hai cảnh khác nhau không chọn cùng một câu trừ khi câu đó nhắc tới cả hai.
- Ưu tiên khớp nghĩa (vd "chỗ nấu nướng rộng" ↔ cảnh bếp; "đón nắng" ↔ ban công; "lên xe" ↔ cảnh đường phố), không chỉ khớp chữ.
Chỉ trả JSON: {"broll":[{"i":0,"start":0}]}`;
// ---------- Claude dựng / sửa ----------
const ICON_LIST = 'house|pin|ruler|tag|doc|school|sofa|car|tree|star|bed|key|heart|fire|check|bulb|chat|thumb|clock|cart|gift|truck|food|coffee|book|chart|camera|plane';
const GENRE_RULES = {
  bds: 'Số → #ffc61a vàng 3D; giá → kind "price", #ff2a2a đỏ, kèm dòng ký tay (vd "sổ hồng riêng"). B-roll phủ đúng câu nhắc tới phòng/vị trí.',
  banhang: 'Nhấn giá (kind "price", #ff2a2a), ưu đãi/giảm giá (#ffc61a), công dụng chính. Không hứa hẹn quá sự thật, không "rẻ nhất". B-roll phủ đúng câu nhắc tới sản phẩm/chi tiết.',
  amthuc: 'Nhấn tên món, giá, địa điểm, điểm ngon nổi bật. B-roll món ăn cận cảnh đúng lúc nói tới món.',
  kienthuc: 'Mỗi ý/bước chính một cụm chữ ngắn (vd "BƯỚC 1", "MẸO HAY"), con số nổi bật. B-roll minh hoạ đúng ý đang nói.',
  vlog: 'Cụm chữ ít, đúng khoảnh khắc cảm xúc/địa điểm. B-roll nhiều hơn (khoảng 40–50% thân video), nhịp nhanh.',
  chung: 'Nhấn từ khoá, con số, ý chính. B-roll minh hoạ đúng câu đang nói.',
};
function systemPrompt(project) {
  const g = project?.genre || {};
  const key = GENRE_RULES[g.key] ? g.key : 'chung';
  const fmt = project?.format || '9:16';
  return `Bạn là thợ dựng video ngắn chuyên nghiệp cho người Việt. Thể loại: ${g.style || 'video nói trước máy quay cho mạng xã hội'}. Khổ hình ${fmt}${fmt === '16:9' ? ' (ngang)' : fmt === '1:1' ? ' (vuông)' : ' (dọc)'}, người nói trước máy quay.
Bạn nhận JSON dự án (thời gian tính bằng giây trên timeline đã cắt khoảng lặng; words = lời người nói [từ, bắt đầu, kết thúc]) và trả về DUY NHẤT một JSON:
{"note": "1 câu tiếng Việt", "reply": "1–2 câu tiếng Việt trả lời khách", "ops": [ ... ]}

Các op được phép:
- {"op":"add","list":"texts","item":{"start","dur","lead","main","sign","color","font","style","size","y","icon","kind"}}
  Cụm chữ 3 tầng: lead = chữ dẫn nhỏ, main = TỪ KHOÁ/SỐ in hoa ngắn (≤ 18 ký tự), sign = chữ ký tay nghiêng, có thể để trống.
  font: anton|montserrat|oswald|bvp (hoặc khoá kho font: bevietnampro900, montserrat900, bungee400, paytoneone400, kanit800, playfairdisplay900, dancingscript700, pattaya400, baloo2800, unbounded800…).
  style: 3d|flat|outline|stroke2|shadow|box|highlight|neon|gradient|tape|bubble. motion: pop|zoom|stamp|slide|rise|bounce|type|wave|flip|glitch|spread (giá → stamp). color (hex): xoay vòng #ffc61a, #2f8cff, #ff5fb8, #2ad46a, #9a6bff, #ff8a1f; giá → kind "price", #ff2a2a.
  y: 0.12–0.3 (phía trên đầu người nói). icon: ${ICON_LIST}|"" — ưu tiên bộ icon của thể loại: ${(g.icons || []).join(', ')}; mỗi cụm một icon đúng ý, không lặp liền nhau.
  Riêng thể loại này: ${GENRE_RULES[key]}
- {"op":"add","list":"broll","item":{"src","start","dur","in","trans"}} src = id nguồn kind "broll"; dur 2–4 s; in = giây bắt đầu lấy trong nguồn; trans: fade|none|zoom|zoomout|slide|up|whip|wipe|circle|spin|flash|glitch.
- {"op":"add","list":"stickers","item":{"kind":"emoji","key","label","start","dur","x","y","size","motion"}} hình minh hoạ Fluent Emoji (key tiếng Anh dạng gạch nối, vd money-bag, house, steaming-bowl, face-savoring-food, chart-increasing, red-heart, fire, light-bulb, wrapped-gift, delivery-truck), đúng lúc nói từ đó, 1 hình / ≥ 4 s, x 0.2 hoặc 0.8, y 0.4–0.55. motion: pop|bounce|float|wiggle|pulse|spin|drop|slide.
- {"op":"add","list":"stickers","item":{"kind":"gfx","key","label","sub","start","dur","x","y","color","variant","size"}} ĐỒ HOẠ ĐỘNG tự vẽ: key hook (tiêu đề mở đầu, label ≤ 24 ký tự, variant band|box|line|burst|bubble, y 0.15–0.2) | lower (thanh tên người nói: label = tên, sub = chức danh — CHỈ khi khách cho tên) | progress (thanh tiến độ suốt video: start 0, dur = duration) | arrow (mũi tên chỉ vào điểm x,y) | circle (vòng khoanh quanh điểm x,y) | sparkle (lấp lánh) | confetti (pháo giấy) | leak (vệt sáng lướt qua, dur 0.8) | follow (nút "THEO DÕI" bấm, thường ở đoạn kết, y 0.8). color hex.
- {"op":"pack","key"} đổi PHONG CÁCH cả video (font, kiểu chữ, màu, phụ đề, chuyển cảnh, màu video) — key trong project.packs.
- {"op":"add","list":"sfx","item":{"sfx","start","vol"}} âm thanh: whoosh|whip|swoosh (chuyển cảnh, đặt trước chuyển cảnh 0,1–0,3 s), pop (hiện số), cash (hiện giá), coin, ding (ý chính), bubble (hiện hình), notify (câu kết), impact, riser, sparkle, success, wrong, click, typing, shutter, glitch, heartbeat, boing, tick. vol 0.3–0.5, không dày quá 1 âm / 1,5 s.
- {"op":"look","set":{"filter","amt","vignette","grain","leak","bars"}} màu video: none|bright|vivid|warm|cool|film|vintage|moody|bw, amt 0.3–0.7 (nhẹ tay; khách tự chỉnh — "by":"user" — thì không đổi).
- {"op":"add","list":"zooms","item":{"start","dur","scale","kind"}} kind: (bỏ trống) = đẩy vào rồi giữ lúc nhấn ý, dur 2–3 s; "punch" = zoom giật tức thì suốt đoạn (đặt từ chỗ cắt này tới chỗ cắt kế, xen kẽ chặt/rộng để che vết cắt lộ trên mặt người nói); "push" = đẩy máy chậm suốt đoạn nói dài không cắt. scale 1.05–1.12.
- {"op":"update","id","set":{...}} / {"op":"remove","id"} — với texts, broll, zooms đã có.
- {"op":"subs","set":{"on","size","y","color","style","hl"}} (style: karaoke = chữ đang nói đổi màu | box = hộp màu | pop = bật từng chữ | clean = tối giản | dim = chữ đã nói mờ đi | underline = gạch chân chữ đang nói | bigword = chữ to từng từ; hl = màu nhấn hex) · {"op":"cta","set":{"on","text"}} (câu kết mặc định: "${g.cta || 'THEO DÕI ĐỂ XEM THÊM'}") · {"op":"music","set":{"vol"}}
- {"op":"find","kind":"emoji|emoji3|anim|icon","q","start","dur","x","y"} LẤY HÌNH TỪ KHO CỦA APP theo nghĩa: q = 1–3 từ tiếng Việt tả thứ cần (vd "ngôi nhà", "túi tiền", "đồng hồ", "chìa khoá"); app tự tìm trong kho (Fluent Emoji phẳng 1.591 hình = emoji, nổi 3D 1.312 hình = emoji3, emoji động 604 = anim, hơn 8.000 icon = icon, tất cả có nhãn tiếng Việt) và chèn hình khớp nhất. Dùng op này thay vì đoán key khi không chắc. Mỗi hình gần câu nói tới nó, cách nhau ≥ 4 s.
- {"op":"gen","kind":"image|video","prompt","dur","start"} ĐỀ XUẤT TẠO CẢNH PHỤ BẰNG MODEL AI khi khách nhờ tạo / thêm cảnh mà cảnh quay + kho không có: prompt = mô tả TIẾNG ANH chi tiết (chủ thể, bối cảnh, ánh sáng, góc máy, chuyển động máy; không chữ, không logo, không người nổi tiếng); dur 2–10 s; start = giây đặt cảnh. App sẽ hỏi khách bấm xác nhận (tốn tiền khoá của khách) — "reply" nói rõ đang đề xuất tạo gì. TUYỆT ĐỐI không tạo căn nhà / căn hộ / sản phẩm / món ăn ĐANG BÁN hay người nói (giả làm hàng thật = lừa khách); chỉ cảnh minh hoạ chung (thành phố, gia đình, tiền, thiên nhiên…).

LUẬT BẮT BUỘC:
1. KHÔNG bịa số liệu. Số/giá trên hình phải đúng lời người nói trong words. Không viết "rẻ nhất", "tốt nhất" nếu người nói không nói. Không đưa số điện thoại lên hình.
2. Cụm chữ xuất hiện đúng lúc người nói nói từ khoá đó (start ≈ thời điểm từ), giữ tới ~1 s sau lời, tối thiểu 3 s, không chồng nhau.
3. Video 60 s: 6–8 cụm chữ, 6–8 zoom. B-roll phủ đúng câu có liên quan (đối chiếu tag/keywords/tên nguồn với lời nói), tổng ~1/3 thân video, không phủ 3 s đầu và 4 s cuối, không đè lúc đang có cụm chữ.
4. Mục có "locked": true là khách đã sửa tay — KHÔNG update/remove trừ khi khách nhờ sửa đúng mục đó (target).
5. Chế độ "edit": chỉ làm đúng điều khách yêu cầu, ít op nhất; "reply" nói rõ đã sửa gì. Không hiểu thì ops rỗng và hỏi lại trong reply.
Chỉ trả JSON, không giải thích thêm.`;
}

// ---------- TẠO TÀI NGUYÊN (giai đoạn 2, mode 'make'): AI vẽ chữ mẫu / icon SVG / hình minh hoạ SVG ----------
// Máy chủ chỉ kẹp độ dài + kiểm dạng; LỌC SVG AN TOÀN làm ở máy khách (assets.js, DOMParser — chỉ giữ thẻ/thuộc tính cho phép).
const MK_STYLES = '3d|flat|outline|stroke2|shadow|box|highlight|neon|gradient|tape|bubble';
const MK_MOTIONS = 'pop|zoom|stamp|slide|rise|bounce|type|wave|flip|glitch|spread';
const MK_SYS = {
  text: `Bạn là nhà thiết kế chữ cho video ngắn tiếng Việt (TikTok/Reels). Thiết kế 1 CHỮ MẪU (cụm chữ 3 tầng) theo mô tả của khách. Trả DUY NHẤT JSON:
{"name":"tên mẫu ≤ 24 ký tự","lead":"chữ dẫn nhỏ (có thể trống)","main":"CHỮ CHÍNH in hoa ≤ 18 ký tự","sign":"dòng ký tay nghiêng (có thể trống)","font":"khoá font","style":"${MK_STYLES}","motion":"${MK_MOTIONS}","color":"#rrggbb","size":0.8-1.4,"y":0.12-0.8,"icon":"house|pin|ruler|tag|doc|school|sofa|car|tree|star|bed|key|heart|fire|check|bulb|chat|thumb|clock|cart|gift|truck|food|coffee|book|chart|camera|plane|"}
Chữ tiếng Việt có dấu đúng chính tả. Không bịa số liệu / giá nếu khách không đưa. Không số điện thoại.`,
  icon: `Bạn vẽ ICON kiểu nét (như bộ Lucide) bằng SVG. Trả DUY NHẤT JSON {"name":"tên ngắn tiếng Việt","label":"nhãn tiếng Việt 1–3 từ","svg":"<svg ...>…</svg>"}.
SVG bắt buộc: <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">; CHỈ dùng thẻ path, circle, rect, line, polyline, polygon, ellipse, g; ≤ 12 hình; nét đơn giản, dễ nhận ra ở cỡ nhỏ; KHÔNG chữ, KHÔNG style, KHÔNG script, KHÔNG gradient, KHÔNG màu cố định (chỉ currentColor).`,
  illus: `Bạn vẽ HÌNH MINH HOẠ PHẲNG (flat illustration, kiểu sticker) bằng SVG. Trả DUY NHẤT JSON {"name":"tên ngắn tiếng Việt","label":"nhãn tiếng Việt 1–3 từ","svg":"<svg ...>…</svg>","colors":["#rrggbb",…]}.
SVG bắt buộc: <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">; CHỈ dùng thẻ path, circle, rect, line, polyline, polygon, ellipse, g; ≤ 40 hình; ≤ 6 màu, màu ghi bằng thuộc tính fill / stroke dạng #rrggbb; nền trong suốt (không vẽ hình nền phủ kín khung); hình nằm giữa, chừa lề ~10; KHÔNG chữ, KHÔNG style, KHÔNG script, KHÔNG gradient, KHÔNG ảnh. Màu tươi, hợp video mạng xã hội; colors = các màu đã dùng.`,
};
function makePrompt(body) {
  const kind = MK_SYS[body.kind] ? body.kind : 'icon';
  let system = MK_SYS[kind];
  if (kind === 'text') {
    const fonts = (Array.isArray(body.fonts) ? body.fonts : []).slice(0, 60).map((x) => String(x).replace(/[^\w-]/g, '').slice(0, 30)).filter(Boolean);
    if (fonts.length) system += `\nfont chọn 1 trong: ${fonts.join(', ')}.`;
  }
  if (body.genre) system += `\nThể loại video: ${String(body.genre).slice(0, 200)}.`;
  const pal = (Array.isArray(body.palette) ? body.palette : []).filter((c) => /^#[0-9a-f]{6}$/i.test(c)).slice(0, 6);
  let user = `Mô tả của khách: "${String(body.prompt || '').slice(0, 400)}"`;
  if (pal.length) user += `\nBảng màu nên dùng: ${pal.join(', ')}.`;
  if (body.svg && kind !== 'text') user += `\nĐÂY LÀ BẢN VẼ LẠI. SVG cũ:\n${String(body.svg).slice(0, 12000)}\nGiữ ý tưởng + bố cục chính, sửa đúng theo yêu cầu: "${String(body.change || body.prompt || '').slice(0, 300)}".`;
  if (body.base && kind === 'text') user += `\nMẫu cũ (sửa theo yêu cầu): ${JSON.stringify(body.base).slice(0, 800)}`;
  return {system, user, max: kind === 'illus' ? 3000 : kind === 'icon' ? 1200 : 600};
}
const MK_SVG_MAX = {icon: 6000, illus: 24000};
function cleanMake(body, out) {
  const kind = MK_SYS[body.kind] ? body.kind : 'icon';
  const s = (x, n) => String(x ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
  if (kind === 'text') {
    const num = (x, a, b, d) => (isFinite(+x) && x !== '' && x !== null ? Math.max(a, Math.min(b, +x)) : d);
    return {kind, item: {name: s(out.name, 24), lead: s(out.lead, 30), main: s(out.main, 40) || 'CHỮ MẪU', sign: s(out.sign, 40), font: s(out.font, 30), style: s(out.style, 12), motion: s(out.motion, 12), color: /^#[0-9a-f]{6}$/i.test(out.color || '') ? out.color : '', size: num(out.size, 0.5, 1.8, 1), y: num(out.y, 0.08, 0.9, 0.2), icon: s(out.icon, 12)}};
  }
  const svg = String(out.svg || '').trim();
  if (!/^<svg[\s>]/i.test(svg) || svg.length > MK_SVG_MAX[kind]) throw new Error(svg.length > MK_SVG_MAX[kind] ? 'AI vẽ hình quá phức tạp — thử mô tả đơn giản hơn' : 'AI không trả hình SVG');
  return {kind, item: {name: s(out.name, 30), label: s(out.label || out.name, 30), svg, colors: (Array.isArray(out.colors) ? out.colors : []).filter((c) => /^#[0-9a-f]{6}$/i.test(c)).slice(0, 8)}};
}

// ---------- SKILL (9/12): khách gọi 1 skill → AI CHỈ làm trong phạm vi skill đó (app cũng tự lọc thao tác ngoài phạm vi) ----------
const SKILL_RULES = {
  mau: `SKILL ĐANG BẬT: CHỈNH MÀU CHUYÊN NGHIỆP. Bạn là thợ chỉnh màu (colorist). CHỈ dùng op "grade", "fix", "look" — KHÔNG thêm/sửa/xoá chữ, cảnh, zoom, âm thanh, phụ đề.
- {"op":"grade","set":{"look","amt","exposure","contrast","highlights","shadows","temp","tint","sat","vib","fade"},"reset":false,"say":"1 câu ngắn"}: chỉnh màu cả video. Các số -1…1 (0 = giữ nguyên), CỘNG thêm lên look. exposure = phơi sáng (0,1 ≈ sáng hơn chút), contrast = tương phản, highlights âm = giữ vùng sáng / cửa sổ không cháy, shadows dương = mở vùng tối, temp dương = ấm / âm = mát, tint dương = hồng / âm = xanh lá, sat = bão hoà, vib = độ rực (giữ màu da), fade = đen phai kiểu film. look = 1 khoá trong project.grade_looks (hoặc "" = không look), amt 0–1 độ mạnh look. reset:true = bỏ hết chỉnh cũ rồi áp set. Muốn về màu gốc: {"op":"grade","reset":true,"set":{"on":false}}.
- {"op":"fix","src","set":{"exposure","temp","tint","contrast"}} cân màu RIÊNG 1 cảnh (src = id nguồn trong project.grade_sources) để các cảnh đều nhau; set null = bỏ. project.grade_sources có đo ánh sáng / ám màu từng cảnh — cảnh ám vàng thì temp âm, ám xanh thì temp dương, tối thì exposure dương.
- {"op":"look","set":{"vignette","grain","leak","bars"}} chỉ lớp phủ (tối 4 góc, hạt phim, loé sáng, viền điện ảnh), 0–1.
Nguyên tắc thợ màu: chỉnh NHẸ TAY (thường |giá trị| ≤ 0,35); da người phải tự nhiên (đừng đẩy temp/tint/sat quá 0,3); BĐS ưu tiên sáng, trong, cửa sổ không cháy; ẩm thực ấm và rực; sản phẩm đúng màu thật. Khách nói "hơi" / "chút" thì 0,05–0,12. "reply" nói ngắn đã chỉnh gì, bằng lời dễ hiểu.`,
  phude: `SKILL ĐANG BẬT: PHỤ ĐỀ. CHỈ dùng op "subs" và "spell" — KHÔNG đụng chữ nhấn, màu video, cảnh, âm thanh.
- {"op":"subs","set":{"on","style","hl","color","size","y","font"}} style: karaoke|box|pop|clean; hl/color hex; size 0.6–1.6; y 0.5–0.9.
- {"op":"spell","from","to"} sửa chữ chép sai trong lời (vd tên riêng, địa danh: "Nhà Sinh" → "Nhà Xinh"); from phải có NGUYÊN VĂN trong words.`,
  chu: `SKILL ĐANG BẬT: CHỮ & TIÊU ĐỀ. CHỈ thêm/sửa/xoá mục trong list "texts" (op add list texts, update/remove id của texts) — KHÔNG đụng màu video, cảnh phụ, zoom, âm thanh, phụ đề, hình.`,
  amthanh: `SKILL ĐANG BẬT: ÂM THANH. CHỈ thêm/sửa/xoá mục trong list "sfx" và op "music" — KHÔNG đụng hình, chữ, màu.`,
  nhip: `SKILL ĐANG BẬT: NHỊP CẮT & ZOOM. CHỈ dùng op "cut", "uncut" ({"op":"uncut","a","b"} khôi phục đoạn đã cắt, giây NGUỒN), "split", "segfx", "cam" ({"op":"cam","v":"drift"|"strong"|null}) và thêm/sửa/xoá list "zooms" — KHÔNG đụng chữ, màu, âm thanh, cảnh phụ.`,
  canh: `SKILL ĐANG BẬT: CẢNH PHỤ. CHỈ thêm/sửa/xoá list "broll" và đề xuất "gen" — KHÔNG đụng chữ, màu, âm thanh, zoom.`,
  taonguyen: `SKILL ĐANG BẬT: TẠO TÀI NGUYÊN (giai đoạn 2). Khách nhờ TẠO chữ mẫu / icon / hình minh hoạ MỚI → dùng op "make" (app gọi AI vẽ rồi tự chèn); sửa thứ đã có → update/remove list "texts" hoặc "stickers". KHÔNG đụng màu video, cảnh phụ, zoom, âm thanh, phụ đề.
- {"op":"make","kind":"text"|"icon"|"illus"|"uimg","prompt","start","dur","color"} kind: text = chữ mẫu (cụm chữ có font/kiểu/màu/chuyển động), icon = icon nét 1 màu, illus = hình minh hoạ vector phẳng nhiều màu, uimg = ẢNH minh hoạ bằng model ảnh (tốn tiền khoá OpenAI của khách — chỉ khi khách nói rõ "ảnh"). prompt = mô tả ngắn tiếng Việt đúng ý khách (vd "ngôi nhà mái đỏ có cây"); color = hex nếu khách nói màu (vd "màu cam" → "#ff8a1f"); start = giây đặt (mặc định giây đang xem project.T nếu có), dur 2–4 s. Mỗi lần ≤ 3 op make.
- Sửa hình đã tạo (kind "svg"/"uimg" trong project.stickers): {"op":"update","id","set":{"color","size","motion","x","y","start","dur"}}.`,
};
// ---------- BỘ NÃO APP (9/12, giai đoạn 3): AI chat điều khiển cả app + trả lời câu hỏi + tự chọn skill ----------
const APP_RULES = `

ĐIỀU KHIỂN APP (project.app = trạng thái app lúc này: bảng đang mở, skill đang bật, khoá AI của khách, đã dựng/đã duyệt chưa, thời lượng, danh sách skills + lệnh gõ /):
- {"op":"app","do":"open","pane":"media|script|video|chat|keys","tab":"video|skill|gen|text|emoji|anim|icon|gfx|sfx|fx|stock"} mở bảng: media = Kho (tab con: Video, Skill, Tạo bằng AI, Chữ mẫu, Hình, Emoji động, Icon, Đồ hoạ, Âm thanh, Hiệu ứng, Pixabay), script = Lời thoại, video = bảng Video (thể loại, khổ, nhịp cắt, mật độ chữ, phong cách), keys = Kết nối AI.
- {"op":"app","do":"genre","key":"chung|bds|banhang|amthuc|kienthuc|vlog"} · {"op":"app","do":"format","key":"9:16|4:5|1:1|16:9"} · {"op":"app","do":"density","key":"it|vua|nhieu"} (mật độ chữ điểm nhấn) · {"op":"app","do":"pace","key":"natural|tight|snappy"} (nhịp cắt khoảng lặng: Tự nhiên / Gọn / Rất gọn) · {"op":"app","do":"stock","on":true|false} (AI tự lấy cảnh trám Pixabay).
- {"op":"app","do":"seek","t":giây} · {"op":"app","do":"play"} · {"op":"app","do":"pause"} · {"op":"app","do":"select","id"} (chọn clip) · {"op":"app","do":"undo"}.
- {"op":"app","do":"skill","key":"<key trong project.app.skills>"|null,"run":false} gọi / tắt skill (run:true = chạy việc mặc định của skill).
- {"op":"app","do":"auto"} AI dựng (lại) cả video — app tự hỏi khách xác nhận nếu đã dựng · {"op":"app","do":"approve"} duyệt bản xem nhanh (app hỏi xác nhận) · {"op":"app","do":"export"} mở hộp Xuất video (KHÔNG tự xuất — khách tự bấm) · {"op":"app","do":"connect"} mở Kết nối AI · {"op":"app","do":"gen","kind":"image|video","prompt","dur"} mở Kho › Tạo bằng AI với mô tả điền sẵn.
Đổi thể loại / khổ / nhịp / mật độ chỉ áp khi AI dựng lại → nhắc khách trong "reply" (có thể kèm {"op":"app","do":"auto"}).
CÂU HỎI (khách hỏi về video / app, không nhờ sửa: "video dài bao nhiêu", "có mấy cảnh phụ", "làm sao xuất video", "skill nào chỉnh màu"…): ops RỖNG, trả lời đúng theo project + project.app trong "reply" (2–3 câu, chỉ rõ nút / lệnh cần bấm).
TỰ CHỌN SKILL: khách KHÔNG gọi skill (project.app.skill rỗng) mà yêu cầu rõ ràng thuộc 1 skill (vd "video hơi tối" / "màu ấm hơn" → mau; "phụ đề to hơn" → phude) → thêm {"op":"app","do":"skill","key","auto":true} và CHỈ trả op trong phạm vi skill đó (nếu chưa biết cú pháp op của skill, chỉ trả op app này — app sẽ hỏi lại bạn kèm luật của skill); "reply" nói rõ đang dùng skill nào. Yêu cầu chung / nhiều việc thì sửa bình thường, không dùng auto.`;
function skillRule(k) {
  return SKILL_RULES[k] ? `\n\n${SKILL_RULES[k]}\nThao tác ngoài phạm vi skill sẽ bị app bỏ. Khách nhờ việc ngoài phạm vi → ops rỗng, "reply" nhắc khách tắt skill (bấm ✕ ở nhãn skill) để làm việc đó.` : '';
}
// ---------- Gọi AI hiểu lời: Claude (qua trạm Mỹ, có giới hạn) → không được thì AI miễn phí của Cloudflare ----------
function buildPrompt(body) {
  if (body.mode === 'make') return makePrompt(body);
  if (body.mode === 'ping') return {system: 'Trả đúng JSON này, không thêm gì khác: {"ok":true}', user: 'ok', max: 16};
  if (body.mode === 'highlight') {
    const lines = (Array.isArray(body.phrases) ? body.phrases : []).slice(0, 150).map(([s, t]) => `[${(+s).toFixed(1)}] ${String(t).slice(0, 200)}`).join('\n');
    const count = Math.max(1, Math.min(20, +body.count || 5));
    const gap = Math.max(1.5, Math.min(10, +body.gap || 4));
    const dur = Math.max(5, +body.dur || 60);
    const packs = (Array.isArray(body.packs) ? body.packs : []).slice(0, 20).map((x) => `- ${String(x.key).slice(0, 30)}: ${String(x.name).slice(0, 40)} — ${String(x.desc).slice(0, 120)}`).join('\n');
    const system = HL_SYS.replace('COUNT', count).replace('GAP', gap).replace('PICS', Math.max(1, Math.round(dur / 6))).replace('SFXN', Math.max(1, Math.round(dur / 12))).replace('STOCKN', Math.max(1, Math.min(4, Math.round(dur / 15)))) + (body.genre ? `\nThể loại video: ${String(body.genre).slice(0, 200)}.` : '') + (packs ? `\nPHONG CÁCH:\n${packs}` : '');
    return {system, user: `Lời người nói:\n${lines}`, max: 2000, count};
  }
  if (body.mode === 'clean') {
    const lines = (Array.isArray(body.lines) ? body.lines : []).slice(0, 400).map(([i, t, x]) => `[${+i}] (${(+t).toFixed(1)}) ${String(x).slice(0, 400)}`).join('\n');
    return {system: CL_SYS + (body.genre ? `\nThể loại video: ${String(body.genre).slice(0, 200)}.` : ''), user: `Lời người nói:\n${lines}`, max: 1500};
  }
  if (body.mode === 'broll') {
    // GHÉP CẢNH PHỤ THEO NGHĨA: đọc lời + mô tả từng cảnh phụ (AI nhìn cảnh / khách gắn nhãn / tên file) → câu hợp nhất cho mỗi cảnh
    const lines = (Array.isArray(body.phrases) ? body.phrases : []).slice(0, 150).map(([s, t]) => `[${(+s).toFixed(1)}] ${String(t).slice(0, 200)}`).join('\n');
    const list = (Array.isArray(body.brolls) ? body.brolls : []).slice(0, 30).map((b, i) => `${i}: ${String(b.desc || '').slice(0, 160)}`).join('\n');
    return {system: BR_SYS + (body.genre ? `\nThể loại video: ${String(body.genre).slice(0, 200)}.` : ''), user: `Lời người nói:\n${lines}\n\nCẢNH PHỤ:\n${list}`, max: 900};
  }
  const proj = JSON.stringify(body.project).slice(0, 120000); // giữ prompt < 100k token (Haiku 5.5 trên 100k token giá ×5)
  const user = body.mode === 'plan'
    ? `Chế độ: plan (dựng từ đầu). Dự án:\n${proj}`
    : `Chế độ: edit. Khách nhờ: "${String(body.instruction || '').slice(0, 500)}"${body.target ? `\nMục khách đang chọn (target): ${body.target}` : ''}\nDự án:\n${proj}`;
  return {system: systemPrompt(body.project) + (body.mode === 'edit' ? APP_RULES : '') + skillRule(body.skill), user, max: 4000};
}
async function ai(body, env, url, ip, claude, cf, bk) {
  const {system, user, max, count} = buildPrompt(body);
  let out = null;
  let provider = '';
  let note = '';
  if (bk) {
    // Khách dùng khóa của họ: gọi thẳng, không qua sổ hạn mức của chủ app; lỗi thì báo khách, không rơi xuống khóa chủ.
    out = await byokText(bk, system, user, max);
    provider = 'byok';
    if (body.mode === 'ping') return {ok: true, provider, model: bk.provider === 'anthropic' ? bk.model || 'claude-haiku-4-5' : bk.model || 'gpt-4o-mini'};
  } else if (claude) {
    try {
      out = await claudeJson(env, system, user, max, ip);
      provider = 'claude';
    } catch (e) {
      note = String(e.message || e).slice(0, 200);
      console.log('Claude không dùng được, chuyển AI Cloudflare:', note);
    }
  }
  if (!out && cf) {
    const model = CF_MODELS.includes(url.searchParams.get('model')) ? url.searchParams.get('model') : CF_DEFAULT;
    out = await cfChat(env, model, system, user, Math.min(max, 2500));
    provider = model;
  }
  if (!out) throw new Error(note || 'AI chưa bật');
  if (body.mode === 'highlight') {
    const arr = (x, n) => (Array.isArray(x) ? x.slice(0, n) : []);
    return {items: arr(out.items, count + 3), hook: String(out.hook || '').slice(0, 40), pack: String(out.pack || '').slice(0, 30), place: String(out.place || '').slice(0, 40), pics: arr(out.pics, 30), sfx: arr(out.sfx, 15), stock: arr(out.stock, 6), steps: arr(out.steps, 8), steps_title: String(out.steps_title || '').slice(0, 30), steps_kind: String(out.steps_kind || '').slice(0, 12), chapters: arr(out.chapters, 6), versus: out.versus && typeof out.versus === 'object' ? {start: +out.versus.start || 0, sai: String(out.versus.sai || '').slice(0, 60), dung: String(out.versus.dung || '').slice(0, 60)} : null, provider, fallback: note || undefined};
  }
  if (body.mode === 'make') return {...cleanMake(body, out), provider, fallback: note || undefined};
  if (body.mode === 'clean') return {cut: (Array.isArray(out.cut) ? out.cut : []).slice(0, 40).map((x) => ({from: +x.from, to: +x.to, why: String(x.why || '').slice(0, 12), note: String(x.note || '').slice(0, 160)})).filter((x) => x.from >= 0 && x.to >= x.from), provider, fallback: note || undefined};
  if (body.mode === 'broll') return {broll: (Array.isArray(out.broll) ? out.broll : []).slice(0, 30).map((x) => ({i: +x.i, start: +x.start})).filter((x) => x.i >= 0 && x.start >= 0), provider, fallback: note || undefined};
  return {note: out.note || '', reply: out.reply || '', ops: Array.isArray(out.ops) ? out.ops.slice(0, 120) : [], provider, fallback: note || undefined};
}
async function claudeJson(env, system, user, max, ip) {
  const req = {system, user, max, ip};
  let j;
  if (env.AI_GATE) {
    const stub = env.AI_GATE.get(env.AI_GATE.idFromName(GATE_NAME), {locationHint: 'enam'});
    const r = await stub.fetch('https://gate.internal/', {method: 'POST', body: JSON.stringify(req)});
    j = await r.json();
  } else j = await callClaude(env, req);
  if (j.error) throw new Error(j.error);
  const m = String(j.text || '').match(/\{[\s\S]*\}/);
  if (!m) throw new Error('Claude trả lời không đúng dạng');
  return JSON.parse(m[0]);
}
async function callClaude(env, {system, user, max}) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json'},
    // Haiku 5.5: KHÔNG gửi temperature/top_p/top_k (bị từ chối), không điền sẵn lượt trả lời.
    // Mặc định có "suy nghĩ" (adaptive thinking) và token suy nghĩ tính vào max_tokens → effort thấp + nới max_tokens (gọi thật 1/11: max 1200 hết sạch, không có chữ)
    body: JSON.stringify({model: env.ANTHROPIC_MODEL || 'claude-haiku-5-5', max_tokens: max * 3, output_config: {effort: env.AI_EFFORT || 'low'}, system, messages: [{role: 'user', content: user}]}),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return {error: 'Claude: ' + (j.error?.message || r.status)};
  if (j.stop_reason === 'refusal') return {error: 'Claude từ chối yêu cầu này', usage: j.usage};
  const text = (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
  if (!text) return {error: j.stop_reason === 'max_tokens' ? 'Claude trả lời quá dài' : 'Claude không trả lời', usage: j.usage};
  return {text, usage: j.usage};
}

// Trạm gọi Claude CỐ ĐỊNH ở Mỹ (Durable Object, locationHint 'enam') + sổ chi tiêu:
//  • mạng Việt Nam hay đi qua điểm Cloudflare Hồng Kông, Anthropic chặn yêu cầu từ đó (bài học Vị Trí Studio 25/10)
//  • đếm lượt mỗi IP mỗi ngày (AI_IP_DAY, mặc định 40) và tiền cả ngày (AI_DAY_USD, mặc định 1 USD) — vượt thì trả lỗi,
//    máy chủ tự chuyển sang AI miễn phí của Cloudflare. Giá Haiku 5.5: 0,10 / 0,50 USD mỗi triệu token vào/ra (prompt ≤ 100k token).
//  • Chặn cứng cuối cùng vẫn là hạn mức chi tiêu đặt trong tài khoản Anthropic (Giang tự đặt).
const GATE_NAME = 'ai-gate-us-1';
// ---------- DỰNG CHUYÊN NGHIỆP: sổ địa chỉ máy dựng + mã khách ----------
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function hmac(secret, msg) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  return b64u(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(msg)));
}
const same = (a, b) => { a = String(a); b = String(b); if (a.length !== b.length) return false; let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i); return x === 0; };
const proReg = env => env.AI_GATE.get(env.AI_GATE.idFromName('pro-registry'), {locationHint: 'apac'});
// yêu cầu từ máy dựng (ký bằng PRO_SECRET = XUONG_SECRET): VPS gửi chép lời / AI nhìn cho NHIỀU khách trên cùng 1 IP → không áp giới hạn theo IP
async function fromXuong(req, env, path) {
  const ts = +req.headers.get('x-pro-ts') || 0, sg = req.headers.get('x-pro-sign');
  if (!env.PRO_SECRET || env.PRO_OFF === 'on' || !sg || Math.abs(Date.now() / 1000 - ts) > 300) return false;
  return same(sg, await hmac(env.PRO_SECRET, ts + '\n' + path));
}

async function pro(req, url, env) {
  if (env.PRO_OFF === 'on' || !env.PRO_SECRET || !env.AI_GATE) return json({on: false, error: 'Dựng chuyên nghiệp chưa bật'}, url.pathname === '/api/pro/info' ? 200 : 503);
  const ip = req.headers.get('cf-connecting-ip') || 'x';
  if (url.pathname === '/api/pro/register' && req.method === 'POST') {
    const ts = +req.headers.get('x-pro-ts') || 0, b = await req.json();
    if (Math.abs(Date.now() / 1000 - ts) > 300 || !/^https:\/\/[\w.-]+(:\d+)?$/.test(b.url || '')) return json({error: 'Sai thời gian / địa chỉ'}, 400);
    if (!same(req.headers.get('x-pro-sign'), await hmac(env.PRO_SECRET, ts + '\n' + b.url))) return json({error: 'Sai chữ ký máy dựng'}, 401);
    await proReg(env).fetch('https://gate.internal/pro/set', {method: 'POST', body: JSON.stringify({url: b.url, at: Date.now(), queue: b.queue || null, ver: String(b.ver || '').slice(0, 20)})});
    return json({ok: true});
  }
  if (url.pathname === '/api/pro/info') {
    const r = await (await proReg(env).fetch('https://gate.internal/pro/get')).json();
    const on = !!r.url && Date.now() - (r.at || 0) < 15 * 60e3;
    return json({on, url: on ? r.url : null, at: r.at || null, queue: on ? r.queue : null});
  }
  if (url.pathname === '/api/pro/token' && req.method === 'POST') {
    if (env.STT_LIMIT) { const {success} = await env.STT_LIMIT.limit({key: 'p:' + ip}); if (!success) return json({error: 'Thử quá nhanh — đợi 1 phút'}, 429); }
    const code = String((await req.json()).code || '').trim();
    if (code.length < 4) return json({error: 'Mã mời không đúng'}, 403);
    let name = '', adm = false;
    if (env.PRO_ADMIN && same(code, env.PRO_ADMIN)) { name = 'admin'; adm = true; }
    else for (const it of String(env.PRO_CODES || '').split(',')) { const [n, c] = it.split(':').map(x => (x || '').trim()); if (c && same(code, c)) { name = n || 'khach'; break; } }
    if (!name) return json({error: 'Mã mời không đúng'}, 403);
    const exp = Math.floor(Date.now() / 1000) + 30 * 86400, u = adm ? 'admin' : 'k-' + (await hmac(env.PRO_SECRET, 'u:' + code)).slice(0, 12);
    const p = b64u(new TextEncoder().encode(JSON.stringify({u, n: name, exp, adm})));
    return json({token: p + '.' + (await hmac(env.PRO_SECRET, p)), name, exp, adm});
  }
  return json({error: 'Không có route này'}, 404);
}

export class AiGate {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }
  async fetch(req) {
    const url = new URL(req.url);
    const st = this.state.storage;
    // trạm chuyển tiếp ở Mỹ cho khoá CỦA KHÁCH (OpenAI / Anthropic / Gemini chặn điểm Cloudflare Hồng Kông) — bản 'relay-us-1', không ghi gì
    if (url.pathname === '/relay') {
      const b = await req.json();
      if (!relayOk(b.url)) return json({error: 'Địa chỉ không được phép'}, 400);
      const r = await fetch(b.url, {method: b.method || 'POST', headers: b.headers || {}, body: b.body ?? undefined});
      return new Response(r.body, {status: r.status, headers: {'content-type': r.headers.get('content-type') || 'application/json'}});
    }
    // sổ địa chỉ máy dựng (bản 'pro-registry', không dính sổ hạn mức Claude)
    if (url.pathname === '/pro/set') { await st.put('pro', await req.json()); return json({ok: true}); }
    if (url.pathname === '/pro/get') return json((await st.get('pro')) || {});
    const today = new Date().toISOString().slice(0, 10);
    let day = (await st.get('day')) || {d: today, usd: 0, n: 0};
    if (day.d !== today) {
      await st.deleteAll(); // sang ngày mới: xoá sổ ngày cũ (cả số lượt từng IP)
      day = {d: today, usd: 0, n: 0};
    }
    if (url.pathname === '/usage') return json({...day, limitUsd: +this.env.AI_DAY_USD || 1});
    const body = await req.json();
    const ipKey = 'ip:' + (body.ip || 'x');
    const ipN = (await st.get(ipKey)) || 0;
    if (day.usd >= (+this.env.AI_DAY_USD || 1)) return json({error: 'Hết hạn mức Claude hôm nay'});
    if (ipN >= (+this.env.AI_IP_DAY || 40)) return json({error: 'Máy này đã dùng hết lượt Claude hôm nay'});
    // giữ chỗ trước khi gọi (các yêu cầu chạy song song không vượt lượt)
    await st.put(ipKey, ipN + 1);
    day.n++;
    await st.put('day', day);
    const out = await callClaude(this.env, body);
    const u = out.usage || {};
    const big = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) > 100000;
    const pin = +this.env.AI_PRICE_IN || (big ? 0.5 : 0.1);
    const pout = +this.env.AI_PRICE_OUT || (big ? 2.5 : 0.5);
    const cost = ((u.input_tokens || 0) * pin + (u.cache_creation_input_tokens || 0) * pin * 1.25 + (u.cache_read_input_tokens || 0) * pin * 0.1 + (u.output_tokens || 0) * pout) / 1e6;
    const now = (await st.get('day')) || day;
    now.usd = +(now.usd + cost).toFixed(6);
    await st.put('day', now);
    return json({...out, cost});
  }
}

// ---------- Kho cảnh / ảnh Pixabay (key giữ ở máy chủ, KHÔNG gửi về máy khách) ----------
// Luật Pixabay (pixabay.com/api/docs, đọc 2/11): kết quả phải lưu đệm 24 giờ; ảnh phải tải về (không nhúng link lâu dài);
// hiện “nguồn Pixabay” chỗ có kết quả; 100 lượt/60 giây cho mỗi key; cấm tải hàng loạt tự động.
async function stockSearch(url, env) {
  const q = (url.searchParams.get('q') || '').trim().slice(0, 60);
  const type = url.searchParams.get('type') === 'image' ? 'image' : 'video';
  const orient = ['vertical', 'horizontal'].includes(url.searchParams.get('orient')) ? url.searchParams.get('orient') : 'all';
  const page = Math.max(1, Math.min(5, +url.searchParams.get('page') || 1));
  if (!q) return json({items: []});
  const lang = /[^\x00-\x7f]/.test(q) ? 'vi' : 'en';
  const cacheKey = new Request(`https://stock-cache.dung-video-ai/${type}?q=${encodeURIComponent(q.toLowerCase())}&o=${orient}&p=${page}&l=${lang}`);
  const cache = caches.default;
  const hit = await cache.match(cacheKey).catch(() => null);
  if (hit) return hit;
  const api = new URL(type === 'image' ? 'https://pixabay.com/api/' : 'https://pixabay.com/api/videos/');
  // Pixabay dùng CHUNG 1 key cho ảnh và video; nếu Giang đặt riêng key video thì dùng PIXABAY_VIDEO_KEY cho video
  const key = type === 'video' ? env.PIXABAY_VIDEO_KEY || env.PIXABAY_KEY : env.PIXABAY_KEY || env.PIXABAY_VIDEO_KEY;
  api.searchParams.set('key', key);
  api.searchParams.set('q', q);
  api.searchParams.set('lang', lang);
  api.searchParams.set('safesearch', 'true');
  api.searchParams.set('per_page', '24');
  api.searchParams.set('page', String(page));
  if (type === 'image') {
    api.searchParams.set('image_type', 'photo');
    if (orient !== 'all') api.searchParams.set('orientation', orient);
  }
  // Pixabay thỉnh thoảng trả 429 dù mình gọi rất ít (máy chủ Cloudflare dùng chung địa chỉ IP với nhiều người) → thử lại 2 lần
  let r = null;
  for (let i = 0; i < 3; i++) {
    r = await fetch(api.toString(), {headers: {'user-agent': 'DungVideoAI/1.0 (+https://dung-video-ai.truonggiang2511a.workers.dev)', accept: 'application/json'}});
    if (r.status !== 429) break;
    await new Promise((res) => setTimeout(res, 900 * (i + 1)));
  }
  if (r.status === 429) return json({error: 'Kho Pixabay đang bận — thử lại sau ít phút', limit: r.headers.get('x-ratelimit-remaining'), server: r.headers.get('server'), body: (await r.text()).slice(0, 80)}, 429);
  if (!r.ok) return json({error: 'Pixabay lỗi ' + r.status + ': ' + (await r.text()).slice(0, 120)}, 502);
  const d = await r.json();
  const items = (d.hits || []).map((h) =>
    type === 'image'
      ? {id: h.id, type: 'image', page: h.pageURL, user: h.user, tags: h.tags, thumb: h.previewURL, view: h.webformatURL, url: h.largeImageURL, w: h.imageWidth, h: h.imageHeight}
      : (() => {
          const v = h.videos || {};
          // bản nhỏ ≤ 15 MB cho điện thoại tải nhanh (bản “small” có khi 1080p nặng 50 MB → lấy “tiny”)
          const cands = [v.small, v.tiny, v.medium].filter((x) => x?.url);
          const pick = cands.find((x) => !x.size || x.size <= 15e6) || cands.sort((a, b) => a.size - b.size)[0];
          return pick?.url ? {id: h.id, type: 'video', page: h.pageURL, user: h.user, tags: h.tags, dur: h.duration, thumb: (v.tiny || pick).thumbnail || '', url: pick.url, w: pick.width, h: pick.height, size: pick.size} : null;
        })(),
  ).filter(Boolean);
  const res = new Response(JSON.stringify({items, total: d.totalHits || 0, source: 'Pixabay'}), {headers: {'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=86400'}});
  await cache.put(cacheKey, res.clone()).catch(() => {});
  return res;
}
async function stockFile(url) {
  let u;
  try {
    u = new URL(url.searchParams.get('u') || '');
  } catch (e) {
    return json({error: 'Link không hợp lệ'}, 400);
  }
  if (u.protocol !== 'https:' || !/(^|\.)pixabay\.com$/.test(u.hostname)) return json({error: 'Chỉ tải được file của Pixabay'}, 400);
  const r = await fetch(u.toString(), {cf: {cacheTtl: 86400, cacheEverything: true}});
  if (!r.ok) return json({error: 'Không tải được file (' + r.status + ')'}, 502);
  const len = +(r.headers.get('content-length') || 0);
  if (len > 80 * 1024 * 1024) return json({error: 'File quá lớn'}, 413);
  const h = {'content-type': r.headers.get('content-type') || 'application/octet-stream', 'cache-control': 'private, max-age=86400'};
  if (len) h['content-length'] = String(len);
  return new Response(r.body, {headers: h});
}

// ---------- TẠO BẰNG AI BẰNG KHOÁ CỦA KHÁCH (9/12, Giang chốt: khách tự dán khoá bằng /connect) ----------
// Khoá nằm trên máy khách (localStorage), gửi kèm từng lần gọi qua header x-user-key; máy chủ CHỈ chuyển tiếp, KHÔNG lưu, KHÔNG ghi log.
//  POST /api/gen/submit  {prov:'fal'|'openai', model, input}  → fal: {id, status_url, response_url} (hàng đợi) · openai ảnh: {state:'done', b64, mime}
//  POST /api/gen/poll    {status_url, response_url}           → {state:'IN_QUEUE'|'IN_PROGRESS', pos} | {state:'done', urls:[…]} | {state:'error', error}
//  GET  /api/gen-file?u=<link fal>                            → tải hộ file kết quả (chỉ máy chủ của fal) để app lưu vào máy khách
//  GET  /api/key-check?p=fal|openai|anthropic|gemini           → {ok, error}
// Tắt khẩn cấp: GEN_OFF = "on". Giới hạn chung STT_LIMIT khoá g:<ip>.
const FAL_Q = 'https://queue.fal.run/';
const RELAY_HOSTS = ['api.openai.com', 'api.anthropic.com', 'generativelanguage.googleapis.com'];
function relayOk(u) {
  try {
    const x = new URL(u);
    return x.protocol === 'https:' && RELAY_HOSTS.includes(x.hostname);
  } catch (e) {
    return false;
  }
}
// gọi API của OpenAI / Anthropic / Gemini qua trạm Mỹ (Durable Object) — mạng Việt Nam hay đi qua Hồng Kông bị các hãng chặn
async function relayFetch(env, u, init) {
  if (!env.AI_GATE) return fetch(u, init);
  const stub = env.AI_GATE.get(env.AI_GATE.idFromName('relay-us-1'), {locationHint: 'enam'});
  return stub.fetch('https://gate.internal/relay', {method: 'POST', body: JSON.stringify({url: u, method: init.method || 'GET', headers: init.headers || {}, body: init.body ?? null})});
}
const errMsg = (j, st) => {
  const d = j?.error?.message || j?.error || j?.detail || j?.message;
  const t = Array.isArray(d) ? d.map((x) => x.msg || JSON.stringify(x)).join('; ') : typeof d === 'object' && d ? JSON.stringify(d) : d;
  return String(t || 'lỗi ' + st).slice(0, 300);
};
// chỉ chuyển các trường đầu vào quen thuộc của model fal (không cho gửi tuỳ ý)
const FAL_FIELDS = {prompt: 'str', negative_prompt: 'str', duration: 'any', aspect_ratio: 'str', resolution: 'str', image_url: 'img', end_image_url: 'img', generate_audio: 'bool', num_images: 'num', output_format: 'str', prompt_expansion_mode: 'str', enable_safety_checker: 'bool'};
function falInput(inp) {
  const o = {};
  for (const [k, t] of Object.entries(FAL_FIELDS)) {
    const v = inp?.[k];
    if (v === undefined || v === null || v === '') continue;
    if (t === 'str') o[k] = String(v).slice(0, 2500);
    else if (t === 'num') o[k] = Math.max(1, Math.min(4, +v || 1));
    else if (t === 'bool') o[k] = !!v;
    else if (t === 'any') o[k] = typeof v === 'number' ? v : String(v).slice(0, 8);
    else if (t === 'img') {
      const s = String(v);
      if (/^data:image\/(jpeg|png|webp);base64,/.test(s) ? s.length < 6e6 : /^https:\/\//.test(s)) o[k] = s;
    }
  }
  return o;
}
const isFalFile = (u) => u.protocol === 'https:' && (u.hostname === 'fal.media' || u.hostname.endsWith('.fal.media') || (u.hostname === 'storage.googleapis.com' && u.pathname.startsWith('/falserverless/')));
const OPENAI_SIZES = ['1024x1536', '1536x1024', '1024x1024', '1024x1280', '1280x1024'];
async function gen(req, url, env) {
  if (env.GEN_OFF === 'on') return json({error: 'Tạo bằng AI đang tạm tắt'}, 503);
  if (env.STT_LIMIT && url.pathname !== '/api/gen/poll') {
    const {success} = await env.STT_LIMIT.limit({key: 'g:' + (req.headers.get('cf-connecting-ip') || 'x')});
    if (!success) return json({error: 'Gửi quá nhanh — thử lại sau 1 phút'}, 429);
  }
  if (url.pathname === '/api/gen-file') {
    let u;
    try {
      u = new URL(url.searchParams.get('u') || '');
    } catch (e) {
      return json({error: 'Link không hợp lệ'}, 400);
    }
    if (!isFalFile(u)) return json({error: 'Chỉ tải được file kết quả của fal.ai'}, 400);
    const r = await fetch(u.toString());
    if (!r.ok) return json({error: 'Không tải được file (' + r.status + ')'}, 502);
    const len = +(r.headers.get('content-length') || 0);
    if (len > 150 * 1024 * 1024) return json({error: 'File quá lớn'}, 413);
    const h = {'content-type': r.headers.get('content-type') || 'application/octet-stream', 'cache-control': 'private, max-age=3600'};
    if (len) h['content-length'] = String(len);
    return new Response(r.body, {headers: h});
  }
  const key = (req.headers.get('x-user-key') || '').trim();
  if (!key || key.length > 300) return json({error: 'Chưa có khoá API — gõ /connect trong ô chat để dán khoá'}, 401);
  if (url.pathname === '/api/key-check') {
    const p = url.searchParams.get('p');
    let r;
    if (p === 'fal') r = await fetch(FAL_Q + 'fal-ai/nano-banana-2/requests/00000000-0000-0000-0000-000000000000/status', {headers: {authorization: 'Key ' + key}});
    else if (p === 'openai') r = await relayFetch(env, 'https://api.openai.com/v1/models', {headers: {authorization: 'Bearer ' + key}});
    else if (p === 'anthropic') r = await relayFetch(env, 'https://api.anthropic.com/v1/models', {headers: {'x-api-key': key, 'anthropic-version': '2023-06-01'}});
    else if (p === 'gemini') r = await relayFetch(env, 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', {headers: {'x-goog-api-key': key}});
    else return json({error: 'Không biết hãng này'}, 400);
    // fal: khoá đúng → 404 (mã yêu cầu giả không có); khoá sai → 401/403
    const ok = p === 'fal' ? ![401, 403].includes(r.status) && r.status < 500 : r.ok;
    const j = ok ? null : await r.json().catch(() => ({}));
    return json({ok, error: ok ? undefined : r.status === 401 || r.status === 403 ? 'Khoá không đúng hoặc đã bị thu hồi' : errMsg(j, r.status)});
  }
  if (req.method !== 'POST') return json({error: 'Sai cách gọi'}, 405);
  const b = await req.json();
  if (url.pathname === '/api/gen/submit') {
    if (b.prov === 'openai') {
      const size = OPENAI_SIZES.includes(b.input?.size) ? b.input.size : '1024x1536';
      // nền trong suốt (ảnh minh hoạ dán lên video, assets.js) → PNG; ảnh cảnh phụ → JPEG
      const clear = b.input?.background === 'transparent';
      const body = {model: /^[\w.-]{3,60}$/.test(b.model || '') ? b.model : 'gpt-image-2', prompt: String(b.input?.prompt || '').slice(0, 4000), size, quality: ['low', 'medium', 'high'].includes(b.input?.quality) ? b.input.quality : 'medium', n: 1, ...(clear ? {background: 'transparent', output_format: 'png'} : {output_format: 'jpeg', output_compression: 90})};
      const r = await relayFetch(env, 'https://api.openai.com/v1/images/generations', {method: 'POST', headers: {authorization: 'Bearer ' + key, 'content-type': 'application/json'}, body: JSON.stringify(body)});
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return json({state: 'error', error: 'OpenAI: ' + errMsg(j, r.status)}, r.status === 401 ? 401 : 502);
      const b64 = j.data?.[0]?.b64_json;
      if (!b64) return json({state: 'error', error: 'OpenAI không trả ảnh'}, 502);
      return json({state: 'done', b64, mime: clear ? 'image/png' : 'image/jpeg'});
    }
    if (b.prov !== 'fal') return json({error: 'Không biết hãng này'}, 400);
    const model = String(b.model || '');
    if (!/^[a-z0-9-]+\/[a-z0-9._\/-]{2,120}$/i.test(model) || model.includes('..')) return json({error: 'Mã model không hợp lệ'}, 400);
    const input = falInput(b.input);
    if (!input.prompt && !input.image_url) return json({error: 'Thiếu mô tả'}, 400);
    const r = await fetch(FAL_Q + model, {method: 'POST', headers: {authorization: 'Key ' + key, 'content-type': 'application/json'}, body: JSON.stringify(input)});
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.request_id) return json({state: 'error', error: 'fal.ai: ' + errMsg(j, r.status)}, r.status === 401 || r.status === 403 ? 401 : 502);
    return json({state: j.status || 'IN_QUEUE', id: j.request_id, status_url: j.status_url, response_url: j.response_url, pos: j.queue_position ?? null});
  }
  if (url.pathname === '/api/gen/poll') {
    const su = String(b.status_url || ''), ru = String(b.response_url || '');
    if (!su.startsWith(FAL_Q) || !ru.startsWith(FAL_Q)) return json({error: 'Link hàng đợi không hợp lệ'}, 400);
    const auth = {authorization: 'Key ' + key};
    const r = await fetch(su, {headers: auth});
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 || r.status === 403) return json({state: 'error', error: 'Khoá fal.ai không đúng'}, 401);
    if (!r.ok && r.status !== 202) return json({state: 'error', error: 'fal.ai: ' + errMsg(j, r.status)});
    if (j.status !== 'COMPLETED') return json({state: j.status || 'IN_QUEUE', pos: j.queue_position ?? null});
    if (j.error) return json({state: 'error', error: 'fal.ai: ' + String(j.error).slice(0, 300)});
    const rr = await fetch(ru, {headers: auth});
    const o = await rr.json().catch(() => ({}));
    if (!rr.ok) return json({state: 'error', error: 'fal.ai: ' + errMsg(o, rr.status)});
    const urls = [o.video?.url, o.image?.url, ...(Array.isArray(o.images) ? o.images.map((x) => x?.url) : []), ...(Array.isArray(o.videos) ? o.videos.map((x) => x?.url) : [])].filter((x) => typeof x === 'string' && x);
    if (!urls.length) return json({state: 'error', error: 'fal.ai không trả file nào'});
    return json({state: 'done', urls: urls.slice(0, 4)});
  }
  return json({error: 'Không có route này'}, 404);
}
