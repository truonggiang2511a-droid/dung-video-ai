// KIỂM “Kết nối AI” (/connect) + Kho › Tạo bằng AI + trợ lý chat bằng khoá khách — chạy với máy chủ thật worker.js + fal/OpenAI GIẢ:
//   node test/gen-server.mjs 8792 &   rồi   node test/gen.cjs 1440 900   (hoặc 390 844)
// Ảnh: test/gen-<khổ>-*.png
const {chromium} = require('playwright');
const M = '/home/claude/testmedia/';
const FAL_KEY = '11111111-2222-3333-4444-555555555555:0123456789abcdef0123456789abcdef';
const OAI_KEY = 'sk-proj-test0123456789abcdefghij';
(async () => {
  const w = +(process.argv[2] || 1440), h = +(process.argv[3] || 900);
  const tag = `${w}x${h}`;
  const mob = w < 900;
  const URL = process.env.URL || 'http://localhost:8792/';
  const b = await chromium.launch();
  const p = await (await b.newContext({viewport: {width: w, height: h}, deviceScaleFactor: 2, hasTouch: mob, isMobile: mob})).newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push('PAGEERR ' + e.message));
  const ok = (c, m) => console.log((c ? '✅ ' : '❌ ') + m);
  await p.goto(URL);
  await p.waitForTimeout(800);
  let fc = p.waitForEvent('filechooser');
  await p.click((await p.locator('#home').isVisible()) ? '#btnNew' : '.drop.main');
  await (await fc).setFiles(M + 'speech_mid_g30.mp4');
  await p.waitForFunction(() => window.__dv?.p?.main, null, {timeout: 60000});
  await p.waitForTimeout(800);
  const chatIn = async () => {
    if (!(await p.locator('#chatIn').isVisible())) await p.locator('#side [data-tab="chat"]').click().catch(() => {});
  };
  await chatIn();
  // 1. gõ "/" → bảng lệnh
  await p.locator('#chatIn').click();
  await p.locator('#chatIn').type('/');
  await p.waitForTimeout(200);
  ok(await p.locator('#slashPop').isVisible(), 'gõ “/” hiện bảng lệnh');
  await p.screenshot({path: `test/gen-${tag}-1-slash.png`});
  await p.locator('#chatIn').type('conn');
  await p.keyboard.press('Enter');
  await p.waitForTimeout(300);
  ok(await p.locator('#keysDlg').isVisible(), '/connect + Enter mở bảng Kết nối AI');
  await p.screenshot({path: `test/gen-${tag}-2-keys.png`});
  // khoá sai → báo lỗi, không lưu
  await p.fill('#keyForm [name=k]', 'sk-proj-saikhoa000000000000');
  await p.click('#keyForm button');
  await p.waitForFunction(() => /không dùng được/.test(document.querySelector('#keyMsg')?.textContent || ''), null, {timeout: 10000});
  ok(!(await p.evaluate(() => JSON.parse(localStorage.getItem('dv.keys') || '{}').openai)), 'khoá OpenAI sai bị từ chối, không lưu');
  // khoá đúng
  for (const k of [FAL_KEY, OAI_KEY]) {
    await p.fill('#keyForm [name=k]', k);
    await p.click('#keyForm button');
    await p.waitForFunction(() => /Đã lưu/.test(document.querySelector('#keyMsg')?.textContent || ''), null, {timeout: 10000});
  }
  const keys = await p.evaluate(() => JSON.parse(localStorage.getItem('dv.keys') || '{}'));
  ok(keys.fal?.ok && keys.openai?.ok, 'lưu + kiểm khoá fal.ai và OpenAI qua máy chủ');
  const bk = await p.evaluate(() => JSON.parse(localStorage.getItem('dv.byok.keep') || 'null'));
  ok(bk?.provider === 'openai' && bk.key === keys.openai.key, 'dán khoá OpenAI → trợ lý chat tự dùng AI của khách (chung mục “AI của tôi”)');
  await p.screenshot({path: `test/gen-${tag}-3-keys-ok.png`});
  await p.click('#keysDlg [data-close]');
  ok((await p.locator('#keysLbl').textContent()).includes('fal'), 'nút Kết nối AI hiện hãng đã nối: ' + (await p.locator('#keysLbl').textContent()));
  // 2. Kho › Tạo bằng AI — ẢNH (ưu tiên OpenAI)
  await p.evaluate(() => window.__dv.seek(2));
  if (mob) await p.click('#dockTools [data-lib="gen"]');
  else {
    await p.click('#side [data-tab="media"]');
    await p.click('[data-libtab="gen"]');
  }
  await p.waitForSelector('.gen');
  await p.click('[data-genkind="image"]');
  ok((await p.locator('.gm.on b').textContent()).includes('ChatGPT'), 'ảnh mặc định dùng ChatGPT Image khi có khoá OpenAI');
  await p.fill('#genPrompt', 'Thành phố về đêm nhìn từ trên cao');
  await p.click('[data-gendur="3"]');
  await p.screenshot({path: `test/gen-${tag}-4-gen-image.png`});
  const nb0 = await p.evaluate(() => window.__dv.p.broll.length);
  await p.click('.gen-go');
  await p.waitForFunction((n) => window.__dv.p.broll.length > n, nb0, {timeout: 30000});
  const im = await p.evaluate(() => {
    const p = window.__dv.p;
    const b = p.broll[p.broll.length - 1];
    const s = p.sources[b.src];
    return {start: b.start, dur: b.dur, image: !!s.image, gen: s.gen, tagBy: s.tagBy};
  });
  ok(im.image && im.gen?.model === 'gpt-image-2' && Math.abs(im.dur - 3) < 0.01 && Math.abs(im.start - 2) < 0.2, `ảnh AI thành cảnh phụ ${im.dur} s tại ${im.start.toFixed(1)} s (${im.gen?.model})`);
  // 3. VIDEO: H3 Turbo chỉ làm động từ ảnh → tạo ảnh trước rồi làm động
  await p.evaluate(() => window.__dv.seek(8));
  await p.click('[data-genkind="video"]');
  await p.click('[data-genmodel="minimax/h3-max-turbo"]');
  await p.fill('#genPrompt', 'Đồng xu rơi vào heo đất, chuyển động chậm');
  await p.click('[data-gendur="5"]');
  ok(await p.locator('.gen-chain').first().isVisible(), 'báo rõ model cần ảnh đầu → app tạo ảnh trước');
  await p.screenshot({path: `test/gen-${tag}-5-gen-video.png`});
  const nb1 = await p.evaluate(() => window.__dv.p.broll.length);
  await p.click('.gen-go');
  await p.waitForSelector('.gj-run', {timeout: 5000});
  await p.screenshot({path: `test/gen-${tag}-6-running.png`});
  await p.waitForFunction((n) => window.__dv.p.broll.length > n, nb1, {timeout: 60000});
  const vd = await p.evaluate(() => {
    const p = window.__dv.p;
    const b = p.broll[p.broll.length - 1];
    const s = p.sources[b.src];
    return {start: b.start, dur: b.dur, image: !!s.image, gen: s.gen, sdur: s.duration};
  });
  ok(!vd.image && vd.gen?.model === 'minimax/h3-max-turbo' && Math.abs(vd.dur - 5) < 0.01, `video AI thành cảnh phụ ${vd.dur} s tại ${vd.start.toFixed(1)} s (nguồn ${vd.sdur.toFixed(1)} s)`);
  await p.waitForTimeout(600);
  await p.screenshot({path: `test/gen-${tag}-7-done.png`});
  // 4. Trợ lý chat bằng khoá khách: AI lấy hình từ KHO (find) + đề xuất tạo cảnh (gen) — không tự tiêu tiền
  await chatIn();
  if (mob) await p.click('#dock [data-act="closeSheet"]').catch(() => {});
  const ns0 = await p.evaluate(() => window.__dv.p.stickers.length);
  await p.fill('#chatIn', 'thêm hình ngôi nhà và cảnh thành phố về đêm');
  await p.press('#chatIn', 'Enter');
  if (mob) await p.waitForFunction(() => /Aerial night city/.test(document.querySelector('#genPrompt')?.value || ''), null, {timeout: 30000});
  else await p.waitForSelector('.gen-prop', {timeout: 30000});
  const st = await p.evaluate(() => window.__dv.p.stickers.slice(-1)[0]);
  ok((await p.evaluate(() => window.__dv.p.stickers.length)) > ns0, `AI lấy hình từ kho theo nghĩa: “${st?.label}” (${st?.key})`);
  await p.screenshot({path: `test/gen-${tag}-8-chat.png`});
  const nb2 = await p.evaluate(() => window.__dv.p.broll.length);
  await p.click(mob ? '.gen-go' : '.gen-prop [data-genprop]');
  await p.waitForFunction((n) => window.__dv.p.broll.length > n, nb2, {timeout: 60000});
  ok(true, 'bấm Tạo trong đề xuất của trợ lý → cảnh AI vào timeline');
  const log = await (await fetch(URL + 'api/_log')).json();
  const hosts = [...new Set(log.filter((x) => /^(GET|POST)$/.test(x[0])).map((x) => x[1].split('/')[0]))];
  console.log('Máy chủ gọi ra:', hosts.join(', '));
  console.log('fal input:', JSON.stringify(log.filter((x) => x[0] === 'fal-input')));
  console.log('OpenAI:', JSON.stringify(log.filter((x) => /^openai/.test(x[0]))));
  ok(!errs.length, 'không lỗi trang ' + errs.join(' | '));
  await b.close();
})();
