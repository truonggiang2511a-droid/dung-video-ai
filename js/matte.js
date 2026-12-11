// TÁCH NỘI NGƯỜI NÓI (chữ "luồn sau người") — MediaPipe Selfie Segmentation 256×256 bản vuông
// (nguồn onnx-community/mediapipe_selfie_segmentation, Apache-2.0, public/selfie.onnx 452 KB).
// Chạy trên máy khách bằng onnxruntime-web — cùng bộ wasm ở site/ort/ với js/faces.js. Video KHÔNG gửi đi đâu.
// Hợp đồng tensor (đã kiểm bằng Node): input "pixel_values" float32 [1,3,256,256] NCHW 0..1 RGB,
// output "alphas" float32 [1,1,256,256] 0..1 = xác suất người.
const S = 256;
let sessionP = null;
function session() {
  sessionP ||= (async () => {
    const ort = await import('onnxruntime-web/wasm');
    ort.env.wasm.wasmPaths = new URL('ort/', document.baseURI).href;
    ort.env.wasm.numThreads = 1;
    return {ort, s: await ort.InferenceSession.create(new URL('selfie.onnx', document.baseURI).href)};
  })().catch((e) => {
    sessionP = null;
    throw e;
  });
  return sessionP;
}
export const isMatteReady = () => !!sessionP;

const smoothstep = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// đệm nén khung gốc thành 256×256 (nạp lại dùng chung)
const sq = document.createElement('canvas');
sq.width = S;
sq.height = S;
const sqg = sq.getContext('2d', {willReadFrequently: true});
const mask256 = document.createElement('canvas');
mask256.width = S;
mask256.height = S;
const m256g = mask256.getContext('2d', {willReadFrequently: true});
let outC = null;
let outKey = '';

// Người: trả canvas cùng TỈ LỆ với srcImg (cạnh dài ≤ 512) — trắng RGB, alpha = xác suất người (viền làm mềm).
// Nén khung → 256×256 → chạy mô hình → giãn mask trở lại đúng tỉ lệ gốc nên vị trí luôn khớp khung.
// Lỗi bất kỳ (máy yếu, mô hình không tải được) → null, app vẽ như thường.
export async function segmentPerson(srcImg) {
  try {
    const {ort, s} = await session();
    const w = srcImg.width || srcImg.videoWidth || 0;
    const h = srcImg.height || srcImg.videoHeight || 0;
    if (!w || !h) return null;
    sqg.drawImage(srcImg, 0, 0, S, S);
    const d = sqg.getImageData(0, 0, S, S).data;
    const inp = new Float32Array(3 * S * S);
    for (let i = 0; i < S * S; i++) {
      inp[i] = d[i * 4] / 255; // R
      inp[S * S + i] = d[i * 4 + 1] / 255; // G
      inp[2 * S * S + i] = d[i * 4 + 2] / 255; // B
    }
    const res = await s.run({pixel_values: new ort.Tensor('float32', inp, [1, 3, S, S])});
    const a = res.alphas.data;
    const img = m256g.createImageData(S, S);
    for (let i = 0; i < S * S; i++) {
      img.data[i * 4] = 255;
      img.data[i * 4 + 1] = 255;
      img.data[i * 4 + 2] = 255;
      img.data[i * 4 + 3] = Math.round(smoothstep(0.35, 0.72, a[i]) * 255);
    }
    m256g.putImageData(img, 0, 0);
    // giãn mask về đúng tỉ lệ khung gốc (làm mềm viền khi phóng)
    const k = Math.min(1, 512 / Math.max(w, h));
    const mw = Math.max(1, Math.round(w * k));
    const mh = Math.max(1, Math.round(h * k));
    const key = mw + 'x' + mh;
    if (!outC || outKey !== key) {
      outC = document.createElement('canvas');
      outC.width = mw;
      outC.height = mh;
      outKey = key;
    }
    const g = outC.getContext('2d');
    g.imageSmoothingEnabled = true;
    g.clearRect(0, 0, mw, mh);
    g.drawImage(mask256, 0, 0, mw, mh);
    return outC;
  } catch (e) {
    return null;
  }
}
