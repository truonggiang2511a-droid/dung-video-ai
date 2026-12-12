// KIỂM TẦNG CHỮ "LUỒN SAU NGƯỜI" (render.js): mask người tự tạo → chữ trong vùng người phải bị CHE,
// chữ ngoài vùng người phải hiện. Không cần mô hình ONNX — kiểm đúng logic ghép lớp.
const {chromium} = require('playwright');

(async () => {
  const b = await chromium.launch();
  const pg = await b.newPage({viewport: {width: 900, height: 700}});
  const errs = [];
  pg.on('pageerror', (e) => errs.push(String(e)));
  await pg.goto('http://localhost:8790/', {waitUntil: 'load'});
  await pg.waitForFunction(() => window.__render?.drawFrame, null, {timeout: 20000});

  const out = await pg.evaluate(async () => {
    const {drawFrame, setFormat} = window.__render;
    setFormat('9:16');
    const W = 1080, H = 1920;
    // video chính giả: nền xanh đậm + khối "người" xanh lá giữa khung
    const main = document.createElement('canvas');
    main.width = W; main.height = H;
    const g = main.getContext('2d');
    g.fillStyle = '#204060'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#2ad46a'; g.fillRect(W * 0.3, H * 0.3, W * 0.4, H * 0.45);
    // mask người: vùng trắng alpha đúng chỗ khối xanh lá
    const matte = document.createElement('canvas');
    matte.width = W; matte.height = H;
    const mg = matte.getContext('2d');
    mg.fillStyle = 'rgba(255,255,255,1)';
    mg.fillRect(W * 0.3, H * 0.3, W * 0.4, H * 0.45);
    // dự án nhỏ: 2 chữ behind — 1 giữa người (bị che), 1 trên đầu ngoài người (hiện)
    const p = {
      main: {src: 'x', segs: [{in: 0, out: 5}]},
      sources: {},
      broll: [],
      texts: [
        {id: 't1', main: 'SAU LƯNG', style: 'box', motion: 'pop', behind: true, start: 0, dur: 3, x: 0.5, y: 0.52, color: '#ffc61a', size: 1},
        {id: 't2', main: 'TRÊN ĐẦU', style: 'box', motion: 'pop', behind: true, start: 0, dur: 3, x: 0.5, y: 0.12, color: '#ff2a2a', size: 1},
      ],
      stickers: [], zooms: [], sfx: [],
      subs: {on: false}, cta: {on: false},
      look: {filter: 'none', amt: 0.6, vignette: 0, grain: 0},
    };
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    drawFrame(ctx, p, 1.2, {main: {img: main, w: W, h: H}, broll: {}, matte}, {});
    const px = (x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data.slice(0, 3));
    return {
      trongNguoi_text: px(W * 0.5, H * 0.52), // chữ t1 nằm giữa người → phải là XANH LÁ (bị che)
      ngoiNguoi_text: px(W * 0.5, H * 0.12), // chữ t2 ngoài người → phải đỏ/hộp màu (hiện)
    };
  });
  console.log('PIXELS', JSON.stringify(out));
  const [r1, g1, b1] = out.trongNguoi_text;
  const che = g1 > 120 && r1 < 120; // xanh lá #2ad46a
  const [r2, g2, b2] = out.ngoiNguoi_text;
  const hien = r2 > 150; // hộp vàng/đỏ
  console.log(che && hien ? 'PASS: chữ trong người bị che, ngoài người hiện' : `FAIL trongNguoi=${out.trongNguoi_text} ngoaiNguoi=${out.ngoiNguoi_text}`);
  if (errs.length) console.log('PAGEERR', errs.slice(0, 3));
  await b.close();
  process.exit(che && hien && !errs.length ? 0 : 1);
})();
