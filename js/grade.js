// CHỈNH MÀU CHUYÊN NGHIỆP (9/12, skill “Chỉnh màu”).
// Chạy bằng WebGL 1 (card đồ hoạ — có trên mọi iPhone/Android còn dùng): sau khi vẽ video chính + cảnh phụ, cả khung được đưa lên GPU,
// shader chỉnh màu rồi vẽ lại lên canvas — DƯỚI chữ / hình / phụ đề (chữ không bị đổi màu). Xem nhanh và xuất dùng chung → xem trước = bản xuất.
// Không có WebGL → quay về bộ lọc trộn màu canvas (gần đúng, `fallback`).
//
// Dữ liệu:
//   p.grade = {on, look, amt, exposure, contrast, highlights, shadows, temp, tint, sat, vib, fade, split, by}
//     (thông số -1…1, 0 = giữ nguyên; look = khoá trong LOOKS — thông số khách chỉnh CỘNG thêm lên look; amt 0…1 = độ mạnh look)
//   src.fix = {exposure, temp, tint, contrast}  — CÂN MÀU TỪNG CẢNH (Tự cân màu đo ảnh của cảnh đó). Áp theo cảnh đang hiện:
//     video chính → fix của video chính, cảnh phụ hiện dần → trộn sang fix của cảnh phụ theo độ hiện.
import {W, H} from './render.js';

const clamp = (x, a = -1, b = 1) => Math.max(a, Math.min(b, x));
export const GRADE_KEYS = ['exposure', 'contrast', 'highlights', 'shadows', 'temp', 'tint', 'sat', 'vib', 'fade'];
export const GRADE_LABELS = {
  exposure: 'Phơi sáng',
  contrast: 'Tương phản',
  highlights: 'Vùng sáng',
  shadows: 'Vùng tối',
  temp: 'Nhiệt độ màu',
  tint: 'Tông xanh lá ↔ hồng',
  sat: 'Bão hoà',
  vib: 'Độ rực (giữ màu da)',
  fade: 'Độ phai (film)',
};
// tách tông: vùng tối / vùng sáng nhuộm màu (kiểu teal-orange)
const TEAL = '#1f8a9a';
const ORANGE = '#ff9a4a';

// ~12 look chuyên nghiệp — g = thể loại hợp (AI + bảng chọn ưu tiên theo thể loại đang dựng)
export const LOOKS = [
  {key: 'tunhien', name: 'Tự nhiên sạch', desc: 'Chỉ làm sạch: tương phản nhẹ, màu tươi vừa', g: ['chung', 'kienthuc', 'banhang', 'bds'], set: {contrast: 0.12, vib: 0.18, highlights: -0.12}},
  {key: 'bdssang', name: 'BĐS sáng trong', desc: 'Nhà sáng, thoáng, trắng sạch, cửa sổ không cháy', g: ['bds'], set: {exposure: 0.18, shadows: 0.32, highlights: -0.35, temp: -0.04, vib: 0.22, contrast: 0.06}},
  {key: 'nhaam', name: 'Nhà ấm cúng', desc: 'Ánh vàng ấm, mềm, cảm giác như về nhà', g: ['bds', 'vlog'], set: {temp: 0.26, tint: 0.03, shadows: 0.16, highlights: -0.18, vib: 0.1, fade: 0.06}},
  {key: 'ngonmat', name: 'Ẩm thực ngon mắt', desc: 'Ấm, rực, món ăn bóng bẩy', g: ['amthuc'], set: {temp: 0.16, sat: 0.12, vib: 0.32, contrast: 0.16, highlights: -0.12, shadows: 0.05}},
  {key: 'sanpham', name: 'Sản phẩm trung thực', desc: 'Màu đúng như hàng thật, nét, sạch', g: ['banhang'], set: {contrast: 0.14, vib: 0.1, highlights: -0.16, shadows: 0.08}},
  {key: 'tealorange', name: 'Điện ảnh xanh–cam', desc: 'Vùng tối xanh ngọc, da cam ấm — kiểu phim Hollywood', g: ['vlog', 'chung', 'bds'], set: {contrast: 0.22, highlights: -0.22, shadows: -0.04, sat: -0.06, vib: 0.1}, split: {s: TEAL, sa: 0.34, h: ORANGE, ha: 0.28}},
  {key: 'film', name: 'Phim nhựa', desc: 'Đen hơi phai, màu dịu, hơi ấm', g: ['vlog'], set: {fade: 0.38, contrast: 0.1, temp: 0.08, sat: -0.16}, split: {s: TEAL, sa: 0.14, h: '#ffcf8a', ha: 0.12}},
  {key: 'hanquoc', name: 'Trong trẻo kiểu Hàn', desc: 'Sáng, mềm, da trắng hồng, hơi mát', g: ['vlog', 'banhang', 'amthuc'], set: {exposure: 0.14, contrast: -0.1, temp: -0.07, tint: 0.06, sat: -0.06, fade: 0.14, shadows: 0.2}},
  {key: 'tuoi', name: 'Vlog tươi', desc: 'Sáng, rực, năng lượng', g: ['vlog', 'chung'], set: {exposure: 0.08, vib: 0.42, temp: 0.06, contrast: 0.12}},
  {key: 'sangtrong', name: 'Sang trọng trầm', desc: 'Tối sâu, tương phản cao, màu tiết chế', g: ['bds', 'banhang'], set: {exposure: -0.06, contrast: 0.3, highlights: -0.18, shadows: -0.1, sat: -0.18, temp: 0.05}, split: {s: '#24304a', sa: 0.2, h: '#ffd9a0', ha: 0.12}},
  {key: 'tram', name: 'Trầm cảm xúc', desc: 'Lạnh, tối, ít màu', g: ['vlog', 'kienthuc'], set: {exposure: -0.12, contrast: 0.22, sat: -0.32, fade: 0.1}, split: {s: '#2a4a7a', sa: 0.26, h: '#e8e0d0', ha: 0.06}},
  {key: 'dentrang', name: 'Đen trắng sâu', desc: 'Đen trắng tương phản cao', g: ['vlog', 'kienthuc', 'chung'], set: {sat: -1, contrast: 0.32, highlights: -0.1}},
];
export const LOOK_MAP = Object.fromEntries(LOOKS.map((l) => [l.key, l]));

// thông số cuối cùng của p.grade (look × amt + chỉnh tay)
export function gradeParams(g) {
  const out = Object.fromEntries(GRADE_KEYS.map((k) => [k, 0]));
  let split = null;
  if (!g || g.on === false) return {...out, split};
  const lk = LOOK_MAP[g.look];
  const a = g.amt ?? 1;
  if (lk) {
    for (const [k, v] of Object.entries(lk.set)) out[k] += v * a;
    if (lk.split) split = {...lk.split, sa: lk.split.sa * a, ha: lk.split.ha * a};
  }
  for (const k of GRADE_KEYS) if (typeof g[k] === 'number') out[k] += g[k];
  if (g.split && typeof g.split === 'object') split = g.split;
  for (const k of GRADE_KEYS) out[k] = clamp(out[k], k === 'sat' ? -1 : -1, 1);
  return {...out, split};
}
export function gradeActive(p) {
  if (bypass) return false;
  const g = p.grade;
  const anyFix = Object.values(p.sources || {}).some((s) => s.fix && Object.values(s.fix).some((v) => Math.abs(v) > 0.005));
  if (anyFix && g?.on !== false) return true;
  if (!g || g.on === false) return false;
  if (LOOK_MAP[g.look] && (g.amt ?? 1) > 0.01) return true;
  return GRADE_KEYS.some((k) => Math.abs(g[k] || 0) > 0.005) || !!g.split;
}
// so Trước / Sau (giữ nút) — main.js bật/tắt
let bypass = false;
export function setGradeBypass(v) {
  bypass = !!v;
}
export const gradeBypassed = () => bypass;

// ---------- WebGL ----------
const VS = `attribute vec2 a;varying vec2 v;void main(){v=vec2(a.x*.5+.5,.5-a.y*.5);gl_Position=vec4(a,0.,1.);}`;
const FS = `precision mediump float;
varying vec2 v;uniform sampler2D t;
uniform float uExp,uCon,uHi,uSh,uTemp,uTint,uSat,uVib,uFade;
uniform vec3 uSC,uHC;uniform float uSA,uHA;
float lum(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
void main(){
  vec3 c=texture2D(t,v).rgb;
  vec3 L=pow(c,vec3(2.2));
  L*=exp2(uExp*1.2);
  L*=vec3(1.+uTemp*.22,1.-uTint*.14,1.-uTemp*.22);
  vec3 sh=max(L-.82,0.);L=min(L,.82)+.18*(1.-exp(-sh/.18));
  c=pow(max(L,0.),vec3(1./2.2));
  float l=lum(c);
  float sw=1.-smoothstep(0.,.55,l);float hw=smoothstep(.45,1.,l);
  float l2=l+uSh*.32*sw*(1.-l)+uHi*.32*hw*l;
  c*=l2/max(l,.001);
  c=mix(vec3(.5),c,1.+uCon*.55);
  c=clamp(c,0.,1.);
  l=lum(c);
  float mx=max(c.r,max(c.g,c.b));float mn=min(c.r,min(c.g,c.b));float s=mx-mn;
  float skin=smoothstep(.06,.0,abs((c.r-c.g)/max(s,.001)-.55)*.12)*step(c.b,c.g)*step(c.g,c.r);
  float vb=uVib*(1.-s)*(1.-skin*.6);
  c=mix(vec3(l),c,max(0.,1.+uSat+vb));
  c+= (uSC-.5)*uSA*.55*sw + (uHC-.5)*uHA*.55*hw;
  c=c*(1.-uFade*.14)+uFade*.09;
  gl_FragColor=vec4(clamp(c,0.,1.),1.);
}`;
let gl = null;
let glCv = null;
let prog = null;
let tex = null;
let U = {};
let glFail = false;
function initGl() {
  if (gl || glFail) return !!gl;
  try {
    glCv = typeof OffscreenCanvas !== 'undefined' && !globalThis.DV_GRADE_DOM ? null : null;
    glCv = document.createElement('canvas');
    gl = glCv.getContext('webgl', {premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false, alpha: false}) || glCv.getContext('experimental-webgl');
    if (!gl || globalThis.DV_NO_WEBGL) throw new Error('no webgl');
    const sh = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const a = gl.getAttribLocation(prog, 'a');
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    for (const n of ['uExp', 'uCon', 'uHi', 'uSh', 'uTemp', 'uTint', 'uSat', 'uVib', 'uFade', 'uSC', 'uHC', 'uSA', 'uHA']) U[n] = gl.getUniformLocation(prog, n);
    glCv.addEventListener?.('webglcontextlost', (e) => {
      e.preventDefault();
      gl = null;
    });
    return true;
  } catch (e) {
    console.warn('Chỉnh màu: không có WebGL, dùng bộ lọc canvas', e?.message);
    gl = null;
    glFail = true;
    return false;
  }
}
export const hasWebGl = () => initGl();
const hex3 = (h) => {
  const m = String(h || '#808080').replace('#', '');
  const n = parseInt(m.length === 3 ? m.replace(/(.)/g, '$1$1') : m, 16) || 0x808080;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

// cộng fix của cảnh đang hiện (đã trộn) vào thông số look
export function combine(gp, fix) {
  if (!fix) return gp;
  const o = {...gp};
  for (const k of ['exposure', 'temp', 'tint', 'contrast']) if (fix[k]) o[k] = clamp((o[k] || 0) + fix[k]);
  return o;
}
export function mixFix(a, b, k) {
  if (!a && !b) return null;
  const o = {};
  for (const key of ['exposure', 'temp', 'tint', 'contrast']) o[key] = (a?.[key] || 0) * (1 - k) + (b?.[key] || 0) * k;
  return o;
}

// áp chỉnh màu lên cả canvas hiện tại (gọi trong drawFrame sau video + cảnh phụ, trước chữ)
export function applyGrade(ctx, gp) {
  const cv = ctx.canvas;
  if (!cv?.width) return;
  if (!initGl()) return fallback(ctx, gp);
  try {
    if (glCv.width !== cv.width || glCv.height !== cv.height) {
      glCv.width = cv.width;
      glCv.height = cv.height;
    }
    gl.viewport(0, 0, cv.width, cv.height);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, cv);
    gl.uniform1f(U.uExp, gp.exposure);
    gl.uniform1f(U.uCon, gp.contrast);
    gl.uniform1f(U.uHi, gp.highlights);
    gl.uniform1f(U.uSh, gp.shadows);
    gl.uniform1f(U.uTemp, gp.temp);
    gl.uniform1f(U.uTint, gp.tint);
    gl.uniform1f(U.uSat, gp.sat);
    gl.uniform1f(U.uVib, gp.vib);
    gl.uniform1f(U.uFade, gp.fade);
    const sp = gp.split;
    gl.uniform3fv(U.uSC, hex3(sp?.s));
    gl.uniform3fv(U.uHC, hex3(sp?.h));
    gl.uniform1f(U.uSA, sp ? clamp(sp.sa || 0, 0, 1) : 0);
    gl.uniform1f(U.uHA, sp ? clamp(sp.ha || 0, 0, 1) : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(glCv, 0, 0);
    ctx.restore();
  } catch (e) {
    console.warn('Chỉnh màu WebGL lỗi, chuyển bộ lọc canvas', e);
    glFail = true;
    gl = null;
    fallback(ctx, gp);
  }
}

// Máy không có WebGL: gần đúng bằng chế độ trộn màu canvas (chạy cả Safari cũ, không dùng ctx.filter)
function fallback(ctx, gp) {
  const f = (op, color, a) => {
    if (a <= 0.004) return;
    ctx.globalCompositeOperation = op;
    ctx.globalAlpha = Math.min(1, a);
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, W, H);
  };
  ctx.save();
  const e = gp.exposure + gp.shadows * 0.25;
  if (e > 0) f('screen', '#ffffff', e * 0.28);
  else f('multiply', '#000000', -e * 0.3);
  if (gp.temp > 0) f('soft-light', '#ff9a3c', gp.temp * 0.7);
  else f('soft-light', '#3c8cff', -gp.temp * 0.7);
  if (gp.tint > 0) f('soft-light', '#ff4fc8', gp.tint * 0.4);
  else f('soft-light', '#3cff7a', -gp.tint * 0.4);
  if (gp.contrast > 0) f('soft-light', '#808080', 0); // giữ chỗ
  if (gp.contrast > 0) f('overlay', '#7f7f7f', gp.contrast * 0.25);
  const s = gp.sat + gp.vib * 0.5;
  if (s < 0) f('saturation', '#808080', -s);
  else f('saturation', '#ff0000', s * 0.3);
  if (gp.split) {
    f('soft-light', gp.split.s, (gp.split.sa || 0) * 0.5);
    f('soft-light', gp.split.h, (gp.split.ha || 0) * 0.4);
  }
  if (gp.fade > 0) f('lighten', '#262626', gp.fade);
  ctx.restore();
}

// ---------- ĐO ẢNH → TỰ CÂN MÀU ----------
// thống kê 1 ảnh: độ sáng (phân vị), màu trung bình vùng trung tính (gray world bỏ điểm quá tối / cháy / quá rực)
export function measure(img, w, h) {
  const n = 64;
  const c = document.createElement('canvas');
  c.width = n;
  c.height = Math.max(8, Math.round((n * (h || 1)) / (w || 1)));
  const g = c.getContext('2d', {willReadFrequently: true});
  g.drawImage(img, 0, 0, c.width, c.height);
  const d = g.getImageData(0, 0, c.width, c.height).data;
  const ls = [];
  let R = 0;
  let G = 0;
  let B = 0;
  let k = 0;
  const lin = (x) => Math.pow(x / 255, 2.2);
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i];
    const gg = d[i + 1];
    const b = d[i + 2];
    const l = (0.2126 * r + 0.7152 * gg + 0.0722 * b) / 255;
    ls.push(l);
    const mx = Math.max(r, gg, b);
    const mn = Math.min(r, gg, b);
    if (l > 0.12 && l < 0.92 && (mx - mn) / Math.max(1, mx) < 0.45) {
      R += lin(r);
      G += lin(gg);
      B += lin(b);
      k++;
    }
  }
  ls.sort((a, b) => a - b);
  const q = (x) => ls[Math.min(ls.length - 1, Math.floor(x * ls.length))];
  return {p02: q(0.02), p50: q(0.5), p98: q(0.98), rgb: k > 20 ? [R / k, G / k, B / k] : null, n: k};
}
export function mergeStats(list) {
  list = list.filter(Boolean);
  if (!list.length) return null;
  const avg = (f) => list.reduce((s, x) => s + f(x), 0) / list.length;
  const rg = list.filter((x) => x.rgb);
  return {
    p02: avg((x) => x.p02),
    p50: avg((x) => x.p50),
    p98: avg((x) => x.p98),
    rgb: rg.length ? [0, 1, 2].map((i) => rg.reduce((s, x) => s + x.rgb[i], 0) / rg.length) : null,
  };
}
// thống kê → fix (khớp đúng công thức trong shader). Giữ 30 % chất màu gốc (nắng chiều vẫn ấm), như thợ màu thật.
export function fixFromStats(st, keep = 0.3) {
  if (!st) return null;
  const fix = {exposure: 0, temp: 0, tint: 0, contrast: 0};
  // phơi sáng: đưa trung vị độ sáng về ~0,46 (ảnh hiển thị)
  const target = 0.46;
  if (st.p50 > 0.02) fix.exposure = clamp(Math.log2(Math.pow(target, 2.2) / Math.pow(st.p50, 2.2)) / 1.2, -0.7, 0.7) * 0.85;
  // vùng sáng đã sát cháy → bớt tăng sáng
  if (fix.exposure > 0 && st.p98 > 0.94) fix.exposure *= 0.5;
  if (st.rgb) {
    const [R, G, B] = st.rgb;
    // (1 + .22t)R = (1 − .22t)B
    fix.temp = clamp((B - R) / (0.22 * (B + R)), -0.8, 0.8) * (1 - keep);
    // G(1 − .14k) = (R + B)/2
    fix.tint = clamp((1 - (R + B) / 2 / G) / 0.14, -0.6, 0.6) * (1 - keep);
  }
  // dải sáng hẹp (ảnh bệt, xám) → thêm tương phản
  const range = st.p98 - st.p02;
  if (range < 0.72) fix.contrast = clamp((0.72 - range) * 0.9, 0, 0.35);
  for (const k in fix) fix[k] = +fix[k].toFixed(3);
  return fix;
}
async function loadImg(url) {
  const im = new Image();
  im.src = url;
  await im.decode();
  return im;
}
// đo mọi cảnh (video chính + cảnh phụ) từ ảnh nhỏ timeline → src.stats + src.fix (không gọi máy chủ, ~0,1 s)
export async function analyzeSources(p) {
  const out = {};
  for (const s of Object.values(p.sources || {})) {
    if (!s.thumbs?.length) continue;
    const st = [];
    for (const u of s.thumbs.slice(0, 8)) {
      try {
        const im = await loadImg(u);
        st.push(measure(im, im.naturalWidth, im.naturalHeight));
      } catch (e) {}
    }
    const m = mergeStats(st);
    if (m) out[s.id] = {stats: m, fix: fixFromStats(m)};
  }
  return out;
}
// mô tả ngắn để AI đọc (đi kèm dự án khi skill Chỉnh màu bật)
export function statsText(st) {
  if (!st) return '';
  const pc = (x) => Math.round(x * 100);
  let t = `sáng giữa ${pc(st.p50)}%, tối nhất ${pc(st.p02)}%, sáng nhất ${pc(st.p98)}%`;
  if (st.rgb) {
    const [R, , B] = st.rgb;
    const k = (B - R) / (B + R);
    t += k > 0.06 ? ', ám xanh/lạnh' : k < -0.06 ? ', ám vàng/ấm' : ', cân trắng ổn';
  }
  return t;
}
