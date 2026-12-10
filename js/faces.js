// CHỮ NÉ MẶT NGƯỜI NÓI (chuyển từ máy dựng HyperFrames, lib/faces.mjs). Mô hình YuNet (public/yunet.onnx, MIT) chạy ngay trên
// máy khách bằng onnxruntime-web — video không gửi đi đâu. Chỉ tìm mặt ở những lúc chữ / thẻ đang hiện (không quét cả video).
const S = 640; // YuNet bản này chỉ nhận đúng 640×640
const DECOR = new Set(['progress', 'sparkle', 'leak', 'confetti', 'rec']);

// giải mã đầu ra YuNet như FaceDetectorYN của OpenCV
export function decode(out, thr = 0.72) {
  const faces = [];
  for (const st of [8, 16, 32]) {
    const n = S / st, cls = out[`cls_${st}`].data, obj = out[`obj_${st}`].data, bb = out[`bbox_${st}`].data;
    for (let i = 0; i < n * n; i++) {
      const s = Math.sqrt(Math.min(1, Math.max(0, cls[i])) * Math.min(1, Math.max(0, obj[i])));
      if (s < thr) continue;
      const w = Math.exp(bb[i * 4 + 2]) * st, h = Math.exp(bb[i * 4 + 3]) * st;
      faces.push({x: ((i % n) + bb[i * 4]) * st - w / 2, y: (Math.floor(i / n) + bb[i * 4 + 1]) * st - h / 2, w, h, s});
    }
  }
  return faces;
}

const area = (a, b) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
export const coversFace = (box, faces) => faces.some((f) => area(box, f) > f.w * f.h * 0.04);

// tìm chỗ mới: thử các độ cao, lấy chỗ gần chỗ cũ nhất mà không che mặt, không đè khối khác, không ra ngoài vùng an toàn.
// boxAt(y) → {box, others}; trả về y hoặc null
export function pickY(old, faces, boxAt, H, bottom = 0.66) {
  let best = null;
  for (let i = 4; i <= 40; i++) {
    const y = i / 50;
    const {box, others} = boxAt(y);
    if (!box || box.y < H * 0.08 || box.y + box.h > H * bottom) continue;
    if (coversFace(box, faces) || others.some((o) => area(box, o) > box.w * box.h * 0.12)) continue;
    const d = Math.abs(box.y - old.y);
    if (!best || d < best.d) best = {y, d};
  }
  return best ? best.y : null;
}

let sessionP = null;
function session() {
  sessionP ||= (async () => {
    const ort = await import('onnxruntime-web/wasm');
    ort.env.wasm.wasmPaths = new URL('ort/', document.baseURI).href;
    ort.env.wasm.numThreads = 1;
    const model = new URL('yunet.onnx', document.baseURI).href;
    return {ort, s: await ort.InferenceSession.create(model)};
  })().catch((e) => {
    sessionP = null;
    throw e;
  });
  return sessionP;
}

const starts = (len) => (len <= S ? [0] : [...new Set([0, ...Array.from({length: Math.ceil((len - S) / (S * 0.75))}, (_, i) => Math.min(len - S, Math.round((i + 1) * S * 0.75)))])]);

// mặt to nhất trong canvas (chia ô 640×640 để mặt ở xa vẫn thấy)
async function biggestFace(g, cw, ch) {
  const {ort, s} = await session();
  const found = [];
  const inp = new Float32Array(3 * S * S);
  for (const y0 of starts(ch))
    for (const x0 of starts(cw)) {
      const d = g.getImageData(x0, y0, S, S).data;
      for (let i = 0; i < S * S; i++) {
        inp[i] = d[i * 4 + 2]; // B, G, R như OpenCV
        inp[S * S + i] = d[i * 4 + 1];
        inp[2 * S * S + i] = d[i * 4];
      }
      const res = await s.run({input: new ort.Tensor('float32', inp, [1, 3, S, S])});
      for (const f of decode(res)) found.push({...f, x: f.x + x0, y: f.y + y0});
    }
  return found.sort((a, b) => b.w * b.h - a.w * a.h)[0] || null;
}

// Dời chữ / thẻ / nút kết đang che mặt. Sửa thẳng y (và cỡ chữ khi hết chỗ) trong dự án; trả về số chỗ đã dời.
export async function avoidFaces(p, getBlob, {budgetMs = 45000} = {}) {
  if (!p.main) return 0;
  const [{drawFrame, drawCover, zoomAt, srcAt, duration, activeBrolls, W, H}, m] = await Promise.all([import('./render.js'), import('./engine.js')]);
  const t0 = Date.now();
  const src = p.sources[p.main.src];
  const input = new m.Input({source: new m.BlobSource(await getBlob(src.fileKey)), formats: m.ALL_FORMATS});
  const track = await input.getPrimaryVideoTrack();
  const cw = W <= H ? S : Math.round((S * W) / H);
  const ch = Math.round((cw * H) / W);
  const k = Math.max(cw / track.displayWidth, ch / track.displayHeight);
  const sink = new m.CanvasSink(track, {width: Math.round(track.displayWidth * k), height: Math.round(track.displayHeight * k), fit: 'fill', poolSize: 1});
  const view = document.createElement('canvas');
  view.width = cw;
  view.height = ch;
  const vg = view.getContext('2d', {willReadFrequently: true});

  const cache = new Map();
  const faceAt = async (T) => {
    if (activeBrolls(p, T).length) return null; // cảnh phụ che người nói
    const key = T.toFixed(1);
    if (cache.has(key)) return cache.get(key);
    const at = srcAt(p, T);
    const fr = at && (await sink.getCanvas(at.t));
    let face = null;
    if (fr) {
      const z = zoomAt(p, T);
      vg.setTransform(cw / W, 0, 0, ch / H, 0, 0);
      drawCover(vg, {img: fr.canvas, w: fr.canvas.width, h: fr.canvas.height}, z, 0, H * 0.12 * (z - 1));
      const f = await biggestFace(vg, cw, ch);
      if (f) face = {x: (f.x * W) / cw, y: (f.y * H) / ch, w: (f.w * W) / cw, h: (f.h * H) / ch};
    }
    cache.set(key, face);
    return face;
  };
  const facesIn = async (start, dur) => {
    const out = [];
    for (const q of [0.15, 0.5, 0.85]) {
      const f = await faceAt(start + dur * q);
      if (f) out.push(f);
    }
    return out;
  };

  // khung nháp chỉ để đo khung chữ thật (không vẽ video)
  const draft = document.createElement('canvas');
  draft.width = 270;
  draft.height = Math.round((270 * H) / W);
  const dg = draft.getContext('2d');
  dg.setTransform(draft.width / W, 0, 0, draft.height / H, 0, 0);
  const boxesAt = (T) => drawFrame(dg, p, T, {main: null, broll: {}}, {}) || [];

  let moved = 0;
  const items = [...(p.texts || []), ...(p.stickers || []).filter((s) => !s.attach && !DECOR.has(s.key))];
  for (const it of items) {
    if (Date.now() - t0 > budgetMs) break; // shortcut: máy quá chậm thì để nguyên phần còn lại
    const faces = await facesIn(it.start, it.dur);
    if (!faces.length) continue;
    const T = it.start + Math.min(1.1, it.dur * 0.55);
    const mine = new Set([it.id, ...(p.stickers || []).filter((s) => s.attach === it.id).map((s) => s.id)]);
    const read = () => {
      const bx = boxesAt(T);
      const decor = new Set((p.stickers || []).filter((s) => DECOR.has(s.key)).map((s) => s.id));
      return {box: bx.find((b) => b.id === it.id), others: bx.filter((b) => !mine.has(b.id) && !decor.has(b.id))};
    };
    const first = read();
    if (!first.box || !coversFace(first.box, faces)) continue;
    const old = {y: it.y, size: it.size};
    const boxAt = (y) => {
      it.y = y;
      return read();
    };
    let y = pickY(first.box, faces, boxAt, H);
    if (y === null) {
      it.size = (old.size || 1) * 0.8;
      y = pickY(first.box, faces, boxAt, H);
    }
    if (y === null) Object.assign(it, old); // hết chỗ → giữ như cũ
    else {
      it.y = y;
      moved++;
    }
  }

  const c = p.cta;
  if (c?.on) {
    const D = duration(p);
    const len = Math.min(D, c.len || 4);
    const faces = await facesIn(D - len, len);
    // nút kết cao 150 px, rộng tới 86 % khung (render.js drawCta)
    const boxOf = (y) => ({x: W * 0.07, y: H * y - 75, w: W * 0.86, h: 150});
    if (coversFace(boxOf(c.y ?? 0.66), faces)) {
      const y = pickY(boxOf(c.y ?? 0.66), faces, (v) => ({box: boxOf(v), others: []}), H, 0.8);
      if (y !== null) {
        c.y = y;
        moved++;
      }
    }
  }
  return moved;
}
