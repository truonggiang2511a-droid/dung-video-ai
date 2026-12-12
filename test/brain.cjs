// KIỂM BỘ NÃO APP (brain.js): AI chat điều khiển cả app — op "app", câu hỏi chỉ trả lời, AI tự chọn skill, bộ hiểu lệnh trên máy, gợi ý nhanh.
//   node test/gen-server.mjs 8803 &   rồi   node test/brain.cjs 1440 900   (hoặc 390 844)     — worker.js thật + AI GIẢ (khoá OpenAI giả của khách)
//   python3 -m http.server 8804 --directory site &   rồi   STATIC=1 URL=http://localhost:8804/ node test/brain.cjs 1440 900   — không có /api: chỉ bộ hiểu lệnh trên máy
// Video thử: /tmp/gd3media (ffmpeg, xem CLAUDE.md nhật ký 9/12). Ảnh: test/brain-<khổ>-*.png
const {chromium} = require('playwright');
const M = process.env.MEDIA || '/tmp/gd3media/';
const OAI_KEY = 'sk-proj-test0123456789abcdefghij';
(async () => {
  const w = +(process.argv[2] || 1440), h = +(process.argv[3] || 900);
  const STATIC = !!process.env.STATIC;
  const tag = `${w}x${h}${STATIC ? '-static' : ''}`;
  const mob = w < 900;
  const URL = process.env.URL || 'http://localhost:8803/';
  const b = await chromium.launch();
  const ctx = await b.newContext({viewport: {width: w, height: h}, deviceScaleFactor: 1, hasTouch: mob, isMobile: mob});
  if (!STATIC) await ctx.addInitScript((k) => { localStorage.setItem('dv.keys', JSON.stringify({openai: {key: k, ok: true, at: 1}, brain: 'openai'})); sessionStorage.setItem('dv.byok', JSON.stringify({provider: 'openai', key: k})); }, OAI_KEY);
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push('PAGEERR ' + e.message));
  let fails = 0;
  const ok = (c, m) => {
    if (!c) fails++;
    console.log((c ? '✅ ' : '❌ ') + m);
  };
  const shot = (n) => p.screenshot({path: `test/brain-${tag}-${n}.png`});
  const S = (fn, arg) => p.evaluate(fn, arg);
  const tabOn = () => S(() => document.querySelector('#side [data-tab].on')?.dataset.tab);
  const lastAi = () => S(() => [...document.querySelectorAll('#chatlog .msg.ai')].pop()?.innerText || '');
  // gửi 1 câu qua ô chat như khách, chờ AI trả lời xong
  const say = async (q, wait = 20000) => {
    const n = await S(() => document.querySelectorAll('#chatlog .msg.ai').length);
    await p.fill('#chatIn', q);
    await p.press('#chatIn', 'Enter');
    await p.waitForFunction((n) => {
      const m = document.querySelectorAll('#chatlog .msg.ai');
      return m.length > n && !m[m.length - 1].querySelector('.dots') && !window.__dv.busy;
    }, n, {timeout: wait});
    await p.waitForTimeout(250);
    return lastAi();
  };
  const snap = () => S(() => {
    const x = JSON.parse(JSON.stringify(window.__dv.p));
    for (const k of Object.keys(x)) if (k.startsWith('_') || k === 'updated') delete x[k];
    return JSON.stringify(x);
  });

  await p.goto(URL);
  await p.waitForTimeout(900);
  // ---- 0. chưa có video: gợi ý nhanh + lệnh app vẫn chạy ----
  if (!mob) {
    const chips = await S(() => [...document.querySelectorAll('#chatlog .chat-empty .chip-b')].map((x) => x.textContent));
    ok(chips.some((c) => /Thêm video/.test(c)), 'chat trống, chưa có video → gợi ý: ' + chips.join(' | '));
    await shot('0-chips-empty');
    await say('mở kho');
    ok((await tabOn()) === 'media', 'chưa có video: “mở kho” → mở tab Kho');
  }
  // ---- 1. thêm video chính ----
  const fc = p.waitForEvent('filechooser');
  await p.click((await p.locator('#home').isVisible()) ? '#btnNew' : '.drop.main');
  await (await fc).setFiles(M + 'main.mp4');
  await p.waitForFunction(() => window.__dv?.p?.main, null, {timeout: 60000});
  await p.waitForTimeout(1200);
  // gợi ý nhanh đổi theo trạng thái (chưa dựng) + chip “Thêm cảnh phụ” mở chọn file
  await p.click('#chatIn');
  await p.waitForTimeout(200);
  const chips = await S(() => [...document.querySelectorAll('#chatChips .chip-b')].map((x) => x.textContent));
  ok(await p.locator('#chatChips').isVisible(), 'bấm vào ô chat (nhật ký đã có tin) → hàng gợi ý nhanh hiện trên ô chat');
  ok(chips.some((c) => /AI dựng/.test(c)) && chips.some((c) => /cảnh phụ/.test(c)), 'có video, chưa dựng → gợi ý: ' + chips.join(' | '));
  await shot('1-chips-video');
  if (!mob) {
    const fc2 = p.waitForEvent('filechooser');
    await p.click('#chatChips [data-chipact="addBroll"]');
    await (await fc2).setFiles([M + 'Phong khach.mp4', M + 'Bep.mp4']);
    await p.waitForFunction(() => Object.values(window.__dv.p.sources).filter((s) => s.kind === 'broll').length >= 2, null, {timeout: 60000});
    ok(true, 'chip “＋ Thêm cảnh phụ” → chọn file → 2 cảnh phụ vào dự án');
  }
  await p.locator('#chatIn').blur();

  // ---- 2. BỘ HIỂU LỆNH TRÊN MÁY (không gọi AI) ----
  const logN = async () => (STATIC ? 0 : (await (await fetch(URL + 'api/_log')).json()).filter((x) => x[0] === 'brain').length);
  const n0 = await logN();
  let r = await say('mở kho âm thanh');
  ok((await tabOn()) === 'media' && (await S(() => window.__dv.libTab)) === 'sfx', '“mở kho âm thanh” → Kho › Âm thanh · ' + r.split('\n')[0]);
  await shot('2-kho-sfx');
  await say('mở lời thoại');
  ok((await tabOn()) === 'script', '“mở lời thoại” → tab Lời thoại');
  await say('đổi sang khổ ngang');
  ok((await S(() => window.__dv.p.format)) === '16:9', '“đổi sang khổ ngang” → khổ 16:9');
  await shot('3-kho-ngang');
  await say('khổ dọc');
  ok((await S(() => window.__dv.p.format)) === '9:16', '“khổ dọc” → 9:16');
  await say('thể loại bất động sản');
  ok((await S(() => window.__dv.p.genre)) === 'bds', '“thể loại bất động sản” → bds');
  await say('tua tới giây 10');
  ok(Math.abs((await S(() => window.__dv.player.T)) - 10) < 0.3, '“tua tới giây 10” → T = ' + (await S(() => window.__dv.player.T)).toFixed(2));
  await say('phát');
  await p.waitForTimeout(600);
  ok(await S(() => window.__dv.player.playing), '“phát” → đang phát');
  await say('dừng');
  ok(!(await S(() => window.__dv.player.playing)), '“dừng” → dừng');
  await say('gọi skill chỉnh màu');
  ok((await S(() => window.__dv.skill)) === 'mau', '“gọi skill chỉnh màu” → skill mau bật');
  await shot('4-skill');
  await say('tắt skill');
  ok((await S(() => window.__dv.skill)) === null, '“tắt skill” → tắt');
  await say('nhịp nhanh hơn');
  ok((await S(() => window.__dv.p.cutPace)) === 'snappy', '“nhịp nhanh hơn” → nhịp cắt Rất gọn');
  await say('ít chữ hơn');
  ok((await S(() => window.__dv.p.textDensity)) === 'it', '“ít chữ hơn” → mật độ chữ Ít');
  await say('tắt cảnh trám pixabay');
  ok((await S(() => window.__dv.p.stockAuto)) === false, '“tắt cảnh trám pixabay” → p.stockAuto = false');
  ok((await logN()) === n0, 'lệnh app trên máy KHÔNG gọi AI máy chủ');

  if (STATIC) {
    // không có /api: câu hỏi trả lời trên máy, lệnh sửa cơ bản vẫn chạy, xuất video chỉ mở bước duyệt
    const before = await snap();
    r = await say('video dài bao nhiêu?');
    ok(/Video hiện dài/.test(r) && before === (await snap()), 'không AI: “video dài bao nhiêu?” → ' + r.split('\n')[0] + ' (dự án không đổi)');
    r = await say('skill nào chỉnh màu?');
    ok(/\/mau/.test(r), 'không AI: “skill nào chỉnh màu?” → ' + r.split('\n')[0]);
    r = await say('làm sao xuất video?');
    ok(/Xuất video/.test(r), 'không AI: “làm sao xuất video?” → trả lời cách bấm');
    await say('xuất video');
    await p.waitForTimeout(300);
    ok(await p.locator('#dlg').isVisible(), '“xuất video” (chưa duyệt) → mở hộp Duyệt bản nháp, KHÔNG tự xuất');
    ok(!(await p.locator('#exp').isVisible()), 'hộp xuất chưa mở khi chưa duyệt');
    await shot('5-export-approve');
    await p.click('#dlg [data-v="0"]');
    await p.waitForTimeout(300);
    await S(() => window.__dv.player.pause());
    ok(!errs.length, 'không lỗi trang ' + errs.join(' | '));
    await b.close();
    console.log(fails ? `❌ ${fails} lỗi` : '✅ tất cả đạt');
    process.exit(fails ? 1 : 0);
  }

  // ---- 3. AI dựng bằng chip ----
  if (mob) await S(() => document.querySelector('#side').classList.remove('open')); // điện thoại: vuốt tấm sửa xuống để thấy ô chat
  await p.click('#chatIn');
  await p.waitForTimeout(150);
  await p.click('#chatChips [data-chipq="AI dựng giúp mình"]').catch(async () => {
    ok(false, 'không bấm được chip AI dựng');
    await p.fill('#chatIn', 'AI dựng giúp mình');
    await p.press('#chatIn', 'Enter');
  });
  await p.waitForFunction(() => window.__dv.busy, null, {timeout: 10000}).catch(() => {});
  await S(() => (window.__dv.cur.skip = true));
  await p.waitForFunction(() => window.__dv.p.aiDone && !window.__dv.busy, null, {timeout: 180000});
  ok(true, 'chip “AI dựng giúp mình” → AI dựng xong (' + (await S(() => window.__dv.p.broll.length)) + ' cú cảnh phụ, ' + (await S(() => window.__dv.p.texts.length)) + ' cụm chữ)');
  await p.waitForTimeout(800);

  // ---- 4. AI (giả) trả op "app" ----
  r = await say('mở giúp mình phần âm thanh');
  ok((await tabOn()) === 'media' && (await S(() => window.__dv.libTab)) === 'sfx', 'AI op app open → Kho › Âm thanh');
  await say('mở lời thoại');
  r = await say('mình cần video hình vuông để đăng facebook');
  ok((await S(() => window.__dv.p.format)) === '1:1', 'AI op app format → 1:1');
  r = await say('video này nói về món ăn');
  ok((await S(() => window.__dv.p.genre)) === 'amthuc', 'AI op app genre → amthuc');
  r = await say('cho mình xem đoạn giây 5');
  await p.waitForTimeout(500);
  const T5 = await S(() => window.__dv.player.T);
  ok(T5 >= 5 && T5 < 7 && (await S(() => window.__dv.player.playing)), `AI op app seek 5 + play → T ${T5.toFixed(2)}, đang phát`);
  await S(() => window.__dv.player.pause());
  // câu hỏi: chỉ trả lời, dự án không đổi
  let before = await snap();
  const hist0 = await S(() => window.__dv.history.undo.length);
  r = await say('có mấy cảnh phụ trong video?');
  {
    const a = JSON.parse(before), c = JSON.parse(await snap());
    const diff = Object.keys({...a, ...c}).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(c[k]));
    if (diff.length) console.log('   (khác:', diff.join(','), ')', hist0, await S(() => window.__dv.history.undo.length));
  }
  ok(/cú cảnh phụ/.test(r) && /trợ lý: openai/.test(r) && before === (await snap()) && hist0 === (await S(() => window.__dv.history.undo.length)), 'câu hỏi → chỉ trả lời, dự án không đổi: ' + r.split('\n')[0]);
  r = await say('skill nào chỉnh màu vậy?');
  ok(/\/mau/.test(r), 'câu hỏi về skill (AI đọc project.app.skills) → ' + r.split('\n')[0]);
  await shot('6-question');
  // AI tự chọn skill
  r = await say('video hơi tối');
  const look = await S(() => window.__dv.p.look);
  ok(/AI dùng skill/.test(r) && /Chỉnh màu/.test(r) && look?.filter === 'bright' && (await S(() => window.__dv.skill)) === null, `“video hơi tối” → AI tự chọn skill Chỉnh màu, hỏi lại kèm luật skill, màu ${look?.filter} (skill không bị bật dính)`);
  await shot('7-auto-skill');
  r = await say('phụ đề to hơn chút');
  const sub = await S(() => ({size: window.__dv.p.subs.size, bad: window.__dv.p.texts.some((t) => t.main === 'NGOÀI PHẠM VI')}));
  ok(/Phụ đề/.test(r) && Math.abs(sub.size - 1.2) < 0.01 && !sub.bad, '“phụ đề to hơn chút” → skill Phụ đề tự chọn, size 1.2, thao tác ngoài phạm vi (thêm chữ) bị bỏ');
  r = await say('bật cái chỉnh màu');
  ok((await S(() => window.__dv.skill)) === 'mau', 'AI op app skill → gọi skill Chỉnh màu');
  await say('tắt skill');
  r = await say('mình muốn tạo cảnh hoàng hôn');
  await p.waitForTimeout(300);
  ok((await S(() => window.__dv.libTab)) === 'gen' && /Golden sunset/.test(await p.inputValue('#genPrompt').catch(() => '')), 'AI op app gen → mở Kho › Tạo bằng AI, mô tả điền sẵn (không tự tạo)');
  await shot('8-gen');
  // hành động cần xác nhận: dựng lại (đã dựng) → thẻ / hộp xác nhận, bấm Thôi → không dựng lại
  const rev0 = await S(() => window.__dv.p.broll.map((x) => x.id).join());
  r = await say('làm lại toàn bộ video');
  if (mob) {
    await p.waitForSelector('#dlg:not([hidden])', {timeout: 5000});
    ok(true, 'điện thoại: dựng lại → hộp xác nhận');
    await shot('9-confirm');
    await p.click('#dlg [data-v="0"]');
  } else {
    ok(await p.locator('.app-prop [data-appgo]').last().isVisible(), 'dựng lại (đã dựng) → thẻ xác nhận trong tin nhắn chat');
    await shot('9-confirm');
    await p.locator('.app-prop [data-appno]').last().click();
  }
  await p.waitForTimeout(800);
  if (!mob) ok(/Đã bỏ qua/.test(await S(() => [...document.querySelectorAll('.app-prop')].pop().innerText)), 'thẻ xác nhận ghi “Đã bỏ qua”');
  ok(!(await S(() => window.__dv.busy)) && rev0 === (await S(() => window.__dv.p.broll.map((x) => x.id).join())), 'bấm Thôi → không dựng lại, dự án giữ nguyên');
  // duyệt: xác nhận → p.approved
  r = await say('ok duyệt đi');
  if (mob) {
    await p.waitForSelector('#dlg:not([hidden])', {timeout: 5000});
    await p.click('#dlg [data-v="1"]');
  } else {
    await shot('9b-approve-card');
    await p.locator('.app-prop [data-appgo]').last().click();
  }
  await p.waitForTimeout(400);
  ok(await S(() => window.__dv.p.approved), 'duyệt qua chat → khách bấm xác nhận → p.approved');
  // xuất: chỉ mở hộp xuất, không xuất
  r = await say('mình muốn tải video về máy');
  await p.waitForTimeout(500);
  const exp = await S(() => ({open: !document.querySelector('#exp').hidden, go: !!document.querySelector('#exp [data-x="go"]'), busy: /%/.test(document.querySelector('#exp').innerText)}));
  ok(exp.open && exp.go && !exp.busy, 'AI op app export → hộp Xuất video mở, nút “Bắt đầu xuất” chờ khách bấm, chưa xuất');
  await shot('10-export');
  await p.click('#exp [data-x="close"]').catch(() => {});
  // nhật ký máy chủ: AI nhận luật app + trạng thái app; lần hỏi lại có luật skill
  const log = (await (await fetch(URL + 'api/_log')).json()).filter((x) => x[0] === 'brain');
  ok(log.length && log.every((x) => x[2] === 'app:true' && x[3] === 'rules:true'), `máy chủ gửi luật op app + project.app cho AI (${log.length} lượt)`);
  ok(log.some((x) => /video hơi tối/.test(x[1]) && /CHỈNH MÀU/.test(x[4])), 'AI tự chọn skill Chỉnh màu → app hỏi lại AI với luật skill');
  ok(!errs.length, 'không lỗi trang ' + errs.join(' | '));
  await b.close();
  console.log(fails ? `❌ ${fails} lỗi` : '✅ tất cả đạt');
  process.exit(fails ? 1 : 0);
})();
