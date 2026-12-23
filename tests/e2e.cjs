// PRD 부록 A 체크리스트 자동 테스트. 실행: node tests/e2e.cjs  (playwright 필요)
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert');
const html = fs.readFileSync(path.join(__dirname, '../index.html'));
const SHOTS = process.env.SHOTS;

(async () => {
  const server = http.createServer((q, r) => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(html); }).listen(0);
  const url = `http://localhost:${server.address().port}/`;
  const browser = await chromium.launch();
  let failed = 0;
  const pageErrors = [];
  async function setup({ now = '2026-12-23T10:00:00+09:00', data, extra = {}, width = 360 } = {}) {
    const ctx = await browser.newContext({ viewport: { width, height: 740 }, timezoneId: 'Asia/Seoul', locale: 'ko-KR', acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] });
    await ctx.route('https://cdn.jsdelivr.net/**', r => {
      // PRETENDARD=<풀어 둔 npm 패키지 폴더>를 주면 실제 글꼴로 폭을 확인한다
      if (!process.env.PRETENDARD) return r.abort();
      return r.fulfill({ path: path.join(process.env.PRETENDARD, new URL(r.request().url()).pathname.split('pretendard@1.3.9/')[1]), headers: { 'access-control-allow-origin': '*' } });
    });
    const page = await ctx.newPage();
    page.on('pageerror', e => pageErrors.push(e.message));
    page.on('console', m => /Content Security/.test(m.text()) && pageErrors.push(m.text()));
    await page.clock.install({ time: new Date(now) });
    await page.goto(url);
    if (data !== undefined || Object.keys(extra).length) {
      await page.evaluate(([d, x]) => { if (d !== null) localStorage['jobtrack.data'] = d; Object.assign(localStorage, x); }, [data === undefined ? null : typeof data === 'string' ? data : JSON.stringify(data), extra]);
      await page.reload();
    }
    return page;
  }
  const item = (company, deadline, status = '관심', o = {}) => ({ id: 'id-' + company, company, position: '마케팅', deadline, status, createdAt: '2026-12-22T09:00:00+09:00', updatedAt: '2026-12-22T09:00:00+09:00', ...o });
  const doc = (...items) => ({ schemaVersion: 1, lastBackupAt: null, items });
  const names = p => p.locator('.card .company').allTextContents();
  const stub = (p, n) => p.locator('.card', { hasText: n }).locator('.stub').innerText().then(t => t.replace(/\s+/g, ' '));
  const stored = p => p.evaluate(() => JSON.parse(localStorage['jobtrack.data']));
  const add = p => p.locator('[data-add]:visible').click();
  async function fill(p, c, d, s) { await add(p); await p.fill('#f-company', c); await p.fill('#f-position', '기획'); await p.fill('#f-deadline', d); if (s) await p.check(`input[value="${s}"]`); await p.click('#saveBtn'); }
  async function test(name, fn) {
    try { await fn(); console.log('✓', name); } catch (e) { failed++; console.log('✗', name, '\n ', e.message.split('\n').slice(0, 12).join('\n  ')); }
  }
  const shot = async (p, n) => { if (!SHOTS) return; await new Promise(r => setTimeout(r, 400)); await p.evaluate(() => document.fonts.ready); await p.screenshot({ path: `${SHOTS}/${n}.png` }); };

  await test('첫 화면 안내 → 첫 회사 등록 (No.1)', async () => {
    const p = await setup();
    assert.match(await p.innerText('#empty'), /아직 내용이 없어요/); await shot(p, 'empty');
    await p.click('text=첫 회사 등록하기');
    await p.fill('#f-company', '  카카오  '); await p.fill('#f-position', '서비스 기획'); await p.fill('#f-deadline', '2026-12-25');
    await shot(p, 'form');
    await p.click('#saveBtn');
    assert.deepEqual(await names(p), ['카카오']);
    assert.ok(await p.locator('.card.flash').count()); assert.match(await p.innerText('#toasts'), /저장했어요/);
    assert.equal(await p.locator('#formDialog').evaluate(d => d.open), false);
    await p.clock.runFor(1600); assert.equal(await p.locator('.card.flash').count(), 0);
    await p.clock.runFor(3000); assert.equal(await p.innerText('#toasts'), '');
    const s = await stored(p); assert.equal(s.schemaVersion, 1); assert.equal(s.items[0].status, '관심'); assert.match(s.items[0].createdAt, /\+09:00$/);
  });
  await test('빈 칸·길이 오류 안내, 입력 유지 (No.2, F-05)', async () => {
    const p = await setup(); await add(p); await p.fill('#f-position', '기획');
    assert.equal(await p.getAttribute('#saveBtn', 'aria-disabled'), 'true');
    await p.click('#saveBtn', { force: true });
    assert.equal(await p.innerText('#e-company'), '회사명을 입력해 주세요'); assert.equal(await p.innerText('#e-deadline'), '마감일을 입력해 주세요');
    assert.equal(await p.evaluate(() => localStorage['jobtrack.data']), undefined); assert.equal(await p.inputValue('#f-position'), '기획');
    await shot(p, 'form-error');
    await p.fill('#f-company', '가'.repeat(51)); assert.match(await p.innerText('#e-company'), /50자까지.*51자/);
    await p.fill('#f-company', '가'.repeat(50)); assert.ok(await p.isHidden('#e-company'));
    await p.fill('#f-company', '   '); assert.match(await p.innerText('#e-company'), /입력해/);
    await p.fill('#f-company', 'A'); await p.fill('#f-deadline', '2026-12-01');
    assert.match(await p.innerText('#h-deadline'), /지난 날짜/); assert.equal(await p.getAttribute('#saveBtn', 'aria-disabled'), 'false');
  });
  await test('한글 조합 중 Enter, 두 번 Enter에도 한 번만 저장 (No.3)', async () => {
    const p = await setup(); await add(p); await p.fill('#f-position', '기획'); await p.fill('#f-deadline', '2026-12-30'); await p.fill('#f-company', '네이버');
    const prevented = await p.evaluate(() => !document.getElementById('f-company').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true })));
    assert.ok(prevented); assert.equal(await p.locator('.card').count(), 0);
    await p.focus('#f-company'); await p.keyboard.press('Enter'); await p.evaluate(() => document.getElementById('form').requestSubmit());
    assert.equal((await stored(p)).items.length, 1);
  });
  await test('D-day 표시·정렬·경계값 (No.4~7)', async () => {
    const p = await setup({ data: doc(item('어제', '2026-12-22'), item('그제', '2026-12-21'), item('빈값', ''), item('나흘', '2026-12-27'), item('사흘', '2026-12-26'), item('내일B', '2026-12-24', '서류'), item('내일A', '2026-12-24', '서류', { createdAt: '2026-12-21T09:00:00+09:00' }), item('오늘', '2026-12-23')) });
    assert.deepEqual(await names(p), ['오늘', '내일A', '내일B', '사흘', '나흘', '어제', '그제', '빈값']);
    assert.equal(await stub(p, '오늘'), 'D-DAY 오늘 마감'); assert.equal(await stub(p, '내일A'), 'D-1 마감 임박'); assert.equal(await stub(p, '사흘'), 'D-3 마감 임박');
    assert.equal(await stub(p, '나흘'), 'D-4'); assert.equal(await stub(p, '어제'), '마감 지남'); assert.equal(await stub(p, '빈값'), '마감일 없음');
    assert.equal(await p.locator('.card.urgent').count(), 4); assert.match(await p.innerText('#summary'), /4곳/);
    assert.match(await p.locator('.card', { hasText: '내일A' }).innerText(), /12월 24일 \(목\)/);
    await shot(p, 'list');
    await p.click('.card:has-text("나흘")'); await p.fill('#f-deadline', '2026-12-23'); await p.click('#saveBtn');
    assert.equal(await stub(p, '나흘'), 'D-DAY 오늘 마감'); // 새로고침 없이 재계산
  });
  await test('연말 계산과 자정 자동 갱신 (No.8, F-02)', async () => {
    const p = await setup({ now: '2026-12-31T23:59:20+09:00', data: doc(item('신년', '2027-01-03')) });
    assert.equal(await stub(p, '신년'), 'D-3 마감 임박'); assert.match(await p.innerText('.card'), /2027년 1월 3일/);
    await p.clock.runFor(60000); assert.equal(await stub(p, '신년'), 'D-2 마감 임박'); assert.doesNotMatch(await p.innerText('.card'), /2027년/);
  });
  await test('탭 필터·건수·새로고침 유지 (No.9~11)', async () => {
    const p = await setup({ data: doc(item('A', '2026-12-24', '면접'), item('B', '2026-12-25', '관심')) });
    await p.click('[data-tab="면접"]'); assert.deepEqual(await names(p), ['A']); assert.match(await p.innerText('[data-tab="면접"]'), /1/);
    await p.reload(); assert.deepEqual(await names(p), ['A']); assert.equal(await p.getAttribute('[data-tab="면접"]', 'aria-pressed'), 'true');
    await p.click('[data-tab="합격"]'); assert.match(await p.innerText('#empty'), /‘합격’ 상태인 회사가 없어요/);
    await fill(p, 'C', '2026-12-26', '서류'); assert.deepEqual(await names(p), ['A', 'B', 'C']); // 숨지 않고 보임
  });
  await test('수정·삭제·되돌리기 (F-04)', async () => {
    const p = await setup({ data: doc(item('가나', '2026-12-24'), item('카카오', '2026-12-24'), item('다라', '2026-12-24')) });
    await p.click('.card:has-text("카카오")'); assert.equal(await p.inputValue('#f-company'), '카카오');
    const before = await stored(p);
    await p.click('#deleteBtn'); assert.equal(await p.innerText('#confirmText'), '카카오를 삭제할까요?'); await p.click('#confirmYes');
    assert.deepEqual(await names(p), ['가나', '다라']); await p.clock.runFor(4500); await p.click('text=되돌리기');
    assert.deepEqual(await names(p), ['가나', '카카오', '다라']); assert.deepEqual(await stored(p), before);
    await p.click('.card:has-text("카카오")'); await p.click('#deleteBtn'); await p.click('#confirmDialog [data-close]'); assert.equal((await stored(p)).items.length, 3);
  });
  await test('입력한 코드는 글자로만 표시 (XSS)', async () => {
    const p = await setup(); const x = '<img src=x onerror=alert(1)>'; await fill(p, x, '2026-12-25');
    assert.deepEqual(await names(p), [x]); assert.equal(await p.locator('.card img').count(), 0);
  });
  await test('저장 실패 시 경고, 입력·목록 유지', async () => {
    const p = await setup({ data: doc(item('A', '2026-12-24')) });
    await p.evaluate(() => { Storage.prototype.setItem = () => { throw new Error('quota'); }; });
    await fill(p, 'B', '2026-12-25'); assert.match(await p.innerText('#e-save'), /저장하지 못했어요/); assert.equal(await p.inputValue('#f-company'), 'B');
    await p.click('#formDialog [data-close]'); assert.ok(await p.isVisible('#storageBanner')); assert.deepEqual(await names(p), ['A']);
  });
  await test('깨진 데이터·옛 버전은 원본을 남긴다', async () => {
    let p = await setup({ data: '{oops' }); assert.ok(await p.isVisible('#storageBanner')); assert.equal(await p.evaluate(() => localStorage['jobtrack.backup.damaged']), '{oops');
    p = await setup({ data: { items: [item('옛', '2026-12-25')] } }); assert.deepEqual(await names(p), ['옛']); assert.ok(await p.evaluate(() => localStorage['jobtrack.backup.v0']));
  });
  await test('백업 → 전체 삭제 → 복원 (JSON·CSV)', async () => {
    const src = doc(item('쉼표,"따옴표"', '2026-12-24', '서류'), item('=1+1', '2026-12-25', '합격'));
    for (const kind of ['Json', 'Csv']) {
      const p = await setup({ data: src }); await p.click('#openSettings'); if (kind === 'Json') await shot(p, 'settings');
      const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#export' + kind)]); const file = path.join(require('os').tmpdir(), dl.suggestedFilename()); await dl.saveAs(file);
      if (kind === 'Csv') { const b = fs.readFileSync(file); assert.deepEqual([...b.slice(0, 3)], [0xef, 0xbb, 0xbf]); assert.match(b.toString(), /"'=1\+1"/); }
      assert.ok((await stored(p)).lastBackupAt); assert.match(await p.innerText('#toasts'), /내려받았어요/);
      assert.ok(await p.isDisabled('#wipeBtn')); await p.fill('#wipeInput', '삭제'); await p.click('#wipeBtn');
      assert.equal(await p.evaluate(() => Object.keys(localStorage).length), 0); assert.ok(await p.isVisible('#empty'));
      await p.click('#openSettings'); await p.setInputFiles('#importFile', file); await p.click('#importReplace');
      assert.deepEqual((await stored(p)).items, src.items);
      await p.click('#openSettings'); await p.setInputFiles('#importFile', file); await p.click('#importMerge');
      assert.equal((await stored(p)).items.length, 2); // 합쳐도 중복 없음
      fs.unlinkSync(file);
    }
  });
  await test('엑셀에서 다시 저장한 CSV, 잘못된 파일', async () => {
    const p = await setup({ data: doc(item('A', '2026-12-24')) }); await p.click('#openSettings');
    const up = (name, s) => p.setInputFiles('#importFile', { name, mimeType: 'text/plain', buffer: Buffer.isBuffer(s) ? s : Buffer.from(s) });
    await up('x.json', 'nope'); await p.waitForSelector('#importErr:visible'); assert.match(await p.innerText('#importErr'), /읽을 수 없어요/);
    await up('x.json', '{"items":[{"company":1}]}'); await p.waitForFunction(() => /가져올 수 있는/.test(document.getElementById('importErr').textContent));
    await up('x.csv', '회사명,직무,마감일,상태\r\nB,기획,2026/12/5,서류\r\nC,,2026-12-05,서류\r\n');
    assert.match(await p.innerText('#importInfo'), /1곳.*1건/); await p.click('#importMerge');
    assert.deepEqual((await stored(p)).items.map(i => [i.company, i.deadline]), [['A', '2026-12-24'], ['B', '2026-12-05']]);
    await p.click('text=되돌리기'); assert.equal((await stored(p)).items.length, 1);
    const cp949 = Buffer.concat([Buffer.from([0xc8, 0xb8, 0xbb, 0xe7, 0xb8, 0xed, 0x2c, 0xc1, 0xf7, 0xb9, 0xab, 0x2c, 0xb8, 0xb6, 0xb0, 0xa8, 0xc0, 0xcf, 0x2c, 0xbb, 0xf3, 0xc5, 0xc2]), Buffer.from('\r\nD,PM,2026-12-30,'), Buffer.from([0xb0, 0xfc, 0xbd, 0xc9])]);
    await p.click('#openSettings'); await up('x.csv', cp949); assert.match(await p.innerText('#importInfo'), /1곳/);
  });
  await test('7일 백업 권유', async () => {
    const p = await setup({ data: doc(item('A', '2026-12-30', '관심', { createdAt: '2026-12-10T09:00:00+09:00' })) });
    assert.ok(await p.isVisible('#backupBanner')); await p.click('#backupLater'); await p.reload(); assert.ok(await p.isHidden('#backupBanner'));
    await p.clock.setFixedTime(new Date('2026-12-24T10:00:00+09:00')); await p.reload(); assert.ok(await p.isVisible('#backupBanner'));
    await Promise.all([p.waitForEvent('download'), p.click('#backupNow')]); assert.ok(await p.isHidden('#backupBanner'));
  });

  const three = n => [1, 2, 3].map(i => ({ name: n + i, reason: '근거 ' + i }));
  const good = { isJobPosting: true, competencies: three('역량'), keywords: three('경험') };
  const reply = (o, stop = 'end_turn') => ({ status: 200, headers: { 'access-control-allow-origin': '*' }, json: { stop_reason: stop, content: [{ type: 'text', text: JSON.stringify(o) }] } });
  const aiPage = async o => { const p = await setup({ extra: { 'jobtrack.aiKey': 'sk-ant-test-0123456789' }, ...o }); await p.click('#openAI'); await p.fill('#aiText', '데이터 분석 인턴을 모집합니다'); return p; };
  await test('AI: 끊김 → [다시 시도] → 형식 오류 재요청 → 결과·수정 유지 (No.12)', async () => {
    const p = await aiPage(); const api = 'https://api.anthropic.com/**'; let bodies = [];
    await p.route(api, r => r.abort()); await p.click('#aiRun'); await p.waitForSelector('#aiErr:visible');
    assert.match(await p.innerText('#aiErr'), /인터넷/); assert.equal(await p.innerText('#aiRun'), '다시 시도'); assert.equal(await p.inputValue('#aiText'), '데이터 분석 인턴을 모집합니다'); await shot(p, 'ai-error');
    await p.unroute(api); await p.route(api, r => { bodies.push(r.request().postDataJSON()); return r.fulfill(reply(bodies.length === 1 ? { ...good, keywords: [] } : good)); });
    await p.click('#aiRun'); await p.waitForSelector('#aiResult:visible'); assert.equal(bodies.length, 2); assert.match(await p.innerText('#aiResult'), /AI가 만든 결과/); await shot(p, 'ai');
    await p.locator('#aiResult input').first().fill('고친 역량'); await p.reload(); await p.click('#openAI'); assert.equal(await p.locator('#aiResult input').first().inputValue(), '고친 역량'); assert.equal(await p.locator('#aiResult input').count(), 6);
  });
  await test('AI: 5,000자 제한·잘못된 키·키 없음·하루 한도·중지', async () => {
    let p = await aiPage(), body; const api = 'https://api.anthropic.com/**';
    await p.route(api, r => { body = r.request().postDataJSON(); return r.fulfill({ status: 401, headers: { 'access-control-allow-origin': '*' }, json: { error: { message: 'x' } } }); });
    await p.fill('#aiText', '가'.repeat(6000)); assert.match(await p.innerText('#aiCount'), /앞부분 5,000자만/); await p.click('#aiRun'); await p.waitForSelector('#aiErr:visible');
    assert.match(await p.innerText('#aiErr'), /API 키가 올바르지/); assert.equal(body.messages[0].content.match(/가/g).length, 5000);
    await p.evaluate(() => localStorage['jobtrack.aiUsage'] = JSON.stringify({ date: '2026-12-23', count: 20 })); await p.click('#aiRun'); await p.waitForFunction(() => /20번/.test(document.getElementById('aiErr').textContent));
    await p.evaluate(() => localStorage.removeItem('jobtrack.aiUsage')); await p.unroute(api); await p.route(api, () => {}); await p.click('#aiRun'); assert.ok(await p.isVisible('#aiBusy'));
    await p.clock.runFor(10500); assert.match(await p.innerText('#aiBusyText'), /조금 더/); await p.click('#aiCancel'); await p.waitForSelector('#aiBusy', { state: 'hidden' });
    await p.click('#aiRun'); await p.clock.runFor(61000); await p.waitForSelector('#aiErr:visible'); assert.match(await p.innerText('#aiErr'), /1분/);
    p = await setup(); await p.click('#openAI'); await p.fill('#aiText', '공고'); await p.click('#aiRun'); assert.match(await p.innerText('#keyErr'), /API 키를 입력/);
  });
  await test('360·768·1440px: 가로 스크롤 없음, 44px 버튼, 16px 글자 (No.13)', async () => {
    for (const width of [360, 768, 1440]) {
      const p = await setup({ width, data: doc(item('W'.repeat(50), '2026-12-24', '불합격'), item('토스', '2029-12-24', '서류'), item('라인', '2026-12-22')) });
      const check = async where => assert.deepEqual(await p.evaluate(() => {
        const bad = []; if (document.documentElement.scrollWidth > innerWidth) bad.push('scroll');
        const root = document.querySelector('dialog[open]') || document.body; if (root.scrollWidth > root.clientWidth) bad.push('scroll in ' + root.id);
        for (const b of root.querySelectorAll('button,.input,summary,.choices label')) { const r = b.getBoundingClientRect(); if (r.width && (r.height < 44 || r.width < 44 || r.right > innerWidth + 1)) bad.push(`${b.id || b.className} ${r.width}x${r.height}`); if (r.width && b.scrollWidth > b.clientWidth + 1 && b.tagName === 'BUTTON') bad.push('clip ' + b.textContent); }
        for (const n of root.querySelectorAll('*')) if (n.getClientRects().length && parseFloat(getComputedStyle(n).fontSize) < 16) bad.push('small ' + n.tagName);
        return bad;
      }), [], `${width} ${where}`);
      await p.evaluate(() => document.fonts.ready); await check('main'); await shot(p, 'w' + width);
      await p.locator('.card').first().click(); await check('form'); if (width > 700) await shot(p, 'form' + width); await p.click('#formDialog [data-close]');
      await p.click('#openSettings'); await check('settings'); await p.click('#settingsDialog [data-close]'); await p.click('#openAI'); await check('ai');
    }
  });
  await test('200건: 저장 후 반영 0.1초 이내', async () => {
    const p = await setup({ data: doc(...Array.from({ length: 200 }, (_, i) => item('회사' + i, `2027-0${i % 9 + 1}-1${i % 10}`, '서류', { id: 'n' + i }))) });
    const cdp = await p.context().newCDPSession(p); await cdp.send('Performance.enable');
    const cost = async () => (await cdp.send('Performance.getMetrics')).metrics.find(m => m.name === 'TaskDuration').value;
    const a = await cost(); await p.evaluate(() => { saveData([...doc.items]); render(); document.body.offsetHeight; }); const took = (await cost() - a) * 1000;
    console.log(`  (${took.toFixed(0)}ms)`); assert.ok(took < 100);
  });
  await test('두 탭에서 써도 서로 덮어쓰지 않음', async () => {
    const p = await setup({ data: doc(item('A', '2026-12-24')) }); const q = await p.context().newPage(); await q.goto(url);
    await fill(q, 'B', '2030-12-25'); await p.waitForFunction(() => document.querySelectorAll('.card').length === 2); await fill(p, 'C', '2030-12-26'); assert.equal((await stored(p)).items.length, 3);
  });
  await test('실행 중 오류·보안 정책 위반 없음', async () => assert.deepEqual(pageErrors, []));
  await browser.close(); server.close();
  console.log(failed ? `\n실패 ${failed}건` : '\n모두 통과'); process.exit(failed ? 1 : 0);
})();
