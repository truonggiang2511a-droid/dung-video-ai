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

// ~12 look chuyên nghiệp — g = thể loại hợp (AI + bảng chọn ưu tiên theo thể loại đang dựng); amt = độ mạnh mặc định khi chọn (không ghi = 0,6)
export const LOOKS = [
  {key: 'tunhien', name: 'Tự nhiên sạch', desc: 'Chỉ làm sạch: tương phản nhẹ, màu tươi vừa', g: ['chung', 'kienthuc', 'banhang', 'bds'], set: {contrast: 0.12, vib: 0.18, highlights: -0.12}},
  {key: 'bdssang', name: 'BĐS sáng trong', desc: 'Nhà sáng, thoáng, trắng sạch, cửa sổ không cháy', g: ['bds'], set: {exposure: 0.18, shadows: 0.32, highlights: -0.35, temp: -0.04, vib: 0.22, contrast: 0.06}},
  {key: 'nhaam', name: 'Nhà ấm cúng', desc: 'Ánh vàng ấm, mềm, cảm giác như về nhà', g: ['bds', 'vlog'], set: {temp: 0.2, tint: 0.03, shadows: 0.16, highlights: -0.18, vib: 0.1, fade: 0.06}},
  {key: 'ngonmat', name: 'Ẩm thực ngon mắt', desc: 'Ấm, rực, món ăn bóng bẩy', g: ['amthuc'], set: {temp: 0.16, sat: 0.12, vib: 0.32, contrast: 0.16, highlights: -0.12, shadows: 0.05}},
  {key: 'sanpham', name: 'Sản phẩm trung thực', desc: 'Màu đúng như hàng thật, nét, sạch', g: ['banhang'], set: {contrast: 0.14, vib: 0.1, highlights: -0.16, shadows: 0.08}},
  {key: 'tealorange', name: 'Điện ảnh xanh–cam', desc: 'Vùng tối xanh ngọc, da cam ấm — kiểu phim Hollywood', g: ['vlog', 'chung', 'bds'], set: {contrast: 0.22, highlights: -0.22, shadows: -0.04, sat: -0.06, vib: 0.1}, split: {s: TEAL, sa: 0.34, h: ORANGE, ha: 0.28}},
  {key: 'film', name: 'Phim nhựa', desc: 'Đen hơi phai, màu dịu, hơi ấm', g: ['vlog'], set: {fade: 0.38, contrast: 0.1, temp: 0.08, sat: -0.16}, split: {s: TEAL, sa: 0.14, h: '#ffcf8a', ha: 0.12}},
  {key: 'hanquoc', name: 'Trong trẻo kiểu Hàn', desc: 'Sáng, mềm, da trắng hồng, hơi mát', g: ['vlog', 'banhang', 'amthuc'], set: {exposure: 0.14, contrast: -0.1, temp: -0.07, tint: 0.06, sat: -0.06, fade: 0.14, shadows: 0.2}},
  {key: 'tuoi', name: 'Vlog tươi', desc: 'Sáng, rực, năng lượng', g: ['vlog', 'chung'], set: {exposure: 0.08, vib: 0.42, temp: 0.06, contrast: 0.12}},
  {key: 'sangtrong', name: 'Sang trọng trầm', desc: 'Tối sâu, tương phản cao, màu tiết chế', g: ['bds', 'banhang'], set: {exposure: -0.06, contrast: 0.3, highlights: -0.18, shadows: -0.1, sat: -0.18, temp: 0.05}, split: {s: '#24304a', sa: 0.2, h: '#ffd9a0', ha: 0.12}},
  {key: 'tram', name: 'Trầm cảm xúc', desc: 'Lạnh, tối, ít màu', g: ['vlog', 'kienthuc'], set: {exposure: -0.12, contrast: 0.22, sat: -0.32, fade: 0.1}, split: {s: '#2a4a7a', sa: 0.26, h: '#e8e0d0', ha: 0.06}},
  {key: 'dentrang', name: 'Đen trắng sâu', desc: 'Đen trắng tương phản cao', g: ['vlog', 'kienthuc', 'chung'], amt: 1, set: {sat: -1, contrast: 0.32, highlights: -0.1}},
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
// Shader (kiểm 9/12): highp nếu máy có (iOS mediump = fp16 → vùng tối dải màu), smoothstep luôn edge0 < edge1 (ngược lại GLSL không định nghĩa),
// cân trắng giữ độ sáng, vai sáng (highlight rolloff) chỉ bật khi tăng sáng / kéo vùng sáng, vùng tối/sáng giữ nguyên điểm đen–trắng,
// tương phản đường cong S (không cắt cụt 2 đầu), độ rực + tách tông né màu da.
const FS = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 v;uniform sampler2D t;
uniform float uExp,uCon,uHi,uSh,uTemp,uTint,uSat,uVib,uFade;
uniform vec3 uSC,uHC;uniform float uSA,uHA;
float lum(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
void main(){
  vec3 c=texture2D(t,v).rgb;
  vec3 L=pow(max(c,0.),vec3(2.2));
  vec3 wb=vec3(exp2(uTemp*.6),exp2(-uTint*.4),exp2(-uTemp*.6));
  wb/=lum(wb);
  L*=wb*exp2(uExp*1.2);
  float rw=clamp(max(uExp,0.)*3.+max(-uHi,0.)*2.,0.,1.);
  vec3 ov=max(L-.75,0.);
  L=mix(L,min(L,.75)+.25*(1.-exp(-ov/.25)),rw);
  c=pow(max(L,0.),vec3(1./2.2));
  float l=lum(c);
  float l2=l+uSh*.5*l*(1.-l)*(1.-l)+uHi*.5*l*l*(1.-l);
  c*=l2/max(l,.0001);
  c=clamp(c,0.,1.);
  float k=clamp(uCon,-1.,1.)*.85;
  c=c+k*(c-.5)*(1.-abs(2.*c-1.));
  l=lum(c);
  float mx=max(c.r,max(c.g,c.b));float mn=min(c.r,min(c.g,c.b));float s=mx-mn;
  float hue=(c.g-c.b)/max(s,.0001);
  float skin=step(c.b,c.g)*step(c.g,c.r)*(1.-smoothstep(.12,.3,abs(hue-.42)))*smoothstep(.04,.12,s)*(1.-smoothstep(.55,.8,s/max(mx,.0001)));
  float vb=uVib*(1.-s)*(1.-skin*.7);
  float sa=1.+uSat*(1.-skin*.35*step(0.,uSat))+vb;
  c=mix(vec3(l),c,max(0.,sa));
  float sw=1.-smoothstep(0.,.6,l);float hw=smoothstep(.4,1.,l);
  c+=((uSC-lum(uSC))*uSA*sw+(uHC-lum(uHC))*uHA*hw)*.6*(1.-skin*.5);
  c=c*(1.-uFade*.12)+uFade*.08;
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
// WebGL chạy bằng CPU (Chrome chặn card đồ hoạ → SwiftShader, máy ảo llvmpipe): đo 9/12 ~100 ms/khung 1080×1920 → xem nhanh giật.
// Khi đó XEM NHANH dùng bộ lọc canvas (nhanh, gần đúng), XUẤT vẫn dùng WebGL (đúng màu, không cần thời gian thực). DV_FORCE_GL = kiểm thử.
let soft = null;
export function softGl() {
  if (soft !== null) return soft;
  if (!initGl()) return (soft = false);
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const r = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    soft = /swiftshader|llvmpipe|softpipe|software|microsoft basic render/i.test(r) && !globalThis.DV_FORCE_GL;
  } catch (e) {
    soft = false;
  }
  return soft;
}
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
export function applyGrade(ctx, gp, exporting = false) {
  const cv = ctx.canvas;
  if (!cv?.width) return;
  if (!initGl() || (!exporting && softGl())) return fallback(ctx, gp);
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
  // tương phản: trộn ảnh với CHÍNH NÓ kiểu overlay (overlay với xám giữa không làm gì)
  if (gp.contrast > 0.01) {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'overlay';
    ctx.globalAlpha = Math.min(0.6, gp.contrast * 0.6);
    ctx.drawImage(ctx.canvas, 0, 0);
    ctx.restore();
  } else if (gp.contrast < -0.01) f('source-over', '#808080', -gp.contrast * 0.25);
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
  // phơi sáng: trung vị độ sáng (ảnh hiển thị) nằm trong vùng 0,40–0,58 thì giữ (cảnh sáng/tối có chủ ý); tối quá → kéo lên 0,46,
  // sáng quá → hạ nhẹ về 0,54 (hạ tối đa −0,35: cảnh nhà nhiều cửa sổ hạ mạnh là xỉn)
  const target = st.p50 < 0.4 ? 0.46 : st.p50 > 0.58 ? 0.54 : st.p50;
  if (st.p50 > 0.02) fix.exposure = clamp((Math.log2(Math.pow(target, 2.2) / Math.pow(st.p50, 2.2)) / 1.2) * 0.85, -0.35, 0.7);
  // vùng sáng đã sát cháy → bớt tăng sáng
  if (fix.exposure > 0 && st.p98 > 0.94) fix.exposure *= 0.5;
  if (st.rgb) {
    const [R, G, B] = st.rgb;
    // khớp shader (ánh sáng tuyến tính): R·2^(0,6t) = B·2^(−0,6t) → t = log2(B/R)/1,2 ; G·2^(−0,4k) = (R+B)/2 → k = log2(2G/(R+B))/0,4
    if (R > 1e-4 && B > 1e-4 && G > 1e-4) {
      fix.temp = clamp(Math.log2(B / R) / 1.2, -1, 1) * (1 - keep);
      fix.tint = clamp(Math.log2((2 * G) / (R + B)) / 0.4, -0.6, 0.6) * (1 - keep);
    }
  }
  // dải sáng hẹp (ảnh bệt, xám) → thêm tương phản
  const range = st.p98 - st.p02;
  if (range < 0.72) fix.contrast = clamp((0.72 - range) * 0.9, 0, 0.25);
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
    // lấy tối đa 8 ảnh rải đều cả cảnh (không chỉ 8 ảnh đầu)
    const n = s.thumbs.length;
    const pick = n <= 8 ? s.thumbs : Array.from({length: 8}, (_, i) => s.thumbs[Math.floor(((i + 0.5) * n) / 8)]);
    for (const u of pick) {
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
