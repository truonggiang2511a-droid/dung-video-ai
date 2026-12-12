// Kiểm thử SKILL (giai đoạn 1): Chỉnh màu (tự cân màu, Trước/Sau, lệnh tiếng Việt, khoá phạm vi, xuất thật, không WebGL) + 5 skill còn lại.
// Chạy: python3 -m http.server 8801 --directory site & ; node test/skills.cjs [rộng cao]
// Media: /tmp/gd1media (aroll.mp4 + cảnh “Bep.mp4” ám vàng tối + “Phong khach.mp4” ám xanh) — tạo bằng ffmpeg, xem CLAUDE.md nhật ký 9/12.
// BROWSER=webkit → đo ms/khung trên WebKit (≈ Safari). EXPORT=0 bỏ xuất.
const pw = require('playwright');
const fs = require('fs');
const {execSync} = require('child_process');
const M = process.env.MEDIA || '/tmp/gd1media/';
const URL = process.env.URL || 'http://127.0.0.1:8801/';
const ok = (c, m) => console.log((c ? '✅ ' : '❌ ') + m);
(async () => {
  const w = +(process.argv[2] || 1440), h = +(process.argv[3] || 900);
  const bt = pw[process.env.BROWSER || 'chromium'];
  const b = await bt.launch(process.env.BROWSER === 'webkit' ? {} : {args: ['--autoplay-policy=no-user-gesture-required', '--use-gl=swiftshader', '--enable-unsafe-swiftshader']});
  const ctx = await b.newContext({viewport: {width: w, height: h}, deviceScaleFactor: 1, hasTouch: w < 900, isMobile: w < 900});
  const p = await ctx.newPage();
  const logs = [];
  p.on('console', (m) => { if (['error', 'warning'].includes(m.type())) logs.push(m.type() + ': ' + m.text().slice(0, 200)); });
  p.on('pageerror', (e) => logs.push('PAGEERR ' + e.message));
  // máy ảo không có card đồ hoạ (SwiftShader) → app tự cho xem nhanh dùng bộ lọc canvas; ép WebGL để kiểm đúng đường chạy trên máy thật
  await p.addInitScript(() => {
    window.DV_FORCE_GL = true;
    addEventListener('DOMContentLoaded', () => document.head.insertAdjacentHTML('beforeend', '<style>.toast{display:none!important}</style>'));
  });
  await p.goto(URL);
  await p.waitForTimeout(800);
  let fc = p.waitForEvent('filechooser');
  await p.click((await p.locator('#home').isVisible()) ? '#btnNew' : '.drop.main');
  await (await fc).setFiles(M + 'aroll.mp4');
  await p.waitForFunction(() => window.__dv?.p?.main, null, {timeout: 30000});
  fc = p.waitForEvent('filechooser');
  await p.click('.tl-add[data-add="broll"]');
  await (await fc).setFiles([M + 'Bep.mp4', M + 'Phong khach.mp4']);
  await p.waitForFunction(() => Object.values(window.__dv.p.sources).filter((s) => s.kind === 'broll' && s.thumbs?.length).length === 2 && window.__dv.p.sources[window.__dv.p.main.src].thumbs?.length, null, {timeout: 60000});
  // đặt 1 cảnh phụ (Bep) lên timeline 3–7 s để thấy cân màu giữa 2 cảnh
  await p.evaluate(() => {
    const d = window.__dv;
    const s = Object.values(d.p.sources).find((x) => x.name === 'Bep');
    d.p.broll.push({id: 'bt1', src: s.id, start: 3, dur: 4, in: 0, trans: 'fade', locked: false});
    d.p.genre = 'bds';
    d.changed(true);
  });
  await p.waitForTimeout(1500);
  const hasGl = await p.evaluate(() => window.__dvGrade.hasWebGl());
  ok(hasGl, 'WebGL có: ' + hasGl);

  // 1) /mau → tự cân màu
  await p.fill('#chatIn', '/mau');
  await p.press('#chatIn', 'Enter');
  await p.waitForFunction(() => window.__dv.p.grade && !window.__dv.busy, null, {timeout: 60000});
  await p.waitForTimeout(600);
  const st1 = await p.evaluate(() => {
    const d = window.__dv;
    return {skill: d.skill, grade: d.p.grade, srcs: Object.values(d.p.sources).map((s) => ({name: s.name, kind: s.kind, fix: s.fix || null, p50: s.stats && +s.stats.p50.toFixed(2), rgb: s.stats?.rgb?.map((x) => +x.toFixed(3))})), reply: [...document.querySelectorAll('.msg')].pop()?.textContent.slice(0, 300)};
  });
  console.log('AUTO', JSON.stringify(st1, null, 0));
  ok(st1.skill === 'mau', 'skill mau đang bật');
  ok(st1.grade?.look === 'bdssang', 'look theo thể loại BĐS = bdssang (' + st1.grade?.look + ')');
  const bep = st1.srcs.find((s) => s.name === 'Bep');
  ok(bep?.fix && bep.fix.temp < -0.1, 'cảnh Bếp ám vàng → temp âm ' + JSON.stringify(bep?.fix));
  const pk = st1.srcs.find((s) => s.name === 'Phong khach');
  ok(pk?.fix && pk.fix.temp > 0.05 && pk.fix.exposure < 0, 'cảnh Phòng khách ám xanh + sáng quá → temp dương, exposure âm ' + JSON.stringify(pk?.fix));
  ok(/Cảnh “Bep”/.test(st1.reply || ''), 'trả lời nói từng cảnh');

  // 2) Kho › Skill → bảng Chỉnh màu, ảnh Trước / Sau
  await p.evaluate(() => {
    window.__dv.libTab = 'skill';
  });
  await p.click('[data-tab="media"], [data-pane-btn="media"], button[data-side="media"]').catch(() => {});
  await p.fill('#chatIn', '/skill');
  await p.press('#chatIn', 'Enter');
  await p.waitForSelector('.skl-panel .mau', {timeout: 8000});
  await p.waitForTimeout(800);
  await p.evaluate(() => window.__dv.seek(4.5));
  await p.waitForTimeout(1200);
  const looks = await p.locator('.mau-lk').count();
  ok(looks === 13, 'lưới look: ' + looks + ' ô (12 look + Không look)');
  const thumbLit = await p.evaluate(() => {
    const c = document.querySelector('canvas[data-mlp="tealorange"]');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let s = 0;
    for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2];
    return s / (d.length / 4) / 3;
  });
  ok(thumbLit > 10, 'ảnh xem trước look có hình (độ sáng TB ' + thumbLit.toFixed(1) + ')');
  await p.locator('.skl-panel').scrollIntoViewIfNeeded();
  await p.screenshot({path: `test/skill-mau-panel-${w}.png`});
  await p.locator('#cv').screenshot({path: 'test/skill-mau-sau.png'});
  const ab = p.locator('[data-mau-ab]');
  await ab.scrollIntoViewIfNeeded();
  await p.waitForTimeout(200);
  const box = await ab.boundingBox();
  await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await p.mouse.down();
  await p.waitForTimeout(400);
  console.log('BYPASS khi giữ nút:', await p.evaluate(() => window.__dvGrade.gradeBypassed()));
  await p.locator('#cv').screenshot({path: 'test/skill-mau-truoc.png'});
  const cvStat = () => p.evaluate(() => {
    const c = document.querySelector('#cv');
    const t = document.createElement('canvas');
    t.width = 64; t.height = 114;
    const g = t.getContext('2d');
    g.drawImage(c, 0, 0, 64, 114);
    const d = g.getImageData(0, 0, 64, 114).data;
    let R = 0, G = 0, B = 0;
    for (let i = 0; i < d.length; i += 4) R += d[i], G += d[i + 1], B += d[i + 2];
    const n = d.length / 4;
    return [R / n, G / n, B / n].map((x) => +x.toFixed(1));
  });
  const before = await cvStat();
  await p.mouse.up();
  await p.waitForTimeout(400);
  const after = await cvStat();
  console.log('CẢNH BẾP 4,5 s — trung bình RGB trước', before, 'sau', after);
  ok(before[0] - before[2] > after[0] - after[2] + 5, 'Trước/Sau: cảnh Bếp bớt ám vàng (R−B ' + (before[0] - before[2]).toFixed(1) + ' → ' + (after[0] - after[2]).toFixed(1) + ')');
  

  // 3) thanh trượt: kéo Nhiệt độ màu → p.grade.temp đổi, by=user, Hoàn tác được
  const undo0 = await p.evaluate(() => window.__dv.history.undo.length);
  await p.evaluate(() => {
    const r = document.querySelector('[data-mg="temp"]');
    r.value = '0.3';
    r.dispatchEvent(new Event('input', {bubbles: true}));
    r.dispatchEvent(new Event('change', {bubbles: true}));
  });
  const sl = await p.evaluate(() => ({t: window.__dv.p.grade.temp, by: window.__dv.p.grade.by, u: window.__dv.history.undo.length}));
  ok(sl.t === 0.3 && sl.by === 'user' && sl.u === undo0 + 1, 'thanh trượt Nhiệt độ màu → temp 0,3, by user, +1 bước hoàn tác ' + JSON.stringify(sl));
  // bấm look
  await p.click('[data-mlook="tealorange"]');
  await p.waitForTimeout(300);
  ok((await p.evaluate(() => window.__dv.p.grade.look)) === 'tealorange', 'bấm look Điện ảnh xanh–cam');
  // tắt cân màu cảnh Bếp
  await p.evaluate(() => {
    const id = Object.values(window.__dv.p.sources).find((x) => x.name === 'Bep').id;
    const c = document.querySelector(`[data-mfix="${id}"]`);
    c.click();
  });
  await p.waitForTimeout(300);
  ok(await p.evaluate(() => !Object.values(window.__dv.p.sources).find((x) => x.name === 'Bep').fix), 'tắt cân màu riêng cảnh Bếp');
  await p.evaluate(() => document.querySelector('#btnUndo').click());
  await p.waitForTimeout(300);
  ok(await p.evaluate(() => !!Object.values(window.__dv.p.sources).find((x) => x.name === 'Bep').fix), 'Hoàn tác → cân màu cảnh Bếp trở lại');

  // 4) lệnh tiếng Việt (không có /api → bộ hiểu lệnh trên máy)
  const say = async (q) => {
    await p.fill('#chatIn', q);
    await p.press('#chatIn', 'Enter');
    await p.waitForTimeout(300);
    await p.waitForFunction(() => !window.__dv.busy, null, {timeout: 30000});
    await p.waitForTimeout(300);
    return p.evaluate(() => ({g: window.__dv.p.grade, texts: window.__dv.p.texts.length, reply: [...document.querySelectorAll('.msg')].pop()?.textContent.slice(0, 160)}));
  };
  let r = await say('ấm hơn một chút');
  ok(r.g.temp > 0.3 && r.g.temp < 0.42, 'ấm hơn một chút → temp ' + r.g.temp + ' · ' + r.reply);
  r = await say('màu kiểu Hàn Quốc');
  ok(r.g.look === 'hanquoc', 'kiểu Hàn → look ' + r.g.look);
  r = await say('sáng hơn nhiều và cửa sổ không cháy');
  ok(r.g.exposure > 0.2 && r.g.highlights < 0, 'sáng hơn nhiều + cửa sổ → exposure ' + r.g.exposure + ', highlights ' + r.g.highlights);
  const t0 = r.texts;
  r = await say('thêm chữ GIÁ TỐT');
  ok(r.texts === t0, 'skill Chỉnh màu + “thêm chữ GIÁ TỐT” → KHÔNG thêm chữ (' + t0 + ' → ' + r.texts + ') · ' + r.reply);
  r = await say('như phim');
  ok(r.g.look === 'tealorange', 'như phim → ' + r.g.look);
  await p.locator('#cv').screenshot({path: 'test/skill-mau-phim.png'});
  r = await say('đen trắng');
  ok(r.g.look === 'dentrang' && r.g.amt === 1, 'đen trắng → look dentrang 100%');
  await p.locator('#cv').screenshot({path: 'test/skill-mau-dentrang.png'});
  r = await say('như phim');

  // 5) đo ms/khung applyGrade (1080×1920) + màu da qua từng look
  const perf = await p.evaluate(() => {
    const G = window.__dvGrade;
    const c = document.createElement('canvas');
    c.width = 1080; c.height = 1920;
    const g = c.getContext('2d');
    g.drawImage(document.querySelector('#cv'), 0, 0, 1080, 1920);
    const gp = G.gradeParams({on: true, look: 'tealorange', amt: 0.8, temp: 0.1});
    for (let i = 0; i < 5; i++) G.applyGrade(g, gp, true);
    g.getImageData(0, 0, 1, 1);
    const t0 = performance.now();
    const N = 40;
    for (let i = 0; i < N; i++) {
      G.applyGrade(g, gp, true);
      g.getImageData(0, 0, 1, 1); // ép đợi GPU xong
    }
    const ms = (performance.now() - t0) / N;
    // nền so sánh: chép cả khung 1 lần + đọc 1 điểm (không chỉnh màu)
    const c0 = document.createElement('canvas');
    c0.width = 1080; c0.height = 1920;
    const g0 = c0.getContext('2d');
    const t1 = performance.now();
    for (let i = 0; i < N; i++) {
      g0.drawImage(c, 0, 0);
      g0.getImageData(0, 0, 1, 1);
    }
    const base = (performance.now() - t1) / N;
    // khổ xem nhanh máy tính (720×1280)
    c.width = 720; c.height = 1280;
    g.drawImage(document.querySelector('#cv'), 0, 0, 720, 1280);
    G.applyGrade(g, gp, true);
    const t2 = performance.now();
    for (let i = 0; i < N; i++) {
      G.applyGrade(g, gp, true);
      g.getImageData(0, 0, 1, 1);
    }
    const ms720 = (performance.now() - t2) / N;
    // màu da: 6 mảng da (sáng → tối) qua mọi look, đo lệch hue (độ) + bão hoà
    const skins = ['#f3d5c0', '#e8b896', '#d19a74', '#b07a55', '#8a5a3c', '#5c3a26'];
    const s = document.createElement('canvas');
    s.width = 60; s.height = 10;
    const sg = s.getContext('2d');
    const hue = (r, gg, b) => {
      const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b), d = mx - mn;
      if (!d) return 0;
      let hh = mx === r ? ((gg - b) / d) % 6 : mx === gg ? (b - r) / d + 2 : (r - gg) / d + 4;
      return (hh * 60 + 360) % 360;
    };
    const out = {};
    for (const L of [{key: 'none'}, ...G.LOOKS]) {
      skins.forEach((c2, i) => {
        sg.fillStyle = c2;
        sg.fillRect(i * 10, 0, 10, 10);
      });
      if (L.key !== 'none') G.applyGrade(sg, G.gradeParams({on: true, look: L.key, amt: 1}));
      const d = sg.getImageData(0, 0, 60, 10).data;
      out[L.key] = skins.map((_, i) => {
        const o = (5 * 60 + i * 10 + 5) * 4;
        return [Math.round(hue(d[o], d[o + 1], d[o + 2])), d[o], d[o + 1], d[o + 2]];
      });
    }
    return {ms: +ms.toFixed(2), base: +base.toFixed(2), ms720: +ms720.toFixed(2), skin: out};
  });
  console.log('APPLYGRADE_MS_PER_FRAME 1080x1920', perf.ms, '· 720x1280', perf.ms720, '· nền chép khung', perf.base);
  let worst = 0;
  for (const [k, arr] of Object.entries(perf.skin)) {
    if (k === 'dentrang' || k === 'none') continue;
    arr.forEach(([hh], i) => (worst = Math.max(worst, Math.abs(hh - perf.skin.none[i][0]))));
  }
  console.log('SKIN', JSON.stringify(perf.skin));
  ok(worst <= 12, 'da người qua 11 look màu: lệch hue lớn nhất ' + worst + '° (≤ 12°)');

  // 6) skill khác: phụ đề sửa chính tả, nhịp zoom giật, cảnh phụ êm
  await p.evaluate(() => {
    const d = window.__dv;
    d.p.transcript = {words: [['Xin', 0.2, 0.4], ['chào,', 0.4, 0.7], ['đây', 0.8, 1], ['là', 1, 1.1], ['Nhà', 1.2, 1.5], ['Sinh.', 1.5, 1.9], ['Nhà', 6, 6.3], ['Sinh', 6.3, 6.6], ['đẹp', 6.7, 7]].map(([w, s, e]) => ({w, s, e}))};
    d.p.main.segs = [{in: 0, out: 6}, {in: 7, out: 13}, {in: 14, out: 20}];
    d.changed(true);
  });
  r = await say('/phude sửa Nhà Sinh thành Nhà Xinh');
  const ws = await p.evaluate(() => window.__dv.p.transcript.words.map((x) => x.w).join(' '));
  ok(/Nhà Xinh\. Nhà Xinh đẹp/.test(ws), 'phụ đề sửa chính tả: ' + ws);
  r = await say('phụ đề kiểu hộp màu');
  ok((await p.evaluate(() => window.__dv.p.subs.style)) === 'box', 'phụ đề kiểu hộp màu');
  const z0 = await p.evaluate(() => window.__dv.p.zooms.length);
  r = await say('/nhip');
  const z1 = await p.evaluate(() => window.__dv.p.zooms.filter((z) => z.kind === 'punch').length);
  ok(z1 > 0 && (await p.evaluate(() => window.__dv.skill)) === 'nhip', `/nhip → ${z1} zoom giật che chỗ cắt (trước ${z0} zoom)`);
  r = await say('đổi chữ giá sang màu xanh');
  ok(r.texts === t0, 'skill Nhịp không đụng chữ');
  r = await say('/canh tất cả cảnh phụ chuyển cảnh mờ êm');
  ok((await p.evaluate(() => window.__dv.p.broll.every((b) => b.trans === 'soft'))), 'skill Cảnh phụ: chuyển cảnh mờ êm');
  r = await say('/chu thêm chữ GIÁ TỐT ở giây 5');
  ok((await p.evaluate(() => window.__dv.p.texts.some((t) => t.main === 'GIÁ TỐT' && Math.abs(t.start - 5) < 0.01))), 'skill Chữ: thêm chữ GIÁ TỐT ở giây 5');
  // quay lại skill màu cho bước xuất
  await say('/mau như phim');

  // 7) xuất thật 720p: bản đã chỉnh màu vs bản về màu gốc
  const exp = async (name) => {
    await p.click('#btnExport');
    await p.waitForTimeout(300);
    if (await p.locator('#dlg [data-v="1"]').count()) await p.click('#dlg [data-v="1"]');
    await p.waitForSelector('#xres');
    await p.click('#xres [data-r="720"]');
    await p.click('#exp [data-x="go"]');
    const t0 = Date.now();
    await p.waitForSelector('.xvid, .err', {timeout: 300000});
    const sec = (Date.now() - t0) / 1000;
    const b64 = await p.evaluate(async () => {
      const u = document.querySelector('.xvid').src;
      const a = new Uint8Array(await (await fetch(u)).arrayBuffer());
      let s = '';
      for (let i = 0; i < a.length; i += 32768) s += String.fromCharCode.apply(null, a.subarray(i, i + 32768));
      return btoa(s);
    });
    fs.writeFileSync(name, Buffer.from(b64, 'base64'));
    await p.keyboard.press('Escape');
    await p.evaluate(() => document.querySelector('#exp [data-x="close"], #exp .x, #exp [data-act="close"]')?.click());
    await p.waitForTimeout(500);
    return sec;
  };
  const sig = (f) => {
    const o = execSync(`ffmpeg -v error -ss 4.5 -i ${f} -frames:v 1 -vf signalstats,metadata=print:file=- -f null - 2>&1`).toString();
    const g = (k) => +(o.match(new RegExp('lavfi.signalstats.' + k + '=([\\d.]+)')) || [])[1];
    return {YAVG: g('YAVG'), UAVG: g('UAVG'), VAVG: g('VAVG'), SATAVG: g('SATAVG')};
  };
  if (process.env.EXPORT !== '0') {
    const s1 = await exp('/tmp/gd1-graded.mp4');
    await say('về màu gốc');
    const s2 = await exp('/tmp/gd1-plain.mp4');
    for (const f of ['/tmp/gd1-graded.mp4', '/tmp/gd1-plain.mp4']) {
      const pr = execSync(`ffprobe -v error -show_entries stream=codec_name,width,height -of csv=p=0 ${f}`).toString().trim().replace(/\n/g, ' | ');
      console.log('PROBE', f, pr);
      ok(/h264/.test(pr) && /aac/.test(pr), f + ' có h264 + aac');
    }
    const a = sig('/tmp/gd1-graded.mp4');
    const c = sig('/tmp/gd1-plain.mp4');
    console.log('EXPORT_SEC', s1, s2, 'SIGNALSTATS 4,5 s · chỉnh màu', a, '· gốc', c);
    ok(Math.abs(a.YAVG - c.YAVG) + Math.abs(a.UAVG - c.UAVG) + Math.abs(a.VAVG - c.VAVG) > 3, 'bản xuất chỉnh màu khác bản gốc (signalstats)');
    execSync('ffmpeg -v error -y -ss 4.5 -i /tmp/gd1-graded.mp4 -frames:v 1 test/skill-mau-xuat.png && ffmpeg -v error -y -ss 4.5 -i /tmp/gd1-plain.mp4 -frames:v 1 test/skill-mau-xuat-goc.png');
  }
  console.log('LOGS', logs.filter((l) => !/favicon|404/.test(l)).slice(0, 15));
  await b.close();

  // 8) không có WebGL → bộ lọc canvas
  const b2 = await bt.launch(process.env.BROWSER === 'webkit' ? {} : {args: ['--autoplay-policy=no-user-gesture-required']});
  const c2 = await b2.newContext({viewport: {width: w, height: h}});
  const p2 = await c2.newPage();
  const l2 = [];
  p2.on('pageerror', (e) => l2.push('PAGEERR ' + e.message));
  p2.on('console', (m) => l2.push(m.text().slice(0, 120)));
  await p2.addInitScript(() => (window.DV_NO_WEBGL = true));
  await p2.goto(URL);
  await p2.waitForTimeout(800);
  fc = p2.waitForEvent('filechooser');
  await p2.click((await p2.locator('#home').isVisible()) ? '#btnNew' : '.drop.main');
  await (await fc).setFiles(M + 'aroll.mp4');
  await p2.waitForFunction(() => window.__dv?.p?.main && window.__dv.p.sources[window.__dv.p.main.src].thumbs?.length, null, {timeout: 30000});
  await p2.waitForTimeout(1000);
  const plain = await p2.evaluate(() => {
    const c = document.querySelector('#cv').getContext('2d').getImageData(200, 300, 1, 1).data;
    return [...c].slice(0, 3);
  });
  await p2.fill('#chatIn', '/mau ấm hơn nhiều và rực hơn');
  await p2.press('#chatIn', 'Enter');
  await p2.waitForFunction(() => window.__dv.p.grade?.temp > 0 && !window.__dv.busy, null, {timeout: 30000});
  await p2.waitForTimeout(800);
  const nogl = await p2.evaluate(() => {
    const G = window.__dvGrade;
    const c = document.createElement('canvas');
    c.width = 1080; c.height = 1920;
    const g = c.getContext('2d');
    g.drawImage(document.querySelector('#cv'), 0, 0, 1080, 1920);
    const gp = G.gradeParams({on: true, look: 'tealorange', amt: 0.8, temp: 0.1});
    const t0 = performance.now();
    for (let i = 0; i < 20; i++) {
      G.applyGrade(g, gp);
      g.getImageData(0, 0, 1, 1);
    }
    return {gl: G.hasWebGl(), fallbackMs: +((performance.now() - t0) / 20).toFixed(2), px: [...document.querySelector('#cv').getContext('2d').getImageData(200, 300, 1, 1).data].slice(0, 3)};
  });
  await p2.locator('#cv').screenshot({path: 'test/skill-mau-nowebgl.png'});
  console.log('NO_WEBGL', JSON.stringify(nogl), 'gốc', plain, l2.filter((x) => /PAGEERR|WebGL/.test(x)).slice(0, 4));
  ok(!nogl.gl && !l2.some((x) => /PAGEERR/.test(x)), 'DV_NO_WEBGL: không lỗi, chạy bộ lọc canvas');
  ok(nogl.px.join() !== plain.join(), 'DV_NO_WEBGL: khung hình vẫn đổi màu (' + plain + ' → ' + nogl.px + ')');
  await b2.close();
  // không ép WebGL: máy ảo SwiftShader → softGl() = true (xem nhanh dùng bộ lọc canvas, xuất vẫn WebGL)
  if (process.env.BROWSER !== 'webkit') {
    const b3 = await bt.launch({args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader']});
    const p3 = await (await b3.newContext()).newPage();
    await p3.goto(URL);
    await p3.waitForTimeout(800);
    const sg = await p3.evaluate(() => [window.__dvGrade.hasWebGl(), window.__dvGrade.softGl()]);
    ok(sg[0] && sg[1], 'SwiftShader được nhận là WebGL chạy CPU → xem nhanh dùng bộ lọc canvas ' + JSON.stringify(sg));
    await b3.close();
  }
})();
