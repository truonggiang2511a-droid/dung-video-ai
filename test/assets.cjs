// KIỂM “Tạo tài nguyên bằng AI” (giai đoạn 2, js/assets.js + asset-core.js) — máy chủ thật worker.js + AI giả:
//   GEN_MEDIA=/tmp/gd2media/ APP_AI=1 node test/gen-server.mjs 8802 &
//   node test/assets.cjs 1440 900      (hoặc 390 844; EXPORT=1 xuất 720p → test/assets-out.mp4)
// Ảnh: test/assets-<khổ>-*.png
const {chromium} = require('playwright');
const fs = require('fs');
const FILE = process.env.FILE || '/tmp/gd2media/main.mp4';
const OAI_KEY = 'sk-proj-test0123456789abcdefghij';
(async () => {
  const w = +(process.argv[2] || 1440), h = +(process.argv[3] || 900);
  const tag = `${w}x${h}`;
  const mob = w < 900;
  const URL = process.env.URL || 'http://localhost:8802/';
  const b = await chromium.launch();
  const ctx = await b.newContext({viewport: {width: w, height: h}, deviceScaleFactor: mob ? 2 : 1, hasTouch: mob, isMobile: mob});
  const p = await ctx.newPage();
  const errs = [];
  let dialogs = 0;
  p.on('pageerror', (e) => errs.push('PAGEERR ' + e.message));
  p.on('dialog', (d) => (dialogs++, d.dismiss()));
  let fails = 0;
  const ok = (c, m) => (console.log((c ? '✅ ' : '❌ ') + m), c || fails++);
  await p.goto(URL);
  await p.evaluate(() => localStorage.clear());
  await p.goto(URL);
  await p.waitForTimeout(800);
  const fc = p.waitForEvent('filechooser');
  await p.click((await p.locator('#home').isVisible()) ? '#btnNew' : '.drop.main');
  await (await fc).setFiles(FILE);
  await p.waitForFunction(() => window.__dv?.p?.main, null, {timeout: 60000});
  await p.waitForTimeout(1200);
  const openMine = async () => {
    if (mob) {
      await p.evaluate(() => document.querySelector('#side').classList.remove('open', 'peek'));
      await p.waitForTimeout(350);
      if (await p.locator('#dock [data-act="deselect"]').isVisible().catch(() => false)) await p.click('#dock [data-act="deselect"]');
      await p.click('#dockTools [data-lib="mine"]');
    } else {
      await p.click('#side [data-tab="media"]');
      await p.click('[data-libtab="mine"]');
    }
    await p.waitForSelector('.mk');
  };
  const openEdit = () => p.evaluate(() => {
    document.querySelector('#side').classList.add('open');
    document.querySelector('#side [data-tab="edit"]').click();
  });
  const make = async (kind, prompt, at) => {
    await openMine();
    await p.evaluate((t) => window.__dv.seek(t), at);
    await p.click(`[data-mkkind="${kind}"]`);
    await p.fill('#mkPrompt', prompt);
    const t0 = Date.now();
    await p.click('[data-mkgo]');
    await p.waitForFunction(() => !document.querySelector('[data-mkgo]')?.disabled && (document.querySelector('.mk-last') || document.querySelector('.mk-err')), null, {timeout: 30000, polling: 100});
    const err = await p.locator('.mk-err').textContent().catch(() => '');
    const ms = Date.now() - t0;
    if (err) return {err, ms};
    await p.screenshot({path: `test/assets-${tag}-make-${kind}.png`});
    const n0 = await p.evaluate(() => window.__dv.p.texts.length + window.__dv.p.stickers.length);
    await p.evaluate(() => document.querySelector('.mk-last [data-mkins]').click());
    await p.waitForFunction((n) => window.__dv.p.texts.length + window.__dv.p.stickers.length > n, n0, {polling: 100});
    return {ms, it: await p.evaluate(() => {
      const s = window.__dv.sel;
      const list = s.type === 'text' ? window.__dv.p.texts : window.__dv.p.stickers;
      return list.find((x) => x.id === s.id);
    })};
  };
  // đếm điểm ảnh gần màu c trong khung xem (đọc từ canvas thật của khung xem)
  const countColor = (hex, tol = 40) =>
    p.evaluate(([hex, tol]) => {
      const c = document.querySelector('#cv');
      const g = c.getContext('2d');
      const d = g.getImageData(0, 0, c.width, c.height).data;
      const r = parseInt(hex.slice(1, 3), 16), gg = parseInt(hex.slice(3, 5), 16), bb = parseInt(hex.slice(5, 7), 16);
      let n = 0;
      for (let i = 0; i < d.length; i += 16) if (Math.abs(d[i] - r) < tol && Math.abs(d[i + 1] - gg) < tol && Math.abs(d[i + 2] - bb) < tol) n++;
      return n;
    }, [hex, tol]);
  const frame = async (t, name) => {
    await p.evaluate((t) => window.__dv.seek(t), t);
    await p.waitForTimeout(700);
    await p.locator('#cv').screenshot({path: `test/assets-${tag}-${name}.png`});
  };

  // 1. CHỮ MẪU
  const tx = await make('text', 'Chữ GIẢM 50% đỏ nổi bật kiểu sale', 1);
  ok(tx.it && tx.it.main === 'GIẢM 50%' && tx.it.font === 'bungee400' && tx.it.style === 'neon' && tx.it.motion === 'stamp', `AI tạo chữ mẫu → p.texts: “${tx.it?.lead} / ${tx.it?.main} / ${tx.it?.sign}” font ${tx.it?.font}, kiểu ${tx.it?.style}, ${tx.it?.motion}`);
  // sửa bằng bảng chữ có sẵn: đổi chữ + màu
  await openEdit();
  await p.fill('#insp [data-k="main"]', 'GIẢM 70%');
  await p.click('#insp [data-set="color"][data-v="#2ad46a"]');
  const tx2 = await p.evaluate((id) => window.__dv.p.texts.find((x) => x.id === id), tx.it.id);
  ok(tx2.main === 'GIẢM 70%' && tx2.color === '#2ad46a', 'sửa chữ mẫu AI tạo bằng bảng chữ: chữ → “GIẢM 70%”, màu → xanh lá');
  await p.click('#insp [data-asavetext]');
  await p.waitForTimeout(300);
  ok(await p.evaluate(async () => (await window.__assets.listMine()).some((r) => r.kind === 'text' && r.item.main === 'GIẢM 70%')), '“Lưu thành chữ mẫu của tôi” → có trong Của tôi');
  await frame(2.2, 'frame-text');

  // 2. ICON
  const ic = await make('icon', 'Ngôi nhà có trái tim', 4);
  ok(ic.it?.kind === 'svg' && ic.it.sub === 'icon' && /currentColor/.test(ic.it.svg), `AI tạo icon → sticker svg (${ic.it?.svg.length} ký tự)`);
  await frame(4.8, 'frame-icon-white');
  const or0 = await countColor('#ff8a1f', 30);
  await openEdit();
  await p.click('#insp [data-set="color"][data-v="#ff8a1f"]');
  await p.evaluate(() => {
    const r = document.querySelector('#insp [data-num="size"]');
    r.value = '1.6';
    r.dispatchEvent(new Event('input', {bubbles: true}));
  });
  await frame(4.8, 'frame-icon-orange');
  const or1 = await countColor('#ff8a1f', 30);
  const ic2 = await p.evaluate((id) => window.__dv.p.stickers.find((x) => x.id === id), ic.it.id);
  ok(ic2.color === '#ff8a1f' && ic2.size === 1.6 && or1 > or0 + 50, `đổi màu icon cam + cỡ 160% → khung xem có điểm ảnh cam ${or0} → ${or1}`);

  // 3. HÌNH MINH HOẠ VECTOR
  const il = await make('illus', 'Ngôi nhà mái đỏ có cây xanh', 7);
  ok(il.it?.kind === 'svg' && il.it.sub === 'illus', `AI tạo hình minh hoạ → sticker svg`);
  await frame(7.8, 'frame-illus');
  const red0 = await countColor('#e8453c', 25);
  await openEdit();
  const pal = await p.$$eval('#insp [data-acol]', (a) => a.map((x) => x.dataset.acol));
  await p.evaluate(() => {
    const i = document.querySelector('#insp [data-acol="#e8453c"]');
    i.value = '#2f8cff';
    i.dispatchEvent(new Event('change', {bubbles: true}));
  });
  await frame(7.8, 'frame-illus-recolor');
  const red1 = await countColor('#e8453c', 25);
  const blue1 = await countColor('#2f8cff', 25);
  ok(pal.length >= 4 && red0 > 50 && red1 < red0 / 5 && blue1 > red0 / 2, `bảng màu hình ${pal.length} màu; đổi mái đỏ → xanh: đỏ ${red0} → ${red1}, xanh ${blue1}`);

  // 4. SVG ĐỘC bị lọc sạch
  await openMine();
  await p.click('[data-mkkind="illus"]');
  await p.fill('#mkPrompt', 'hình độc');
  await p.click('[data-mkgo]');
  await p.waitForFunction(() => document.querySelector('.mk-last') && !document.querySelector('[data-mkgo]')?.disabled, null, {timeout: 30000});
  const evil = await p.evaluate(async () => (await window.__assets.listMine())[0]);
  const bad = /script|onload|onclick|javascript|foreignObject|href|style|url\(|<image|<use|<a[\s>]/i.test(evil.svg);
  ok(!bad && evil.dropped > 5 && /<circle/.test(evil.svg) && /<path/.test(evil.svg), `SVG độc lọc sạch: bỏ ${evil.dropped} thẻ/thuộc tính, còn: ${evil.svg.slice(0, 160)}…`);
  await p.click('.mk-last [data-mkins] >> nth=0');
  await p.waitForTimeout(800);
  ok(dialogs === 0, 'không hộp thoại alert nào chạy');

  // 5. ẢNH MINH HOẠ AI (khoá OpenAI giả, nền trong suốt)
  await p.evaluate((k) => localStorage.setItem('dv.keys', JSON.stringify({openai: {key: k, ok: true, at: Date.now()}})), OAI_KEY);
  const im = await make('uimg', 'Hộp quà đỏ thắt nơ vàng', 10);
  ok(im.it?.kind === 'uimg' && /^data:image\/png/.test(im.it.thumb || ''), `ảnh minh hoạ AI → sticker uimg` + (im.err ? ' LỖI ' + im.err : ''));
  await frame(10.8, 'frame-uimg');
  const og = await countColor('#ffa500', 30);
  ok(og > (mob ? 40 : 100), `ảnh nền trong suốt vẽ lên khung: ${og} điểm cam`);

  // 6. SKILL chat: /tao icon ngôi nhà màu cam
  if (mob) await p.click('#dock [data-act="deselect"]').catch(() => {});
  await p.evaluate(() => window.__dv.seek(13));
  if (!(await p.locator('#chatIn').isVisible())) await p.locator('#side [data-tab="chat"]').click().catch(() => {});
  if (mob) await p.click('#dock [data-act="closeSheet"]').catch(() => {});
  const ns0 = await p.evaluate(() => window.__dv.p.stickers.length);
  await p.fill('#chatIn', '/tao icon ngôi nhà màu cam');
  await p.press('#chatIn', 'Enter');
  await p.waitForFunction((n) => window.__dv.p.stickers.length > n && !window.__dv.busy, ns0, {timeout: 30000});
  const sk = await p.evaluate(() => ({s: window.__dv.p.stickers.slice(-1)[0], skill: window.__dv.skill}));
  ok(sk.skill === 'taonguyen' && sk.s.kind === 'svg' && sk.s.color === '#ff8a1f', `“/tao icon ngôi nhà màu cam” → skill ${sk.skill}, icon svg màu ${sk.s.color} tại ${sk.s.start.toFixed(1)} s`);
  await p.screenshot({path: `test/assets-${tag}-chat.png`});
  // câu thường khi skill bật
  const ns1 = await p.evaluate(() => window.__dv.p.texts.length);
  await p.fill('#chatIn', 'tạo chữ mẫu chốt đơn');
  await p.press('#chatIn', 'Enter');
  await p.waitForFunction((n) => window.__dv.p.texts.length > n && !window.__dv.busy, ns1, {timeout: 30000});
  ok(true, 'chat “tạo chữ mẫu chốt đơn” khi skill bật → thêm chữ mẫu');

  // 7. TẢI LẠI TRANG: Của tôi + hình trong dự án còn
  await p.waitForTimeout(900); // chờ lưu
  const before = await p.evaluate(() => ({n: window.__dv.p.stickers.filter((s) => s.kind === 'svg' || s.kind === 'uimg').length, id: window.__dv.p.id}));
  await p.reload();
  await p.waitForTimeout(1200);
  if (await p.locator('#home').isVisible()) await p.click(`[data-open="${before.id}"], .pcard >> nth=0`).catch(() => {});
  await p.waitForFunction(() => window.__dv?.p?.main, null, {timeout: 30000});
  await p.waitForTimeout(800);
  await openMine();
  await p.waitForFunction(() => document.querySelectorAll('#mkGrid .mk-it').length > 0, null, {timeout: 10000});
  const nMine = await p.locator('#mkGrid .mk-it').count();
  const after = await p.evaluate(() => window.__dv.p.stickers.filter((s) => s.kind === 'svg' || s.kind === 'uimg').length);
  await p.screenshot({path: `test/assets-${tag}-mine.png`});
  ok(nMine >= 6 && after === before.n, `tải lại trang: Của tôi còn ${nMine} món, dự án còn ${after}/${before.n} hình AI`);
  await frame(7.8, 'frame-reload-illus');
  ok((await countColor('#2f8cff', 25)) > 50, 'sau tải lại hình minh hoạ vẫn giữ màu đã đổi (mái xanh)');
  // xoá 1 món
  await p.click('#mkGrid [data-mkdel] >> nth=0');
  await p.waitForTimeout(300);
  ok((await p.locator('#mkGrid .mk-it').count()) === nMine - 1, 'xoá 1 món khỏi Của tôi');
  // bảng sửa hình
  await p.evaluate(() => {
    const s = window.__dv.p.stickers.find((x) => x.kind === 'svg' && x.sub === 'illus');
    window.__dv.seek(s.start + 0.5);
  });
  const sid = await p.evaluate(() => window.__dv.p.stickers.find((x) => x.kind === 'svg' && x.sub === 'illus').id);
  await p.evaluate((id) => document.querySelector(`.clip[data-id="${id}"]`)?.click(), sid);
  await p.waitForTimeout(300);
  await openEdit();
  await p.waitForTimeout(300);
  await p.screenshot({path: `test/assets-${tag}-inspector.png`});
  // Nhờ AI vẽ lại
  if (await p.locator('#aRedraw').isVisible()) {
    await p.fill('#aRedraw', 'thêm ống khói');
    await p.click('[data-aredraw]');
    await p.waitForFunction((id) => window.__dv.p.stickers.find((x) => x.id === id)?.colors && !Object.keys(window.__dv.p.stickers.find((x) => x.id === id).colors).length, sid, {timeout: 20000}).catch(() => {});
    ok(await p.evaluate((id) => Object.keys(window.__dv.p.stickers.find((x) => x.id === id).colors || {}).length === 0, sid), '“Nhờ AI vẽ lại” thay SVG (gửi SVG cũ + yêu cầu)');
  } else ok(false, 'không thấy ô Nhờ AI vẽ lại');

  // 8. XUẤT 720p
  if (process.env.EXPORT) {
    if (mob) await p.click('#dock [data-act="deselect"]').catch(() => {});
    await p.click('#btnExport');
    await p.waitForTimeout(300);
    await p.click('#dlg [data-v="1"]').catch(() => {});
    await p.waitForSelector('#xres');
    await p.click('#xres [data-r="720"]');
    await p.click('#exp [data-x="go"]');
    const t0 = Date.now();
    await p.waitForSelector('.xvid, .err', {timeout: 300000});
    console.log('EXPORT_SEC', (Date.now() - t0) / 1000);
    if (!(await p.locator('.err').count())) {
      const b64 = await p.evaluate(async () => {
        const a = new Uint8Array(await (await fetch(document.querySelector('.xvid').src)).arrayBuffer());
        let s = '';
        for (let i = 0; i < a.length; i += 32768) s += String.fromCharCode(...a.subarray(i, i + 32768));
        return btoa(s);
      });
      fs.writeFileSync('test/assets-out.mp4', Buffer.from(b64, 'base64'));
      ok(true, 'xuất xong test/assets-out.mp4');
    } else ok(false, 'xuất lỗi ' + (await p.locator('.err').innerText()));
  }
  const log = await (await fetch(URL + 'api/_log')).json();
  console.log('AI gọi:', JSON.stringify(log.filter((x) => /app-ai|openai/.test(x[0])).map((x) => x.slice(0, 6))));
  ok(!errs.length, 'không lỗi trang ' + errs.join(' | '));
  await b.close();
  process.exit(fails ? 1 : 0);
})();
