// Chạy CHÍNH worker.js trên máy (Node) với fal.ai / OpenAI GIẢ — kiểm route /api/gen/*, /api/key-check, /api/ai bằng khoá khách.
// node test/gen-server.mjs 8792   → http://localhost:8792   (file kết quả giả: /home/claude/testmedia/gen-ai/ai.mp4, ai.jpg)
// GET /api/_log → các lần worker gọi ra ngoài (kiểm khoá có được gửi đúng hãng, máy chủ không gọi đi đâu khác)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import worker from '../worker.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'site');
const M = process.env.GEN_MEDIA || '/home/claude/testmedia/gen-ai/';
const port = +(process.argv[2] || 8792);
const FAL_KEY = '11111111-2222-3333-4444-555555555555:0123456789abcdef0123456789abcdef';
const OAI_KEY = 'sk-proj-test0123456789abcdefghij';
const TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.woff2': 'font/woff2', '.png': 'image/png', '.jpg': 'image/jpeg', '.mp4': 'video/mp4', '.wav': 'audio/wav'};
const log = [];
const jobs = new Map();
const J = (o, s = 200) => new Response(JSON.stringify(o), {status: s, headers: {'content-type': 'application/json'}});
const realFetch = globalThis.fetch;
// AI GIẢ cho mode 'make' (tạo tài nguyên, assets.js) + chat khi skill Tạo tài nguyên bật — dùng chung cho AI của app (env.AI) và OpenAI chat của khách
const ICON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9v12h14V9"/><rect x="10" y="14" width="4" height="7"/></svg>';
const ILLUS_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><ellipse cx="100" cy="178" rx="70" ry="10" fill="#3a3a3a" opacity="0.4"/><rect x="45" y="90" width="110" height="85" fill="#ffd27a"/><polygon points="35,95 100,35 165,95" fill="#e8453c"/><rect x="88" y="125" width="26" height="50" fill="#7a4a2a"/><rect x="58" y="108" width="22" height="22" fill="#5fc8ff" stroke="#ffffff" stroke-width="3"/><rect x="122" y="108" width="22" height="22" fill="#5fc8ff" stroke="#ffffff" stroke-width="3"/><circle cx="165" cy="140" r="22" fill="#2ad46a"/><rect x="162" y="155" width="6" height="22" fill="#7a4a2a"/></svg>';
// SVG ĐỘC: app phải lọc sạch (script, on*, href javascript:, foreignObject, style url, image)
const EVIL_SVG = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 200 200" onload="alert(1)"><script>alert(2)</script><style>rect{fill:url(http://evil/x)}</style><a href="javascript:alert(3)"><rect x="10" y="10" width="80" height="80" fill="#ff0000"/></a><circle cx="140" cy="60" r="40" fill="#00aa00" onclick="alert(4)" style="fill:url(javascript:alert(5))"/><foreignObject width="100" height="100"><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject><image href="http://evil/x.png" width="10" height="10"/><path d="M20 150 L180 150 L100 190 Z" fill="javascript:alert(6)"/><use xlink:href="#x"/></svg>';
function fakeAi(system, user) {
  if (system.includes('Bạn vẽ ICON')) return {name: 'Ngôi nhà', label: 'ngôi nhà', svg: ICON_SVG};
  if (system.includes('HÌNH MINH HOẠ PHẲNG')) return /độc|ĐỘC/.test(user) ? {name: 'Hình độc', label: 'hình độc', svg: EVIL_SVG} : {name: 'Ngôi nhà mái đỏ', label: 'nhà mái đỏ', svg: ILLUS_SVG, colors: ['#ffd27a', '#e8453c']};
  if (system.includes('thiết kế chữ')) return {name: 'Giảm sốc', lead: 'chỉ hôm nay', main: 'GIẢM 50%', sign: 'số lượng có hạn', font: 'bungee400', style: 'neon', motion: 'stamp', color: '#ff2a2a', size: 1.1, y: 0.22, icon: 'fire'};
  if (system.includes('TẠO TÀI NGUYÊN')) {
    const q = (user.match(/Khách nhờ: "([^"]*)"/) || [])[1] || '';
    const kind = /chữ/.test(q) ? 'text' : /hình/.test(q) ? 'illus' : 'icon';
    const color = /cam/.test(q) ? '#ff8a1f' : undefined;
    return {note: 'tạo', reply: 'Mình đã tạo ' + (kind === 'icon' ? 'icon' : kind === 'text' ? 'chữ mẫu' : 'hình') + ' theo yêu cầu.', ops: [{op: 'make', kind, prompt: q.replace(/tạo|icon|màu cam/g, '').trim() || 'ngôi nhà', color, start: 2, dur: 3}]};
  }
  return null;
}
const AI_LOG = [];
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
      log.push(['openai-image', b.model, b.size, b.quality, b.background || '', b.output_format || '']);
      return J({data: [{b64_json: fs.readFileSync(M + (b.background === 'transparent' ? 'ai.png' : 'ai.jpg')).toString('base64')}]});
    }
    if (u.pathname === '/v1/chat/completions') {
      const b = await req.json();
      log.push(['openai-chat', b.model, b.messages?.[1]?.content?.slice(0, 60)]);
      const fk = fakeAi(b.messages?.[0]?.content || '', b.messages?.[1]?.content || '');
      if (fk) return J({choices: [{message: {content: JSON.stringify(fk)}}]});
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
// AI của app GIẢ (Workers AI) — bật bằng APP_AI=1 để thử đường không có khoá khách
const env = {ASSETS: {fetch: async () => new Response('x')}};
if (process.env.APP_AI)
  env.AI = {
    async run(model, inp) {
      const sys = inp.messages?.[0]?.content || '';
      const usr = inp.messages?.[1]?.content || '';
      AI_LOG.push([model, sys.slice(0, 40), usr.slice(0, 80)]);
      log.push(['app-ai', model, usr.slice(0, 60)]);
      return {response: fakeAi(sys, usr) || {note: '', reply: 'Chưa hiểu', ops: []}};
    },
  };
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
