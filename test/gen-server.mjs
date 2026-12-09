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
      const ops = [
        {op: 'find', kind: 'emoji', q: 'ngôi nhà', start: 3, dur: 2.5},
        {op: 'gen', kind: 'video', prompt: 'Aerial night city skyline, light trails, slow camera pan', dur: 4, start: 6},
      ];
      return J({choices: [{message: {content: JSON.stringify({note: 'thêm hình + đề xuất cảnh', reply: 'Mình đã thêm hình ngôi nhà từ kho và đề xuất tạo cảnh thành phố về đêm.', ops})}}]});
    }
  }
  return J({error: 'mạng ngoài bị chặn trong kiểm thử: ' + u.hostname}, 599);
};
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
