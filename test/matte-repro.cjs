// So sánh CÓ mask vs KHÔNG mask ở cùng 1 khung (T=1,2 s): những điểm chữ đổi màu khi bật behind
// = chữ đang bị người che → tính năng đúng. Khác biệt ở đâu in rõ ra.
const {chromium} = require('playwright');

(async () => {
  const b = await chromium.launch({args: ['--autoplay-policy=no-user-gesture-required']});
  const ctx = await b.newContext({viewport: {width: 1280, height: 900}, deviceScaleFactor: 1});
  const pg = await ctx.newPage();
  const errs = [];
  pg.on('pageerror', (e) => errs.push(e.message.slice(0, 150)));
  await pg.goto('http://localhost:8791/', {waitUntil: 'load'});
  await pg.waitForTimeout(800);
  const fc = pg.waitForEvent('filechooser');
  await pg.click((await pg.locator('#home').isVisible()) ? '#btnNew' : '.drop.main');
  await (await fc).setFiles('D:/home/claude/testmedia/person.mp4');
  await pg.waitForFunction(() => window.__dv?.p?.main, null, {timeout: 30000});
  await pg.waitForTimeout(1000);

  const snap = () =>
    pg.evaluate(() => {
      const cv = document.querySelector('#cv') || document.querySelector('canvas');
      const g = cv.getContext('2d');
      const W = cv.width, H = cv.height;
      const pts = [];
      for (let y = 0.1; y <= 0.75; y += 0.05)
        for (let x = 0.25; x <= 0.75; x += 0.05)
          pts.push([x, y, Array.from(g.getImageData(Math.round(x * W), Math.round(y * H), 1, 1).data.slice(0, 3))]);
      return pts;
    });

  const r = await pg.evaluate(async () => {
    const ed = window.__dv, pl = ed.player, p = ed.p;
    p.texts.push({id: 't1', main: 'SAU NGƯỜI', style: 'box', motion: 'pop', behind: true, start: 0.5, dur: 2.5, x: 0.5, y: 0.42, color: '#00e5ff', size: 1});
    pl.pause?.();
    pl.T = 1.2;
    pl.dirty = true;
    const t0 = Date.now();
    while (Date.now() - t0 < 8000 && !(pl._matteCache && pl._matteCache.size)) await new Promise((r2) => setTimeout(r2, 250));
    await new Promise((r2) => setTimeout(r2, 900)); // vẽ lại 1 lần nữa với mask có sẵn
    return {cache: pl._matteCache ? pl._matteCache.size : 0};
  });
  const A = await snap(); // CÓ mask (behind bật, người che chữ)
  await pg.evaluate(() => {
    const ed = window.__dv, pl = ed.player;
    ed.p.texts[0].behind = false;
    ed.p._rev++;
    pl.dirty = true;
  });
  await pg.waitForTimeout(500);
  const B = await snap(); // không mask — chữ hiện bình thường
  let che = 0, hien = 0;
  const vi = [];
  for (let i = 0; i < A.length; i++) {
    const d = Math.abs(A[i][2][0] - B[i][2][0]) + Math.abs(A[i][2][1] - B[i][2][1]) + Math.abs(A[i][2][2] - B[i][2][2]);
    if (d > 40) {
      hien++;
      vi.push([A[i][0], A[i][1], B[i][2], A[i][2]]);
    }
  }
  console.log('REPRO2', JSON.stringify({cache: r.cache, soDiemKhac: hien, mau: vi.slice(0, 6)}, null, 0));
  await pg.screenshot({path: 'test/matte-repro2.png'});
  console.log(errs.length ? 'PAGEERR ' + errs[0] : 'khong loi trang');
  await b.close();
})();
