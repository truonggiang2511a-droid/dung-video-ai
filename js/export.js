// Xuất MP4 ngay trên máy khách: vẽ từng khung bằng render.js → mã hoá WebCodecs → ghép MP4 bằng Mediabunny + AAC WebAssembly.
// Máy không có bộ mã hoá video (iPhone quá cũ) → quay thời gian thực bằng MediaRecorder.
import {W, H, FPS, drawFrame, duration, srcAt, activeBrolls, segStarts, setFormat, brollTime, hasBehindAt} from './render.js';
import {sfxBuffer} from './sfx.js';
import {preloadStickers} from './library.js';
import {ensureProjectFonts} from './fonts.js';

export class Cancelled extends Error {}

export async function exportVideo(p, getBlob, {res = 1080, onProgress, signal} = {}) {
  setFormat(p.format);
  const m = await import('./engine.js');
  m.useAac();
  const k = res / 1080;
  const w = Math.round((W * k) / 2) * 2;
  const h = Math.round((H * k) / 2) * 2;
  const D = duration(p);
  const N = Math.max(1, Math.ceil(D * FPS));

  const codec = await m.getFirstEncodableVideoCodec(['avc', 'vp9', 'av1'], {width: w, height: h});
  if (!codec) throw new Error('NO_ENCODER');

  // mở các nguồn video
  const opened = {};
  const open = async (srcId) => {
    if (opened[srcId]) return opened[srcId];
    const s = p.sources[srcId];
    const input = new m.Input({source: new m.BlobSource(await getBlob(s.fileKey)), formats: m.ALL_FORMATS});
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error(`File “${s.name}” không có hình`);
    if (!(await track.canDecode())) throw new Error(`Máy này không giải mã được “${s.name}”`);
    const dw = track.displayWidth;
    const dh = track.displayHeight;
    const sc = Math.min(1, Math.max(w / dw, h / dh));
    const sink = new m.CanvasSink(track, {width: Math.round(dw * sc), height: Math.round(dh * sc), fit: 'fill', poolSize: 2});
    opened[srcId] = {input, track, sink, w: Math.round(dw * sc), h: Math.round(dh * sc)};
    return opened[srcId];
  };

  // lập kế hoạch từng khung: nguồn nào, ở giây nào
  const lists = {};
  const plan = [];
  const push = (key, t) => {
    (lists[key] ||= []).push(Math.max(0, t));
  };
  for (let i = 0; i < N; i++) {
    const T = i / FPS;
    const fp = {keys: []};
    const at = srcAt(p, T);
    if (at) {
      push('main', at.t);
      fp.keys.push(['main', null]);
    }
    for (const b of activeBrolls(p, T)) {
      if (p.sources[b.src]?.image) {
        fp.keys.push(['img:' + b.src, b.id]);
        continue;
      }
      const key = 'b:' + b.src;
      push(key, brollTime(b, T) + 0.003); // +3 ms: rơi chắc vào đúng khung gốc (quay chậm 60→30: mỗi khung ra = 1 khung gốc, lệch số lẻ là lặp/bỏ khung)
      fp.keys.push([key, b.id]);
    }
    plan.push(fp);
  }
  // ảnh làm cảnh phụ: giải mã 1 lần
  const images = {};
  for (const b of p.broll || []) {
    const s = p.sources[b.src];
    if (!s?.image || images[b.src]) continue;
    const bm = await createImageBitmap(await getBlob(s.fileKey));
    images[b.src] = {img: bm, w: bm.width, h: bm.height};
  }
  const iters = {};
  const meta = {};
  for (const key of Object.keys(lists)) {
    const srcId = key === 'main' ? p.main.src : key.slice(2);
    const o = await open(srcId);
    meta[key] = o;
    iters[key] = o.sink.canvasesAtTimestamps(lists[key])[Symbol.asyncIterator]();
  }

  // canvas đích
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', {alpha: false});
  ctx.imageSmoothingQuality = 'high';

  const target = new m.BufferTarget();
  const out = new m.Output({format: new m.Mp4OutputFormat({fastStart: 'in-memory'}), target});
  const vs = new m.CanvasSource(canvas, {codec, bitrate: Math.round(w * h * FPS * 0.2), keyFrameInterval: 2});
  out.addVideoTrack(vs, {frameRate: FPS});

  // hình minh hoạ / icon: tải đủ trước khi vẽ (khung nào cũng phải có hình)
  await preloadStickers(p);
  await ensureProjectFonts(p);
  // âm thanh: ghép lời nói theo các đoạn giữ lại + nhạc nền + hiệu ứng âm thanh
  onProgress?.(0, 'Chuẩn bị âm thanh');
  const audioRes = await buildAudioMixed(p, getBlob, m, D);
  const audio = audioRes.buf;
  const loud = audioRes.loud;
  let as = null;
  if (audio) {
    as = new m.AudioBufferSource({codec: 'aac', bitrate: 160000});
    out.addAudioTrack(as);
  }
  await out.start();

  // chữ "luồn sau người": chỉ nạp bộ tách nền khi dự án thật sự bật behind (tiết kiệm, không tải thừa)
  let segmentPerson = null;
  if ((p.texts || []).some((x) => x.behind) || (p.stickers || []).some((x) => x.kind === 'gfx' && x.key === 'bignum' && x.behind)) {
    try {
      ({segmentPerson} = await import('./matte.js'));
    } catch {}
  }
  let matteCache = null;

  for (let i = 0; i < N; i++) {
    if (signal?.aborted) {
      await out.cancel();
      throw new Cancelled();
    }
    const fr = {main: null, broll: {}};
    for (const [key, id] of plan[i].keys) {
      if (key.startsWith('img:')) {
        fr.broll[id] = images[key.slice(4)] || null;
        continue;
      }
      const r = await iters[key].next();
      const wc = r.value;
      const f = wc ? {img: wc.canvas, w: meta[key].w, h: meta[key].h} : null;
      if (key === 'main') fr.main = f;
      else fr.broll[id] = f;
    }
    // tách người cho khung này nếu cần (đệm theo giây nguồn — zoom/xoay vẫn khớp vì mask phủ cùng cách)
    if (segmentPerson && fr.main && hasBehindAt(p, i / FPS)) {
      const at = srcAt(p, i / FPS);
      const mk = at ? at.t.toFixed(2) : String(i);
      matteCache ||= new Map();
      if (!matteCache.has(mk)) {
        matteCache.set(mk, await segmentPerson(fr.main.img));
        if (matteCache.size > 90) matteCache.clear();
      }
      const mt = matteCache.get(mk);
      if (mt) fr.matte = mt;
    }
    ctx.setTransform(w / W, 0, 0, h / H, 0, 0);
    drawFrame(ctx, p, i / FPS, fr, {export: true}); // export: chỉnh màu luôn dùng WebGL (máy WebGL chạy phần mềm thì xem nhanh dùng bộ lọc canvas)
    await vs.add(i / FPS, 1 / FPS);
    if (i % 5 === 0) onProgress?.(i / N, 'Đang dựng khung hình');
  }
  if (as && audio) {
    onProgress?.(0.97, 'Ghép âm thanh');
    await as.add(audio);
  }
  await out.finalize();
  onProgress?.(1, 'Xong');
  const blobOut = new Blob([target.buffer], {type: 'video/mp4'});
  // Giữ nguyên Blob mà main.js đang đọc (.size/.type/createObjectURL), chỉ gắn thêm thông tin loudness.
  try {
    blobOut.loud = loud;
    if (blobOut.loud !== loud) Object.defineProperty(blobOut, 'loud', {value: loud});
  } catch (e) {
    try { Object.defineProperty(blobOut, 'loud', {value: loud}); } catch {}
  }
  return blobOut;
}

// Hệ số K-weighting BS.1770: đúng chuẩn ở 48 kHz, sr khác tính lại bằng công thức RBJ tương đương.
function kWeightingCoeffs(sr) {
  if (sr === 48000) {
    return {
      shelf: {b0: 1.53512485958697, b1: -2.69169618940638, b2: 1.19839281085285, a1: -1.69065929318241, a2: 0.73248077421585},
      hp: {b0: 1, b1: -2, b2: 1, a1: -1.99004745483398, a2: 0.99007225036621},
    };
  }
  const shelfF = (f0, gainDb, q) => {
    const A = Math.pow(10, gainDb / 40);
    const w = 2 * Math.PI * f0 / sr;
    const alpha = Math.sin(w) / (2 * q);
    const cos = Math.cos(w);
    const sq = Math.sqrt(A);
    const b0 = A * ((A + 1) + (A - 1) * cos + 2 * sq * alpha);
    const b1 = -2 * A * ((A - 1) + (A + 1) * cos);
    const b2 = A * ((A + 1) + (A - 1) * cos - 2 * sq * alpha);
    const a0 = (A + 1) - (A - 1) * cos + 2 * sq * alpha;
    const a1 = 2 * ((A - 1) - (A + 1) * cos);
    const a2 = (A + 1) - (A - 1) * cos - 2 * sq * alpha;
    return {b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0};
  };
  const hpF = (f0, q) => {
    const w = 2 * Math.PI * f0 / sr;
    const alpha = Math.sin(w) / (2 * q);
    const cos = Math.cos(w);
    const b0 = (1 + cos) / 2;
    const b1 = -(1 + cos);
    const b2 = (1 + cos) / 2;
    const a0 = 1 + alpha;
    const a1 = -2 * cos;
    const a2 = 1 - alpha;
    return {b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0};
  };
  return {
    shelf: shelfF(1681.974450955533, 3.99984385397, 0.707175236955419),
    hp: hpF(38.13547087602444, 0.5003270373238773),
  };
}

// Đo loudness tích hợp BS.1770 rút gọn (LUFS): K-weighting, khối 400 ms / bước 100 ms,
// cổng tuyệt đối -70 LUFS rồi cổng tương đối -10 LU. Im lặng hẳn -> null.
export function measureLoudness(L, R, sr) {
  if (!L || !sr || sr <= 0) return null;
  const hasR = !!(R && R.length > 0);
  const n = hasR ? Math.min(L.length, R.length) : L.length;
  if (n <= 0) return null;
  const {shelf, hp} = kWeightingCoeffs(sr);
  // Năng lượng trung bình cộng 2 kênh; hằng số này = -0.691 + 10*log10(2) của BS.1770 (tổng 2 kênh).
  const OFFSET = -0.691 + 10 * Math.log10(2);
  const hopLen = Math.max(1, Math.round(0.1 * sr));
  const blockLen = Math.max(hopLen, Math.round(0.4 * sr));
  const hopPow = []; // năng lượng bình phương trung bình của từng bước 100 ms
  let curPow = 0;
  let curCount = 0;
  let totalPow = 0;
  let sx1 = 0, sx2 = 0, sy1 = 0, sy2 = 0, hx1 = 0, hx2 = 0, hy1 = 0, hy2 = 0;
  let tx1 = 0, tx2 = 0, ty1 = 0, ty2 = 0, ux1 = 0, ux2 = 0, uy1 = 0, uy2 = 0;
  for (let j = 0; j < n; j++) {
    let x = L[j];
    let y = shelf.b0 * x + shelf.b1 * sx1 + shelf.b2 * sx2 - shelf.a1 * sy1 - shelf.a2 * sy2;
    sx2 = sx1; sx1 = x; sy2 = sy1; sy1 = y;
    x = y;
    y = hp.b0 * x + hp.b1 * hx1 + hp.b2 * hx2 - hp.a1 * hy1 - hp.a2 * hy2;
    hx2 = hx1; hx1 = x; hy2 = hy1; hy1 = y;
    const pL = y * y;
    let p = pL;
    if (hasR) {
      x = R[j];
      y = shelf.b0 * x + shelf.b1 * tx1 + shelf.b2 * tx2 - shelf.a1 * ty1 - shelf.a2 * ty2;
      tx2 = tx1; tx1 = x; ty2 = ty1; ty1 = y;
      x = y;
      y = hp.b0 * x + hp.b1 * ux1 + hp.b2 * ux2 - hp.a1 * uy1 - hp.a2 * uy2;
      ux2 = ux1; ux1 = x; uy2 = uy1; uy1 = y;
      p = (pL + y * y) / 2;
    }
    curPow += p;
    totalPow += p;
    if (++curCount === hopLen) {
      hopPow.push(curPow / hopLen);
      curPow = 0;
      curCount = 0;
    }
  }
  const energies = [];
  if (n < blockLen) {
    if (totalPow > 0) energies.push(totalPow / n);
  } else {
    const hopsPerBlock = Math.round(blockLen / hopLen);
    for (let s = 0; s + hopsPerBlock <= hopPow.length; s++) {
      let sum = 0;
      for (let k = 0; k < hopsPerBlock; k++) sum += hopPow[s + k];
      energies.push(sum / hopsPerBlock);
    }
  }
  const loudOf = (e) => (e > 0 ? 10 * Math.log10(e) + OFFSET : -Infinity);
  const absGated = energies.filter((e) => loudOf(e) > -70);
  if (!absGated.length) return null;
  const prelim = loudOf(absGated.reduce((a, e) => a + e, 0) / absGated.length);
  if (!Number.isFinite(prelim)) return null;
  const relThresh = prelim - 10;
  const relGated = absGated.filter((e) => loudOf(e) > relThresh);
  if (!relGated.length) return prelim;
  const out = loudOf(relGated.reduce((a, e) => a + e, 0) / relGated.length);
  return Number.isFinite(out) ? out : null;
}

// Limiter mềm nhìn trước ~5 ms, trần 0.89 (≈ -1 dB): đỉnh trong cửa sổ nhìn trước quyết gain mục tiêu,
// đường bao attack ~0,25 ms (đủ mượt, và kịp giảm hẳn trong 5 ms nhìn trước) / release ~50 ms, tín hiệu trễ đúng độ dài nhìn trước nên gain đã giảm trước đỉnh.
function applySoftLimiter(L, R, len, sr, ceiling = 0.89) {
  const look = Math.max(1, Math.round(0.005 * sr));
  const attack = 1 - Math.exp(-1 / (0.00025 * sr));
  const release = 1 - Math.exp(-1 / (0.05 * sr));
  const ringL = new Float32Array(look);
  const ringR = new Float32Array(look);
  let head = 0;
  let envGain = 1;
  const dqVal = [];
  const dqIdx = [];
  let dqHead = 0;
  for (let j = 0; j < len + look; j++) {
    const curL = j < len ? L[j] : 0;
    const curR = j < len ? R[j] : 0;
    const peak = Math.max(Math.abs(curL), Math.abs(curR));
    while (dqVal.length > dqHead && dqVal[dqVal.length - 1] <= peak) {
      dqVal.pop();
      dqIdx.pop();
    }
    dqVal.push(peak);
    dqIdx.push(j);
    while (dqHead < dqIdx.length && dqIdx[dqHead] < j - look) dqHead++;
    if (dqHead > 1024) {
      dqVal.splice(0, dqHead);
      dqIdx.splice(0, dqHead);
      dqHead = 0;
    }
    const winPeak = dqHead < dqVal.length ? dqVal[dqHead] : 0;
    const target = winPeak > ceiling ? ceiling / winPeak : 1;
    envGain += (target - envGain) * (target < envGain ? attack : release);
    if (j >= look) {
      const o = j - look;
      L[o] = ringL[head] * envGain;
      R[o] = ringR[head] * envGain;
    }
    ringL[head] = curL;
    ringR[head] = curR;
    head = (head + 1) % look;
  }
}

async function buildAudioMixed(p, getBlob, m, D) {
  const src = p.sources[p.main.src];
  const input = new m.Input({source: new m.BlobSource(await getBlob(src.fileKey)), formats: m.ALL_FORMATS});
  const track = await input.getPrimaryAudioTrack();
  let sr = 48000;
  let L = null;
  let R = null;
  if (track) {
    let sink;
    if (await track.canDecode()) sink = new m.AudioBufferSink(track);
    else {
      // iPhone iOS < 26: không có AudioDecoder → giải mã cả file bằng Web Audio rồi cắt theo đoạn
      const {decodeWhole} = await import('./media.js');
      const whole = await decodeWhole(await getBlob(src.fileKey), 48000);
      sink = {
        async *buffers(a, b) {
          const s0 = Math.floor(a * whole.sampleRate);
          const s1 = Math.min(whole.length, Math.ceil(b * whole.sampleRate));
          if (s1 <= s0) return;
          const part = new AudioBuffer({length: s1 - s0, numberOfChannels: whole.numberOfChannels, sampleRate: whole.sampleRate});
          for (let c = 0; c < whole.numberOfChannels; c++) part.copyToChannel(whole.getChannelData(c).subarray(s0, s1), c);
          yield {buffer: part, timestamp: s0 / whole.sampleRate};
        },
      };
    }
    const starts = segStarts(p);
    for (let si = 0; si < p.main.segs.length; si++) {
      const seg = p.main.segs[si];
      for await (const {buffer, timestamp} of sink.buffers(seg.in, seg.out)) {
        if (!L) {
          sr = buffer.sampleRate;
          L = new Float32Array(Math.ceil(D * sr) + sr);
          R = new Float32Array(L.length);
        }
        const c0 = buffer.getChannelData(0);
        const c1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : c0;
        for (let j = 0; j < buffer.length; j++) {
          const st = timestamp + j / sr;
          if (st < seg.in || st >= seg.out) continue;
          const o = Math.round((starts[si] + st - seg.in) * sr);
          if (o < 0 || o >= L.length) continue;
          L[o] = c0[j];
          R[o] = c1[j];
        }
      }
      // làm mềm chỗ nối 8 ms tránh tiếng “bụp”
      const f = Math.round(0.008 * sr);
      const a = Math.round(starts[si] * sr);
      const b = Math.round((starts[si] + seg.out - seg.in) * sr);
      if (L) {
        for (let j = 0; j < f; j++) {
          const g = j / f;
          if (a + j < L.length) {
            L[a + j] *= g;
            R[a + j] *= g;
          }
          if (b - j - 1 >= 0 && b - j - 1 < L.length) {
            L[b - j - 1] *= g;
            R[b - j - 1] *= g;
          }
        }
      }
    }
  }
  if (!L) {
    L = new Float32Array(Math.ceil(D * sr));
    R = new Float32Array(L.length);
  }
  // nhạc nền
  if (p.music && p.sources[p.music.src]) {
    try {
      const mb = await getBlob(p.sources[p.music.src].fileKey);
      const ac = new OfflineAudioContext(2, 1, sr);
      const mu = await ac.decodeAudioData(await mb.arrayBuffer());
      const m0 = mu.getChannelData(0);
      const m1 = mu.numberOfChannels > 1 ? mu.getChannelData(1) : m0;
      const vol = p.music.vol ?? 0.2;
      const n = Math.ceil(D * sr);
      const fadeOut = Math.round(1.5 * sr);
      for (let j = 0; j < n; j++) {
        const q = j % m0.length;
        const g = vol * Math.min(1, (n - j) / fadeOut);
        L[j] += m0[q] * g;
        R[j] += m1[q] * g;
      }
    } catch (e) {
      console.warn('Không ghép được nhạc', e);
    }
  }
  // hiệu ứng âm thanh (SFX tổng hợp)
  for (const s of p.sfx || []) {
    const b = await sfxBuffer(s.sfx, sr);
    if (!b) continue;
    const d = b.getChannelData(0);
    const o = Math.round(s.start * sr);
    const vol = Math.max(0, Math.min(1.5, s.vol ?? 0.5));
    for (let j = 0; j < d.length && o + j < L.length; j++) {
      L[o + j] += d[j] * vol;
      R[o + j] += d[j] * vol;
    }
  }
  const len = Math.ceil(D * sr);
  let loud = {from: null, to: null};
  if (p.loudNorm !== false) {
    // Chuẩn hoá về -14 LUFS (mặc định bật; p.loudNorm === false giữ hành vi cắt cứng cũ).
    const from = measureLoudness(L.subarray(0, len), R.subarray(0, len), sr);
    if (from == null) {
      applySoftLimiter(L, R, len, sr);
    } else {
      const gainDb = Math.max(-24, Math.min(12, -14 - from));
      const g = Math.pow(10, gainDb / 20);
      for (let j = 0; j < len; j++) {
        L[j] *= g;
        R[j] *= g;
      }
      applySoftLimiter(L, R, len, sr);
      const to = measureLoudness(L.subarray(0, len), R.subarray(0, len), sr);
      loud = {from, to};
    }
  } else {
    // Tắt chuẩn hoá: giữ nguyên cách cũ — cắt cứng [-1, 1] chống vỡ tiếng khi cộng nhiều lớp.
    for (let j = 0; j < len; j++) {
      if (L[j] > 1) L[j] = 1;
      else if (L[j] < -1) L[j] = -1;
      if (R[j] > 1) R[j] = 1;
      else if (R[j] < -1) R[j] = -1;
    }
  }
  const buf = new AudioBuffer({length: len, numberOfChannels: 2, sampleRate: sr});
  buf.copyToChannel(L.subarray(0, len), 0);
  buf.copyToChannel(R.subarray(0, len), 1);
  return {buf, loud};
}

// Tương thích: chỗ nào chỉ cần AudioBuffer thì vẫn nhận đúng AudioBuffer như trước (kèm .loud nếu gắn được).
async function buildAudio(p, getBlob, m, D) {
  const {buf, loud} = await buildAudioMixed(p, getBlob, m, D);
  try { buf.loud = loud; } catch {}
  return buf;
}

// Dự phòng: quay lại bản xem nhanh theo thời gian thực
export async function recordRealtime(player, {onProgress, signal} = {}) {
  const D = player.D;
  await preloadStickers(player.p);
  await ensureProjectFonts(player.p);
  const stream = player.canvas.captureStream(FPS);
  // tiếng lấy từ bộ trộn Web Audio của bản xem nhanh (đã cắt liền mạch + nhạc nền)
  try {
    await player.whenAudioReady();
    const as = player.audioStream();
    for (const t of as?.getAudioTracks() || []) stream.addTrack(t);
  } catch (e) {
    /* không lấy được tiếng: vẫn quay hình */
  }
  const type = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'].find((t) => window.MediaRecorder?.isTypeSupported?.(t));
  if (!type) throw new Error('Trình duyệt này không quay được video. Hãy mở bằng Safari/Chrome bản mới.');
  const rec = new MediaRecorder(stream, {mimeType: type, videoBitsPerSecond: 12_000_000});
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise((r) => (rec.onstop = r));
  player.seek(0);
  rec.start(500);
  player.play();
  await new Promise((res) => {
    const iv = setInterval(() => {
      onProgress?.(player.T / D, 'Đang quay thời gian thực');
      if (signal?.aborted || !player.playing) {
        clearInterval(iv);
        res();
      }
    }, 250);
  });
  player.pause();
  rec.stop();
  await done;
  if (signal?.aborted) throw new Cancelled();
  return new Blob(chunks, {type: type.split(';')[0]});
}
