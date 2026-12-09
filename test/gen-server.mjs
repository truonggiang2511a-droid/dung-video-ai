// Chạy CHÍNH worker.js trên máy (Node) với fal.ai / OpenAI GIẢ — kiểm route /api/gen/*, /api/key-check, /api/ai bằng khoá khách.
// node test/gen-server.mjs 8792   → http://localhost:8792   (file kết quả giả: /home/claude/testmedia/gen-ai/ai.mp4, ai.jpg)
// GET /api/_log → các lần worker gọi ra ngoài (kiểm khoá có được gửi đúng hãng, máy chủ không gọi đi đâu khác)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import worker from '../worker.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'site');
const M = '/home/claude/testmedia/gen-ai/';
const port = +(process.argv[2] || 8792);
const FAL_KEY = '11111111-2222-3333-4444-555555555555:0123456789abcdef0123456789abcdef';
const OAI_KEY = 'sk-proj-test0123456789abcdefghij';
const TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.woff2': 'font/woff2', '.png': 'image/png', '.jpg': 'image/jpeg', '.mp4': 'video/mp4', '.wav': 'audio/wav'};
const log = [];
const jobs = new Map();
const J = (o, s = 200) => new Response(JSON.stringify(o), {status: s, headers: {'content-type': 'application/json'}});
const realFetch = globalThis.fetch;
// mạng ngoài GIẢ (worker gọi ra)
globalThis.fetch = async (input, init = {}) => {
  const req = new Request(input, init);
  const u = new URL(req.url);
  const auth = req.headers.get('authorization') || req.headers.get('x-api-key') || req.headers.get('x-goog-api-key') || '';
  log.push([req.method, u.hostname + u.pathname, auth ? auth.slice(0, 12) + '…' : '']);
  if (u.hostname === 'queue.fal.run') {
    if (auth !== 'Key ' + FAL_KEY) return J({detail: 'Invalid key'}, 401);
    const m = u.pathname.match(/^\/(.+?)\/requests\/([\w-]+)(\/status)?$/);
    if (m) {
      const j = jobs.get(m[2]);
      if (!j) return J({status: 'NOT_FOUND'}, 404);
      if (m[3]) {
        j.n++;
        return J(j.n < 2 ? {status: 'IN_QUEUE', queue_position: 1} : j.n < 3 ? {status: 'IN_PROGRESS'} : {status: 'COMPLETED'}, j.n < 3 ? 202 : 200);
      }
      return J(j.video ? {video: {url: 'https://v3b.fal.media/files/test/ai.mp4'}} : {images: [{url: 'https://v3b.fal.media/files/test/ai.jpg'}]});
    }
    const body = await req.json();
    const id = 'req-' + (jobs.size + 1);
    const model = u.pathname.slice(1);
    jobs.set(id, {n: 0, video: /video|veo/.test(model), body, model});
    log.push(['fal-input', model, Object.keys(body).join(','), body.image_url ? 'image:' + body.image_url.slice(0, 22) : '', body.duration ?? '', body.aspect_ratio ?? '']);
    const base = 'https://queue.fal.run/' + model + '/requests/' + id;
    return J({status: 'IN_QUEUE', request_id: id, response_url: base, status_url: base + '/status', queue_position: 2});
  }
  if (u.hostname.endsWith('fal.media')) {
    const f = path.join(M, path.basename(u.pathname));
    return new Response(fs.readFileSync(f), {headers: {'content-type': TYPES[path.extname(f)], 'content-length': String(fs.statSync(f).size)}});
  }
  if (u.hostname === 'api.openai.com') {
    if (auth !== 'Bearer ' + OAI_KEY) return J({error: {message: 'Incorrect API key provided'}}, 401);
    if (u.pathname === '/v1/models') return J({data: [{id: 'gpt-image-2'}]});
    if (u.pathname === '/v1/images/generations') {
      const b = await req.json();
      log.push(['openai-image', b.model, b.size, b.quality]);
      return J({data: [{b64_json: fs.readFileSync(M + 'ai.jpg').toString('base64')}]});
    }
    if (u.pathname === '/v1/chat/completions') {
      const b = await req.json();
      log.push(['openai-chat', b.model, b.messages?.[1]?.content?.slice(0, 60)]);
      const scripted = brainReply(b.messages?.[0]?.content || '', b.messages?.[1]?.content || '');
      if (scripted) return J({choices: [{message: {content: JSON.stringify(scripted)}}]});
      const ops = [
        {op: 'find', kind: 'emoji', q: 'ngôi nhà', start: 3, dur: 2.5},
        {op: 'gen', kind: 'video', prompt: 'Aerial night city skyline, light trails, slow camera pan', dur: 4, start: 6},
      ];
      return J({choices: [{message: {content: JSON.stringify({note: 'thêm hình + đề xuất cảnh', reply: 'Mình đã thêm hình ngôi nhà từ kho và đề xuất tạo cảnh thành phố về đêm.', ops})}}]});
    }
  }
  return J({error: 'mạng ngoài bị chặn trong kiểm thử: ' + u.hostname}, 599);
};
// GIẢ AI cho BỘ NÃO APP (test/brain.cjs): trả op "app" / câu trả lời theo câu khách nhắn — đọc project + project.app thật app gửi lên
function brainReply(sys, user) {
  if (!user.startsWith('Chế độ: edit')) return user.startsWith('Lời người nói') ? {items: []} : null;
  const q = (user.match(/Khách nhờ: "([\s\S]*?)"\n/) || [])[1] || '';
  let proj = {};
  try {
    proj = JSON.parse(user.slice(user.indexOf('Dự án:\n') + 7));
  } catch (e) {}
  const app = proj.app || {};
  log.push(['brain', q, 'app:' + !!proj.app, 'rules:' + sys.includes('"op":"app"'), 'skill:' + (sys.match(/SKILL ĐANG BẬT: ([^.]+)/) || [])[1]]);
  const R = (reply, ops = []) => ({note: 'giả', reply, ops});
  if (/mở giúp mình phần âm thanh/.test(q)) return R('Mình mở Kho › Âm thanh cho bạn.', [{op: 'app', do: 'open', pane: 'media', tab: 'sfx'}]);
  if (/video hình vuông/.test(q)) return R('Đã đổi sang khổ vuông 1:1.', [{op: 'app', do: 'format', key: '1:1'}]);
  if (/video này nói về món ăn/.test(q)) return R('Đổi thể loại sang Ẩm thực.', [{op: 'app', do: 'genre', key: 'amthuc'}]);
  if (/cho mình xem đoạn giây 5/.test(q)) return R('Tua tới 0:05 và phát.', [{op: 'app', do: 'seek', t: 5}, {op: 'app', do: 'play'}]);
  if (/mình muốn tải video về máy/.test(q)) return R('Mình mở hộp Xuất video, bạn bấm Bắt đầu xuất nhé.', [{op: 'app', do: 'export'}]);
  if (/làm lại toàn bộ video/.test(q)) return R('Mình sẽ dựng lại từ đầu — bạn xác nhận nhé.', [{op: 'app', do: 'auto'}]);
  if (/ok duyệt đi/.test(q)) return R('Bạn xác nhận duyệt nhé.', [{op: 'app', do: 'approve'}]);
  if (/bật cái chỉnh màu/.test(q)) return R('Đã gọi skill Chỉnh màu.', [{op: 'app', do: 'skill', key: 'mau'}]);
  if (/mình muốn tạo cảnh hoàng hôn/.test(q)) return R('Mở Tạo bằng AI với mô tả điền sẵn.', [{op: 'app', do: 'gen', kind: 'video', prompt: 'Golden sunset over the sea, slow aerial camera', dur: 5}]);
  if (/có mấy cảnh phụ/.test(q)) return R(`Video dài ${proj.duration} giây, có ${proj.broll?.length ?? 0} cú cảnh phụ. Skill đang bật: ${app.skill || 'không'}; trợ lý: ${app.keys?.chat}; ${app.approved ? 'đã duyệt' : 'chưa duyệt'}.`);
  if (/skill nào chỉnh màu/.test(q)) {
    const k = (app.skills || []).find((x) => x.key === 'mau');
    return R(`Dùng skill ${k?.name} — gõ ${k?.cmd} trong ô chat.`);
  }
  if (/video hơi tối/.test(q)) {
    if (/CHỈNH MÀU/.test(sys)) return R('Skill Chỉnh màu: mình tăng sáng nhẹ, mở vùng tối.', [{op: 'grade', set: {exposure: 0.12, shadows: 0.15}, say: 'sáng hơn'}, {op: 'look', set: {filter: 'bright', amt: 0.4}}]);
    return R('Mình dùng skill Chỉnh màu cho việc này.', [{op: 'app', do: 'skill', key: 'mau', auto: true}]);
  }
  if (/phụ đề to hơn chút/.test(q))
    return R('Mình dùng skill Phụ đề: phụ đề to hơn.', [{op: 'app', do: 'skill', key: 'phude', auto: true}, {op: 'subs', set: {on: true, size: 1.2}}, {op: 'add', list: 'texts', item: {start: 1, dur: 3, main: 'NGOÀI PHẠM VI'}}]);
  return null;
}
const env = {ASSETS: {fetch: async () => new Response('x')}};
http
  .createServer(async (req, res) => {
    const u = new URL(req.url, 'http://localhost:' + port);
    if (u.pathname === '/api/_log') {
      res.writeHead(200, {'content-type': 'application/json'});
      return res.end(JSON.stringify(log));
    }
    if (u.pathname.startsWith('/api/')) {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const r = await worker.fetch(new Request(u, {method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks)}), env);
      res.writeHead(r.status, Object.fromEntries(r.headers));
      return res.end(Buffer.from(await r.arrayBuffer()));
    }
    let fp = path.join(ROOT, decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname));
    if (!fp.startsWith(ROOT) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) fp = path.join(ROOT, 'index.html');
    res.writeHead(200, {'content-type': TYPES[path.extname(fp)] || 'application/octet-stream'});
    fs.createReadStream(fp).pipe(res);
  })
  .listen(port, () => console.log('gen-server on', port));
export {realFetch};
