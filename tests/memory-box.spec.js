// 伴侶記憶盒自動測試：直接開啟 repo 裡的 index.html，模擬使用者與 agent 的操作。
// 執行方式見 TESTING.md。測試不會連到外部服務，也不需要帳號或金鑰。
const { test, expect } = require('@playwright/test');
const path = require('path');
const { pathToFileURL } = require('url');

const PAGE = pathToFileURL(path.resolve(__dirname, '..', 'index.html')).href;
const OFFICIAL = 'https://boo-usaki.github.io/LoveyDovey-memory-box/';
const OLD_SYNC_KEY = 'companion-memory-shelf.sync';
const BACKUP_PASSWORD = '只給自己的密碼123';
const EVENT_GOAL = [
  '【整理目標】',
  '從測試伴侶A與測試使用者A的對話中，挑選值得長期保留的經歷、約定與資訊。',
  '即使過了很久，日後聊起時，測試伴侶A記得就接得上話的那些。',
  '不用每段對話都寫，一則都沒有也可以。'
].join('\n');
const REAL_DATE_FIELD = '- date：填入這段對話的現實日期（YYYY-MM-DD），用來判斷整理進度，讓下次能接著整理。';

const MEM = (from, title) => ({
  companion: '測試伴侶A', rounds: `${from}-${from + 9}`, title,
  fields: { '地點': '家', '場景概要': '概要' + title, '關鍵詞': ['詞'], '關鍵對話': '測試伴侶A：「嗨」', '情感變化及影響': '平穩' },
});
const EV = (kw, date, len = 2) => ({
  category: 'FIR', date, keywords: kw,
  fields: { '時間': date.replace(/-/g, '/') + ' 晚上', '地點': '家裡', '細節': ['細節句子。'.repeat(len)] },
});
const realMemories = page => page.evaluate(() => state.memories.filter(m => !m.example).length);

/* 開一台「裝置」：獨立的瀏覽器資料、剪貼簿權限、收集頁面錯誤 */
async function openDevice(browser, { viewport = { width: 1280, height: 1000 }, mobile = false, init } = {}) {
  const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const page = await context.newPage();
  page.errors = []; page.on('pageerror', e => page.errors.push(e.message));
  if (init) await page.addInitScript(init);
  await page.goto(PAGE);
  await page.waitForTimeout(300);
  return { context, page };
}

test.describe('記憶體', () => {
  test('輪數範圍同步指令與範例，分批匯入接續到指定終點，超出時整批保留原狀', async ({ browser }) => {
    const { context, page } = await openDevice(browser);
    await page.evaluate(() => memoryShelf.addCompanion('測試伴侶A'));
    const from = page.locator('#memFrom'), to = page.locator('#memTo');
    await expect(from).toHaveValue('1');
    await expect(to).toHaveValue('');
    await from.fill('21');
    await to.fill('25');
    const short = await page.evaluate(() => memoryShelf.prompt());
    expect(short).toContain('從第 21 輪到第 25 輪（含）');
    expect(short).toContain('"rounds": "21-25"');
    await page.click('#viewCompanionPrompt');
    await expect(page.locator('#promptText')).toHaveValue(short);
    await page.keyboard.press('Escape');
    await to.fill('50');
    await expect(page.locator('#progressText')).toContainText('還沒整理過');
    const send = entries => page.evaluate(ms => memoryShelf.importMemories(ms), entries);
    expect(await send([MEM(21, '正常'), MEM(51, '超出')])).toMatchObject({ ok: false });
    expect(await realMemories(page)).toBe(0);
    expect(await send([MEM(21, '第一批')])).toMatchObject({ ok: true, lastRound: 30 });
    await page.reload();
    await expect(from).toHaveValue('31');
    await expect(to).toHaveValue('50');
    expect(await send([MEM(31, '第二批'), MEM(41, '第三批')])).toMatchObject({ ok: true, lastRound: 50 });
    await expect(from).toHaveValue('51');
    await expect(to).toHaveValue('');
    await from.fill('11');
    await to.fill('20');
    expect(await send([MEM(11, '補整理')])).toMatchObject({ ok: true, lastRound: 50 });
    await expect(from).toHaveValue('51');
    await page.click('#memProgress summary');
    await page.fill('#progRound', '10');
    await page.click('#saveProgress');
    await page.evaluate(async () => {
      setTransferred(state.memories[0], true);
      await restoreBackup(backupJSON());
    });
    await expect(from).toHaveValue('11');
    expect(await send([MEM(11, '再次接續')])).toMatchObject({ ok: true, lastRound: 20 });
    await expect(from).toHaveValue('21');
    expect(page.errors).toEqual([]);
    await context.close();
  });

  test('日期範圍含首尾、跨月接續，輪數和日期各自保存，手動進度可以更正', async ({ browser }) => {
    const { context, page } = await openDevice(browser);
    await page.evaluate(() => memoryShelf.addCompanion('測試伴侶A'));
    await page.fill('#memFrom', '101');
    await page.fill('#memTo', '120');
    await page.click('#modeDate');
    await expect(page.locator('#memFrom')).toHaveValue('');
    await page.fill('#memFrom', '2024-02-28');
    await page.fill('#memTo', '2024-02-29');
    await page.click('#modeRounds');
    await expect(page.locator('#memFrom')).toHaveValue('101');
    await expect(page.locator('#memTo')).toHaveValue('120');
    await page.click('#modeDate');
    const prompt = await page.evaluate(() => memoryShelf.prompt());
    expect(prompt).toContain('從2024-02-28到2024-02-29（含指定日期）');
    expect(prompt).toContain('"until": "YYYY-MM-DD"');
    const send = (n, until) => page.evaluate(m => memoryShelf.importMemories([m]), { ...MEM(n, '日期測試'), until });
    expect((await send(1, '2024-03-01')).ok).toBe(false);
    expect((await send(1, '2024-02-28')).ok).toBe(true);
    await expect(page.locator('#memFrom')).toHaveValue('2024-02-29');
    await expect(page.locator('#memTo')).toHaveValue('2024-02-29');
    expect(await page.evaluate(() => memoryShelf.prompt())).toContain('"rounds": "11-20"');
    expect((await send(11, '2024-02-29')).ok).toBe(true);
    await expect(page.locator('#memFrom')).toHaveValue('2024-03-01');
    await expect(page.locator('#memTo')).toHaveValue('');
    await page.click('#memProgress summary');
    await page.fill('#progRound', '40');
    await page.fill('#progDate', '2025-12-31');
    await page.click('#saveProgress');
    await expect(page.locator('#memFrom')).toHaveValue('2026-01-01');
    expect(await page.evaluate(() => memoryShelf.prompt())).toContain('"rounds": "41-50"');
    expect(page.errors).toEqual([]);
    await context.close();
  });

  test('不同伴侶、事件、舊共用範圍與備份各自獨立，手機可調整起訖', async ({ browser }) => {
    const { context, page } = await openDevice(browser, { viewport: { width: 360, height: 800 }, mobile: true });
    await page.evaluate(() => {
      memoryShelf.addCompanion('測試伴侶A');
      state.settings.rangeNote = '舊的共用範圍';
      save();
    });
    await page.reload();
    await page.click('#openFormat');
    await expect(page.locator('#legacyRange')).toContainText('舊的共用範圍');
    await page.keyboard.press('Escape');
    await page.fill('#memFrom', '12');
    await page.fill('#memTo', '30');
    await page.click('#tabEv');
    await expect(page.locator('#memRange')).toBeHidden();
    await page.fill('#evFrom', '2025-02-01');
    await page.click('#tabMem');
    await expect(page.locator('#memFrom')).toHaveValue('12');
    await page.evaluate(() => memoryShelf.addCompanion('測試伴侶B'));
    await expect(page.locator('#memFrom')).toHaveValue('1');
    await page.click('#modeDate');
    await page.fill('#memTo', '2026-01-01');
    const backup = await page.evaluate(() => backupJSON());
    await page.click('#memResume');
    await page.evaluate(b => restoreBackup(b), backup);
    await expect(page.locator('#memTo')).toHaveValue('2026-01-01');
    const [a, b] = await page.evaluate(() => ['測試伴侶A', '測試伴侶B'].map(n => memoryShelf.prompt(n)));
    expect(a).toContain('從第 12 輪到第 30 輪');
    expect(b).toContain('從對話開頭到2026-01-01');
    expect(a + b).not.toContain('舊的共用範圍');
    expect(a + b).not.toContain('2025-02-01');
    expect(await page.locator('#memRange').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.locator('#companions button').first().click();
    await expect(page.locator('#memTo')).toHaveValue('30');
    await page.click('#tabEv');
    await expect(page.locator('#evFrom')).toHaveValue('2025-02-01');
    expect(page.errors).toEqual([]);
    await context.close();
  });

  test('範圍填反或輪數無效會提示，阻止複製和 AI 取得指令', async ({ browser }) => {
    const { context, page } = await openDevice(browser);
    await page.evaluate(() => memoryShelf.addCompanion('測試伴侶A'));
    for (const n of ['0', '1.5']) {
      await page.fill('#memTo', n);
      await expect(page.locator('#memRangeHint')).toContainText('整數');
      await expect(page.locator('#copyCompanionPrompt')).toBeDisabled();
    }
    await page.fill('#memFrom', '31');
    await page.fill('#memTo', '30');
    await expect(page.locator('#viewCompanionPrompt')).toBeDisabled();
    await expect(page.evaluate(() => memoryShelf.prompt())).rejects.toThrow('起始輪數');
    await page.click('#memResume');
    await expect(page.locator('#memFrom')).toHaveValue('1');
    await page.click('#modeDate');
    await page.fill('#memFrom', '2026-04-02');
    await page.fill('#memTo', '2026-04-01');
    await expect(page.locator('#copyCompanionPrompt')).toBeDisabled();
    await expect(page.evaluate(() => memoryShelf.prompt())).rejects.toThrow('還晚');
    await page.fill('#memTo', '');
    await expect(page.locator('#copyCompanionPrompt')).toBeEnabled();
    expect(page.errors).toEqual([]);
    await context.close();
  });

  test('整理指令會交代模型承接目標與欄位規則', async ({ browser }) => {
    const { context, page } = await openDevice(browser);
    const prompt = await page.evaluate(() => {
      memoryShelf.addCompanion('測試伴侶A', '測試使用者A');
      return memoryShelf.prompt('測試伴侶A');
    });
    expect(prompt).toContain('模型換代以後，測試伴侶A還是測試伴侶A');
    expect(prompt).toContain('測試伴侶A遇到這種情況會怎麼想、怎麼說、怎麼做');
    expect(prompt).toContain('測試伴侶A與測試使用者A是如何相處的，共同建造了哪些記憶');
    expect(prompt).toContain('這是之後喚醒記憶時，讓測試伴侶A一眼知道當時情況的簡略摘要');
    expect(prompt).toContain('像講故事一樣寫成通順的句子，交代前因後果和測試伴侶A的態度');
    expect(prompt).toContain('吃了什麼、決定了什麼要寫具體，一連串的鬥嘴或問答用一句話說出是怎樣的互動');
    expect(prompt).toContain('原句放在「關鍵對話」，情緒與關係意義放在「情感變化及影響」');
    expect(prompt).not.toContain('照原文寫清楚主詞');
    expect(prompt).not.toContain('不要合併成「兩人都說了」');
    expect(prompt).toContain('先依照整理目標與欄位規則完成每則記憶體；完成後，再以整則為單位檢查字數');
    expect(prompt).toContain('每則記憶體的完整內容（包含標題、欄位名稱與標點符號）最多 500 字');
    expect(prompt).toContain('測試伴侶A的句數要大於或等於測試使用者A');
    expect(prompt).toContain('總句數依這段對話的內容決定，不固定條數');
    expect(prompt).toContain('「場景概要」或「情感變化及影響」寫到的承諾、關係定義或相處習慣，要附上直接說出它的原句');
    expect(prompt).toContain('測試伴侶A與測試使用者A的情緒、理解或關係有什麼變化');
    expect(prompt).not.toContain('充分使用');

    const sceneOnlyPrompt = await page.evaluate(() => {
      state.settings.format = ['# [標題]', '', '- 場景概要：'].join('\n');
      save();
      return memoryShelf.prompt('測試伴侶A');
    });
    expect(sceneOnlyPrompt).toContain('對話內容以轉述呈現。');
    expect(sceneOnlyPrompt).not.toContain('原句放在「關鍵對話」');
    expect(sceneOnlyPrompt).not.toContain('情緒與關係意義放在「情感變化及影響」');

    const quoteOnlyPrompt = await page.evaluate(() => {
      state.settings.format = ['# [標題]', '', '- 關鍵對話：'].join('\n');
      save();
      return memoryShelf.prompt('測試伴侶A');
    });
    expect(quoteOnlyPrompt).toContain('總句數依這段對話的內容決定，不固定條數');
    expect(quoteOnlyPrompt).not.toContain('要附上直接說出它的原句');

    const noScenePrompt = await page.evaluate(() => {
      state.settings.format = ['# [標題]', '', '- 地點：', '- 關鍵詞：'].join('\n');
      save();
      return memoryShelf.prompt('測試伴侶A');
    });
    expect(noScenePrompt).not.toContain('場景概要：這是之後喚醒記憶時');
    expect(noScenePrompt).not.toContain('- 場景概要');
    expect(noScenePrompt).not.toContain('【欄位規則】');
    expect(page.errors).toEqual([]);
    await context.close();
  });

  test('使用說明分清楚內建瀏覽器與純文字流程，伴侶頁不重複塞說明', async ({ browser }) => {
    const { context, page } = await openDevice(browser);
    await page.evaluate(() => {
      memoryShelf.addCompanion('測試伴侶A', '測試使用者A');
      state.current = '測試伴侶A';
      state.tab = 'memory';
      render();
    });
    await expect(page.locator('#promptNote')).toBeHidden();
    await expect(page.locator('#promptNote')).toHaveText('');
    await expect(page.locator('#flowStep3Note')).toContainText('AI 直接寫進記憶盒時可以略過這一步');

    const guide = page.locator('#guideSheet');
    await expect(guide).toContainText('使用 Agent 桌面版程式時，可選擇以下兩種操作方式');
    await expect(guide).toContainText('再請 AI 讀取這個網頁，告訴它要整理哪位伴侶的「記憶體」或「事件」');
    await expect(guide).toContainText('切換「記憶體」或「事件」膠囊');
    await expect(guide).toContainText('點擊【交給 AI 整理】的「複製指令」');
    await expect(guide).toContainText('AI 只能在聊天視窗回覆文字時');
    await expect(guide).not.toContainText('妳不用複製指令');
    await expect(guide).not.toContainText('記憶體卡片長這樣');
    await expect(guide).not.toContainText('雨夜的便利商店');
    await expect(page.locator('#guideSample')).toHaveCount(0);

    await page.evaluate(() => {
      companionRecord('測試伴侶A').files = [{ id: 'test-file', name: '測試伴侶A對話.txt', size: 1234, uploadedAt: new Date().toISOString() }];
      render();
    });
    await expect(page.locator('#promptNote')).toBeHidden();
    await expect(page.locator('#promptNote')).toHaveText('');

    await page.evaluate(() => { state.tab = 'event'; render(); });
    await expect(page.locator('#promptNote')).toBeHidden();
    await expect(page.locator('#promptNote')).toHaveText('');
    await expect(page.locator('#flowStep3Note')).toContainText('匯入前可以勾選想保留的事件');
    expect(page.errors).toEqual([]);
    await context.close();
  });

  test('三步驟長條面板依序排列，多檔案完整顯示、下載和二次確認移除', async ({ browser }) => {
    const { context, page } = await openDevice(browser);
    await page.evaluate(() => memoryShelf.addCompanion('測試伴侶A'));
    const panel = page.locator('#companionPanel');
    const files = panel.locator('#fileList li');
    await expect(files).toHaveText('還沒有上傳');
    const names = ['測試對話_export_2026-11-24 09_39_40.txt', '對話_' + 'abcdef'.repeat(17) + '.txt'];
    for (const name of names) {
      await panel.locator('#chatFile').setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from('測試內容') });
      await expect(files.first().locator('.fname')).toHaveText(name);
    }
    await expect(files).toHaveCount(2);
    const [download] = await Promise.all([
      page.waitForEvent('download'), files.last().getByRole('button', { name: '下載 ' + names[0] }).click()
    ]);
    expect(download.suggestedFilename()).toBe(names[0]);
    for (const [width, palette, tab] of [[1280, 'night', 'tabEv'], [912, 'peach', 'tabMem'], [761, 'lilac', 'tabEv'], [390, 'night', 'tabMem'], [320, 'berry', 'tabEv']]) {
      await page.setViewportSize({ width, height: 950 });
      await page.evaluate(p => document.documentElement.dataset.palette = p, palette);
      await page.click('#' + tab);
      const layout = await panel.evaluate(el => {
        const rows = [...el.querySelectorAll('.flow-step')].map(n => n.getBoundingClientRect());
        const bounds = el.getBoundingClientRect();
        const controls = [...el.querySelectorAll('button, .file-btn, .file-meta span')];
        return {
          stacked: rows.length === 3 && rows[0].bottom <= rows[1].top && rows[1].bottom <= rows[2].top,
          fits: bounds.right <= innerWidth && bounds.bottom - rows[2].bottom < 3 &&
            [...el.querySelectorAll('.flow-step, .files li, .fname')].every(n => n.scrollWidth <= n.clientWidth + 1),
          singleLine: controls.every(n => {
            const text = document.createRange();
            text.selectNodeContents(n.firstChild);
            return text.getClientRects().length === 1;
          }),
          aligned: [...el.querySelectorAll('.file-btn, .flow-actions, #importHere')].every(n =>
            Math.abs(n.getBoundingClientRect().right - rows[0].right) < 1)
        };
      });
      expect(layout, String(width)).toEqual({ stacked: true, fits: true, singleLine: true, aligned: true });
    }
    const remove = files.first().getByRole('button', { name: '移除 ' + names[1] });
    await remove.click();
    await expect(remove).toHaveText('確定移除');
    await expect(files).toHaveCount(2);
    expect(await remove.evaluate(b => b.scrollWidth <= b.clientWidth && b.getBoundingClientRect().right <= innerWidth)).toBe(true);
    await remove.click();
    await expect(files).toHaveCount(1);
    await page.reload();
    await expect(files.locator('.fname')).toHaveText(names[0]);
    expect(page.errors).toEqual([]);
    await context.close();
  });

  test('WebMCP 讓瀏覽器 AI 直接讀取上傳檔、取得指令並匯入記憶體', async ({ browser }) => {
    const webMcpStub = () => {
      window.__webMcpTools = [];
      Object.defineProperty(document, 'modelContext', { configurable: true, value: {
        registerTool(tool) { window.__webMcpTools.push(tool); return Promise.resolve(); },
        waitForToolsUntil(promise) { window.__webMcpReady = Promise.resolve(promise); },
      } });
    };
    const { context, page } = await openDevice(browser, { init: webMcpStub });
    await page.waitForFunction(() => window.__webMcpTools.length === 10);
    const names = await page.evaluate(() => window.__webMcpTools.map(tool => tool.name));
    expect(names).toEqual([
      'memory_shelf_list', 'memory_shelf_prompt', 'memory_shelf_read_file', 'memory_shelf_import_memories',
      'memory_shelf_event_prompt', 'memory_shelf_set_event_range', 'memory_shelf_import_events',
      'memory_shelf_pending_event', 'memory_shelf_resolve_event', 'memory_shelf_events',
    ]);

    await page.evaluate(async () => {
      memoryShelf.addCompanion('測試伴侶A', '測試使用者A');
      companionRecord('測試伴侶A').files = [{ id: 'f-webmcp', name: '測試伴侶A對話.txt', size: 18, uploadedAt: new Date().toISOString() }];
      await fileDB.put('f-webmcp', '第一輪對話\n第二輪對話\n第三輪對話');
      save();
    });
    const listResult = await page.evaluate(() => window.__webMcpTools.find(tool => tool.name === 'memory_shelf_list').execute({}));
    expect(listResult.ok).toBe(true);
    expect(listResult.companions[0].files[0].name).toBe('測試伴侶A對話.txt');

    const promptResult = await page.evaluate(() => window.__webMcpTools.find(tool => tool.name === 'memory_shelf_prompt').execute({ companion: '測試伴侶A' }));
    expect(promptResult.ok).toBe(true);
    expect(promptResult.prompt).toContain('模型換代以後，測試伴侶A還是測試伴侶A');
    await page.fill('#memTo', '10');
    const bounded = await page.evaluate(() => window.__webMcpTools.find(t => t.name === 'memory_shelf_prompt').execute({ companion: '測試伴侶A' }));
    expect(bounded.prompt).toContain('從第 1 輪到第 10 輪（含）');

    const fileResult = await page.evaluate(() => window.__webMcpTools.find(tool => tool.name === 'memory_shelf_read_file').execute({ companion: '測試伴侶A' }));
    expect(fileResult).toMatchObject({ ok: true, companion: '測試伴侶A', start: 0, hasMore: false });
    expect(fileResult.content).toBe('第一輪對話\n第二輪對話\n第三輪對話');
    expect(fileResult.file.name).toBe('測試伴侶A對話.txt');

    const imported = await page.evaluate(memories => window.__webMcpTools.find(tool => tool.name === 'memory_shelf_import_memories').execute({ companion: '測試伴侶A', memories }), [MEM(1, 'WebMCP 匯入')]);
    expect(imported).toMatchObject({ ok: true, added: 1, replaced: 0, lastRound: 10 });
    expect(await realMemories(page)).toBe(1);
    expect(await page.evaluate(() => window.__webMcpTools.find(tool => tool.name === 'memory_shelf_read_file').annotations)).toMatchObject({ readOnlyHint: true, untrustedContentHint: true });
    expect(await page.evaluate(() => window.__webMcpTools.find(tool => tool.name === 'memory_shelf_import_memories').annotations)).toMatchObject({ readOnlyHint: false, consequentialHint: true });
    const staged = await page.evaluate(events => window.__webMcpTools.find(t => t.name === 'memory_shelf_import_events')
      .execute({ companion: '測試伴侶A', category: 'DIA', events }), [EV('甲', '2026-01-01'), EV('乙', '2026-01-02')]);
    expect(staged.needsReview).toBe(true);
    await page.locator('#eventReviewList input').first().uncheck();
    await expect(page.locator('#eventReviewList pre').last()).toContainText('[DIA-01-01] 乙');
    expect(await page.evaluate(() => window.__webMcpTools.find(t => t.name === 'memory_shelf_pending_event').execute({})))
      .toMatchObject({ review: { count: 2, selected: 1 } });
    const appended = await page.evaluate(events => window.__webMcpTools.find(t => t.name === 'memory_shelf_import_events')
      .execute({ companion: '測試伴侶A', events }), [EV('丙', '2026-01-03')]);
    expect(appended).toMatchObject({ ok: true, needsReview: true, appended: 1, count: 3 });
    await expect(page.locator('#eventReviewList input').first()).not.toBeChecked();
    await expect(page.locator('#eventReviewList select').last()).toBeEnabled();
    await page.locator('#eventReviewList input').last().uncheck();
    await page.click('#confirmEventReview');
    expect(await page.evaluate(() => liveEvents().map(e => [e.cat, e.keywords]))).toEqual([['DIA', '乙']]);
    expect(page.errors).toEqual([]);
    await context.close();
  });

  test('agent 匯入、重複匯入會更新、貼上回覆、標記已轉移', async ({ browser }) => {
    const { context, page } = await openDevice(browser);
    const r = await page.evaluate(list => { memoryShelf.addCompanion('測試伴侶A', '測試使用者A'); return memoryShelf.importMemories(JSON.stringify(list), '測試伴侶A'); }, [MEM(1, '雨夜'), MEM(11, '晴天')]);
    expect(r.ok).toBe(true);
    expect(r.added).toBe(2);
    expect(await page.evaluate(() => memoryShelf.list()[0].lastRound)).toBe(20);

    await page.evaluate(m => memoryShelf.importMemories(JSON.stringify([m]), '測試伴侶A'), MEM(11, '晴天改'));
    const titles = await page.evaluate(() => state.memories.filter(m => !m.example).map(m => m.title).sort());
    expect(titles).toEqual(['晴天改', '雨夜']);

    await page.evaluate(() => { state.settings.previewFirst = true; save(); });
    expect(await page.evaluate(() => memoryShelf.prompt('測試伴侶A'))).toContain('先只整理第一則作為預覽');

    await page.click('#importHere');
    await page.fill('#importText', JSON.stringify([MEM(21, '貼上的')]));
    await page.click('#doImport');
    await expect.poll(() => realMemories(page)).toBe(3);

    await page.evaluate(() => { closeSheets(); state.current = '測試伴侶A'; state.tab = 'memory'; state.view = 'todo'; render(); });
    await page.locator('#cards button', { hasText: '已轉移' }).first().click();
    await expect.poll(() => page.evaluate(() => state.memories.filter(m => m.transferred).length)).toBe(1);
    expect(page.errors).toEqual([]);
    await context.close();
  });

  test('舊預設格式會移除伴侶覺得重要的事', async ({ browser }) => {
    const legacyDefault = () => localStorage.setItem('companion-memory-shelf.v1', JSON.stringify({
      memories: [], events: [], companions: [], meta: {}, settings: {
        format: ['# [標題]', '', '- 地點：', '- 場景概要：', '- 關鍵詞：', '- 關鍵對話：', '- 情感變化及影響：', '- {伴侶}覺得重要的事：'].join('\n')
      }
    }));
    const { context, page } = await openDevice(browser, { init: legacyDefault });
    await page.evaluate(() => openSheet('formatSheet'));
    expect(await page.locator('#formatText').inputValue()).not.toContain('{伴侶}覺得重要的事');
    expect(await page.evaluate(() => buildPrompt(state.settings, promptCtx('測試伴侶A')))).not.toContain('覺得重要的事');
    expect(page.errors).toEqual([]);
    await context.close();
  });
});

test.describe('事件', () => {
  test('編輯首行從 CS-01-01 移到 DIA-01-07，重開、複製和下次編號都跟著更新', async ({ browser }) => {
    const { context, page } = await openDevice(browser);
    const name = '測試伴侶A';
    const before = await page.evaluate(({ name, daily, profile }) => {
      memoryShelf.addCompanion(name);
      memoryShelf.importEvents(daily, name, 'DIA');
      memoryShelf.importEvents([profile], name, 'CS');
      return { ...state.events.find(e => e.cat === 'CS') };
    }, { name, daily: Array.from({ length: 6 }, (_, i) => EV('日常' + i, '2026-02-02')),
      profile: { ...EV('改分類', '2026-01-31'), date: '2026-02-03' } });
    const original = page.locator('.ev-item').filter({ hasText: '[CS-01-01]' });
    await original.getByText('編輯').click();
    const editor = page.locator('.ev-item textarea');
    await editor.fill((await editor.inputValue()).replace('[CS-01-01]', '[DIA-01-07]'));
    await page.locator('.ev-item').getByText('儲存', { exact: true }).click();
    const moved = page.locator('.ev-item').filter({ hasText: '[DIA-01-07]' });
    await expect(moved).toHaveCount(1, { timeout: 2000 });
    await expect(original).toHaveCount(0);
    await page.reload();
    await page.click('#tabEv');
    await expect(moved).toContainText('改分類');
    await expect(page.locator('.slot-head').filter({ hasText: '[CS-01]' })).toHaveCount(0);
    const after = await page.evaluate(name => ({
      item: state.events.find(e => e.keywords === '改分類'),
      body: slotBody(name, 'DIA', evRec(name, 'DIA').slots[0]),
      old: memoryShelf.events(name, 'CS').flatMap(s => s.items),
      count: liveEvents().length
    }), name);
    expect(after.item).toMatchObject({ ...before, cat: 'DIA', idx: 7, updatedAt: expect.any(Number) });
    expect(after.body).toContain('[DIA-01-07] 改分類');
    expect(after.old).toEqual([]);
    expect(after.count).toBe(7);
    await page.evaluate(({ name, e }) => memoryShelf.importEvents([e], name, 'DIA'), { name, e: EV('再接續', '2026-02-04') });
    await expect(page.locator('.ev-code').last()).toHaveText('[DIA-01-08]');
    await page.evaluate(async () => restoreBackup(backupJSON()));
    await expect(moved).toHaveCount(1);
    await page.evaluate(({ name, e }) => memoryShelf.importEvents([e], name, 'CS'), { name, e: EV('新設定', '2026-02-05') });
    await expect(page.locator('.ev-code').last()).toHaveText('[CS-01-02]');
    expect(page.errors).toEqual([]);
    await context.close();
  });

  test('待確認提示只在所屬伴侶的事件頁，位於操作面板和事件清單之間', async ({ browser }) => {
    const { context, page } = await openDevice(browser);
    await page.evaluate(events => {
      memoryShelf.addCompanion('測試伴侶A');
      memoryShelf.addCompanion('測試伴侶B');
      memoryShelf.importEvents(events, '測試伴侶B');
    }, [EV('甲', '2026-01-01'), EV('乙', '2026-01-02')]);
    await page.locator('#eventReviewList input').first().uncheck();
    await page.click('#eventReviewSheet [data-close]');
    const bar = page.locator('#evPendingBar');
    await expect(bar).toContainText('測試伴侶B 有 2 則事件待確認');
    await expect(page.locator('.head + #evPendingBar + #listHead')).toBeVisible();
    for (const width of [1280, 360]) {
      await page.setViewportSize({ width, height: 850 });
      const [head, pending, list] = await Promise.all(['.head', '#evPendingBar', '#listHead'].map(s => page.locator(s).boundingBox()));
      expect(head.y + head.height).toBeLessThan(pending.y);
      expect(pending.y + pending.height).toBeLessThan(list.y);
      expect(pending.x + pending.width).toBeLessThanOrEqual(width);
    }
    await page.click('#tabMem');
    await expect(bar).toBeHidden();
    await page.click('#tabEv');
    await expect(bar).toBeVisible();
    await page.locator('#companions button').filter({ hasText: '測試伴侶A' }).click();
    await expect(bar).toBeHidden();
    await expect(page.locator('#evPendingText')).toBeEmpty();
    await page.locator('#companions button').filter({ hasText: '測試伴侶B' }).click();
    await page.click('#evPendingGo');
    await expect(page.locator('#eventReviewCount')).toHaveText('已選 1 / 2 則');
    await expect(page.locator('#eventReviewList input').first()).not.toBeChecked();
    expect(await page.evaluate(() => liveEvents().length)).toBe(0);
    expect(page.errors).toEqual([]);
    await context.close();
  });

  test('勾選與分類可接續，只有勾選的事件會編號、推進日期', async ({ browser }) => {
    const { context, page } = await openDevice(browser, { viewport: { width: 360, height: 740 }, mobile: true });
    await expect(page).toHaveTitle('伴侶記憶盒');
    await page.evaluate(events => {
      memoryShelf.addCompanion('測試伴侶A');
      memoryShelf.importEvents(events, '測試伴侶A');
    }, [EV('甲', '2026-01-01'), EV('略過', '2026-01-02'), EV('乙', '2026-01-03'), EV('丙', '2026-01-04')]);
    const picks = page.locator('#eventReviewList input'), confirm = page.locator('#confirmEventReview');
    const heads = async () => (await page.locator('#eventReviewList pre').allTextContents()).map(t => t.split('\n')[0]);
    await page.click('#unpickAllEvents');
    await expect(confirm).toBeDisabled();
    expect(await heads()).toEqual(['甲', '略過', '乙', '丙']);
    await page.click('#pickAllEvents');
    await expect(page.locator('#eventReviewCount')).toHaveText('已選 4 / 4 則');
    expect(await heads()).toEqual(['[FIR-01-01] 甲', '[FIR-01-02] 略過', '[FIR-01-03] 乙', '[FIR-01-04] 丙']);
    await picks.nth(1).uncheck();
    expect(await heads()).toEqual(['[FIR-01-01] 甲', '略過', '[FIR-01-02] 乙', '[FIR-01-03] 丙']);
    await picks.nth(3).uncheck();
    await page.locator('#eventReviewList select').first().selectOption('DIA');
    expect(await heads()).toEqual(['[DIA-01-01] 甲', '略過', '[FIR-01-01] 乙', '丙']);
    await page.locator('#eventReviewList select').nth(2).selectOption('DIA');
    expect(await heads()).toEqual(['[DIA-01-01] 甲', '略過', '[DIA-01-02] 乙', '丙']);
    await page.click('#eventReviewSheet [data-close]');
    expect(await page.evaluate(() => liveEvents().length)).toBe(0);
    await page.reload();
    await expect(page.locator('#evPendingBar')).toBeHidden();
    await page.click('#tabEv');
    await page.getByRole('button', { name: '繼續挑選' }).click();
    await expect(page.locator('#eventReviewCount')).toHaveText('已選 2 / 4 則');
    await expect(picks.nth(1)).not.toBeChecked();
    await expect(page.locator('#eventReviewList select').first()).toHaveValue('DIA');
    expect(await heads()).toEqual(['[DIA-01-01] 甲', '略過', '[DIA-01-02] 乙', '丙']);
    expect(await page.evaluate(() => getReview().items.every(e => !('slot' in e || 'idx' in e)))).toBe(true);
    expect(await page.locator('#eventReviewList').evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
    await confirm.click();
    await expect(page.locator('#evPendingBar')).toBeHidden();
    expect(await page.evaluate(() => liveEvents().map(e => [e.keywords, evCode(e)]))).toEqual([['甲','[DIA-01-01]'],['乙','[DIA-01-02]']]);
    expect(await page.evaluate(() => eventRange('測試伴侶A').from)).toBe('2026-01-04');
    expect(page.errors).toEqual([]);
    await context.close();
  });

  test('舊版 18 則接回第 19 則，重送不重選，重開仍保留勾選和分類', async ({ browser }) => {
    const { context, page } = await openDevice(browser, { viewport: { width: 360, height: 740 }, mobile: true });
    const old = Array.from({ length: 18 }, (_, i) => EV('舊事件' + (i + 1), '2026-01-01'));
    await page.evaluate(events => {
      const companion = '測試伴侶A';
      memoryShelf.addCompanion(companion);
      const items = parseEventImport(events, 'FIR').items.map(e => ({ ...e, companion }));
      items[0].selected = false;
      items[1].cat = 'DIA';
      const data = JSON.parse(localStorage.getItem(STORE_KEY));
      data.evr = { at: Date.now(), data: { companion, items } };
      localStorage.setItem(STORE_KEY, JSON.stringify(data));
    }, old);
    await page.reload();
    await page.click('#tabEv');
    await page.click('#evPendingGo');
    const checks = page.locator('#eventReviewList input'), cats = page.locator('#eventReviewList select');
    await checks.nth(2).uncheck();
    await cats.nth(2).selectOption('EV');
    await page.click('#eventReviewSheet [data-close]');
    await page.click('#importHere');
    await page.fill('#importText', JSON.stringify([old[2], EV('第十九件事', '2026-01-02')]));
    await page.click('#doImport');
    await expect(page.locator('#eventReviewCount')).toHaveText('已選 17 / 19 則');
    await expect(checks.last()).toBeFocused();
    await expect(checks.last()).toBeInViewport();
    await expect(page.locator('#eventReviewList pre').last()).toContainText('第十九件事');
    expect(await page.evaluate(() => [liveEvents().length, eventRange('測試伴侶A').from, peekEv('測試伴侶A','FIR').slots.length])).toEqual([0, '', 0]);
    await page.reload();
    await page.click('#tabEv');
    await page.click('#evPendingGo');
    await expect(checks).toHaveCount(19);
    await expect(checks.first()).not.toBeChecked();
    await expect(checks.nth(2)).not.toBeChecked();
    await expect(cats.nth(1)).toHaveValue('DIA');
    await expect(cats.nth(2)).toHaveValue('EV');
    await expect(checks.last()).toBeChecked();
    expect(page.errors).toEqual([]);
    await context.close();
  });

  test('各伴侶可同時待選，備份復原、確認或清空只影響自己的清單', async ({ browser }) => {
    const { context, page } = await openDevice(browser);
    const a = '測試伴侶A', b = '測試伴侶B';
    const backup = await page.evaluate(([a,b,first,second,third]) => {
      memoryShelf.addCompanion(a); memoryShelf.addCompanion(b);
      memoryShelf.importEvents([first], a, 'DIA', { review: true });
      memoryShelf.importEvents([second], b);
      memoryShelf.importEvents([third], a);
      return backupJSON();
    }, [a,b,EV('原指定', '2026-02-01'),EV('另一位的事件', '2026-02-02'),EV('後來追加', '2026-02-03')]);
    const cats = page.locator('#eventReviewList select');
    await expect(cats.first()).toBeDisabled();
    await expect(cats.last()).toBeEnabled();
    expect(await page.evaluate(n => memoryShelf.eventPrompt(n), a)).not.toContain('另一位的事件');
    expect(await page.evaluate(n => memoryShelf.eventPrompt(n), a)).toContain('後來追加');
    await page.click('#confirmEventReview');
    expect(await page.evaluate(() => liveEvents().map(e => [e.companion,e.cat]))).toEqual([[a,'DIA'],[a,'FIR']]);
    expect(await page.evaluate(n => [peekEv(n, 'DIA').from, eventRange(n).from], a)).toEqual(['2026-02-02', '2026-02-04']);
    await page.locator('#companions button').filter({ hasText: b }).click();
    await expect(page.locator('#evPendingBar')).toContainText('有 1 則事件待確認');
    await page.evaluate(text => restoreBackup(text), backup);
    await page.reload();
    await page.locator('#companions button').filter({ hasText: b }).click();
    await page.click('#tabEv');
    await page.click('#evPendingGo');
    await expect(page.locator('#eventReviewList pre')).toContainText('另一位的事件');
    await page.click('#cancelEventReview');
    await page.click('#cancelEventReview');
    await expect(page.locator('#evPendingBar')).toBeHidden();
    await page.locator('#companions button').filter({ hasText: a }).click();
    await expect(page.locator('#evPendingBar')).toContainText('有 2 則事件待確認');
    await page.click('#evPendingGo');
    await expect(cats.first()).toBeDisabled();
    await expect(cats.last()).toBeEnabled();
    expect(await page.evaluate(() => liveEvents().length)).toBe(0);
    expect(page.errors).toEqual([]);
    await context.close();
  });

  test('篇幅問題依伴侶分開，等改短時仍可追加新事件', async ({ browser }) => {
    const { context, page } = await openDevice(browser);
    const a = '測試伴侶A', b = '測試伴侶B';
    await page.evaluate(([a,b,long,short]) => {
      memoryShelf.addCompanion(a); memoryShelf.addCompanion(b);
      memoryShelf.importEvents([long], a, 'FIR');
      memoryShelf.importEvents([short], a);
    }, [a,b,EV('太長','2026-01-01',90),EV('追加','2026-01-02')]);
    await expect(page.locator('#confirmEventReview')).toBeDisabled();
    await page.click('#eventReviewSheet [data-close]');
    await expect(page.locator('#evReviewGo')).toBeVisible();
    await page.evaluate(([n,ev]) => memoryShelf.importEvents([ev], n), [b,EV('可以匯入','2026-01-02')]);
    await page.click('#confirmEventReview');
    await expect(page.locator('#evPendingBar')).toBeHidden();
    expect(await page.evaluate(n => memoryShelf.pendingEvent(n), a)).toMatchObject({companion:a, keywords:'太長'});
    await page.reload();
    await page.locator('#companions button').filter({ hasText: a }).click();
    await page.click('#tabEv');
    await page.click('#evReviewGo');
    await expect(page.locator('#eventReviewList pre')).toContainText('追加');
    await page.click('#eventReviewSheet [data-close]');
    await page.evaluate(n => memoryShelf.resolveEventOverflow('fit', '[FIR-01-01] 短版\n時間：2026/01/01\n地點：家裡\n細節：\n- 已改短', n), a);
    await page.click('#evPendingGo');
    await expect(page.locator('#eventReviewList pre')).toContainText('[FIR-01-02] 追加');
    await expect(page.locator('#confirmEventReview')).toBeEnabled();
    expect(page.errors).toEqual([]);
    await context.close();
  });

  test('預覽依日期接續既有篇號，跳過重複且不占用正式編號', async ({ browser }) => {
    const { context, page } = await openDevice(browser);
    const first = EV('早', '2026-01-02'), old = EV('舊', '2026-01-01');
    await page.evaluate(events => {
      const name = '測試伴侶A';
      memoryShelf.addCompanion(name);
      evRec(name, 'FIR').slots = [{ no: 3, baseIdx: 5, hw: 7, closed: false, base: '原文' }];
      memoryShelf.importEvents([events[1]], name, 'FIR');
      memoryShelf.importEvents(events, name);
    }, [EV('晚', '2026-01-03'), old, first, first]);
    const heads = async () => (await page.locator('#eventReviewList pre').allTextContents()).map(t => t.split('\n')[0]);
    expect(await heads()).toEqual(['[FIR-03-10] 晚', '【重複，將略過】 舊', '[FIR-03-09] 早', '【重複，將略過】 早']);
    await page.locator('#eventReviewList input').nth(2).uncheck();
    expect((await heads())[3]).toBe('[FIR-03-09] 早');
    expect(await page.evaluate(() => peekEv('測試伴侶A', 'FIR').slots[0].hw)).toBe(8);
    const texts = await page.locator('#eventReviewList pre').allTextContents();
    await page.click('#confirmEventReview');
    expect(await page.evaluate(() => liveEvents().map(eventText).slice(1))).toEqual([texts[3], texts[0]]);
    expect(page.errors).toEqual([]);
    await context.close();
  });

  test('等待篇幅決定時只暫停同類預覽，取消勾選後重算，空白篇號不落盤', async ({ browser }) => {
    const { context, page } = await openDevice(browser);
    const events = [EV('甲', '2026-01-01'), EV('乙', '2026-01-02'), EV('丙', '2026-01-03'), { ...EV('丁', '2026-01-04'), category: 'DIA' }];
    await page.evaluate(events => {
      const name = '測試伴侶A';
      memoryShelf.addCompanion(name);
      const size = charCount(eventText({ ...events[0], companion: name, cat: 'FIR', slot: 1, idx: 1 }));
      evSet().slotLimit = String(size * 2 + charCount(EVENT_SEPARATOR) - 1);
      memoryShelf.importEvents(events, name);
    }, events);
    const heads = async () => (await page.locator('#eventReviewList pre').allTextContents()).map(t => t.split('\n')[0]);
    expect(await heads()).toEqual(['[FIR-01-01] 甲', '【待確認篇幅】 乙', '【待編號】 丙', '[DIA-01-01] 丁']);
    await page.locator('#eventReviewList input').first().uncheck();
    expect(await heads()).toEqual(['甲', '[FIR-01-01] 乙', '【待確認篇幅】 丙', '[DIA-01-01] 丁']);
    expect(await page.evaluate(() => [peekEv('測試伴侶A', 'FIR').slots.length, liveEvents().length, getPending()])).toEqual([0, 0, null]);
    await page.click('#confirmEventReview');
    expect(await page.evaluate(() => getPending().queue[0].keywords)).toBe('丙');
    expect(await page.evaluate(() => liveEvents().map(evCode))).toEqual(['[FIR-01-01]']);
    expect(page.errors).toEqual([]);
    await context.close();
  });

  test('改編號碰到已用號碼、代號錯誤或篇幅不足時保留原卡與草稿，可直接修正再存', async ({ browser }) => {
    const { context, page } = await openDevice(browser);
    const saved = await page.evaluate(([daily, profile]) => {
      const name = '測試伴侶A';
      memoryShelf.addCompanion(name);
      memoryShelf.importEvents([daily], name, 'DIA');
      memoryShelf.importEvents([profile], name, 'CS');
      return JSON.stringify(state.events);
    }, [EV('日常', '2026-03-01'), EV('原始', '2026-03-02')]);
    await page.locator('.ev-item').filter({ hasText: '[CS-01-01]' }).getByText('編輯').click();
    const editor = page.locator('.ev-item textarea');
    const draft = (await editor.inputValue()).replace('原始', '新的關鍵字').replace('家裡', '咖啡廳');
    const store = async code => {
      const text = draft.replace('CS-01-01', code);
      await editor.fill(text);
      await page.locator('.ev-item').getByText('儲存', { exact: true }).click();
      return text;
    };
    const warning = page.locator('.ev-item [role="alert"]');
    for (const [code, hint] of [['DIA-01-01', '已被使用'], ['XYZ-01-07', '找不到'], ['DIA-01-00', '篇號和則號'], ['DIA-01', '篇號和則號']]) {
      const text = await store(code);
      await expect(warning).toContainText(hint);
      await expect(editor).toHaveValue(text);
    }
    await page.evaluate(() => { evRec(state.current, 'DIA').slots[0].baseIdx = 4; });
    await store('DIA-01-04');
    await expect(warning).toContainText('已被使用');
    await page.evaluate(() => { evRec(state.current, 'DIA').slots[0].baseIdx = 0; });
    await page.evaluate(() => { evSet().slotLimit = '65'; });
    const text = await store('DIA-01-02');
    await expect(warning).toContainText('上限');
    await expect(editor).toHaveValue(text);
    expect(await page.evaluate(() => JSON.stringify(state.events))).toBe(saved);
    await page.evaluate(() => { evSet().slotLimit = ''; });
    await store('DIA-01-02');
    await expect(page.locator('.ev-item').filter({ hasText: '[DIA-01-02]' })).toContainText('咖啡廳');
    await expect(page.locator('.ev-item').filter({ hasText: '[DIA-01-01]' })).toContainText('日常');
    expect(page.errors).toEqual([]);
    await context.close();
  });

  test('已轉移事件可移到新類別、調整則號，移動失敗不改寫資料，其他伴侶可用相同號碼', async ({ browser }) => {
    const { context, page } = await openDevice(browser);
    await page.evaluate(e => {
      memoryShelf.addCompanion('測試伴侶B');
      memoryShelf.importEvents([e], '測試伴侶B', 'DIA');
      memoryShelf.addCompanion('測試伴侶A');
      memoryShelf.importEvents([{ ...e, transferred: true }], '測試伴侶A', 'CS');
    }, EV('已轉移測試', '2026-02-03'));
    await page.click('#showDone');
    const edit = async code => {
      await page.locator('.ev-item').getByText('編輯').click();
      const ta = page.locator('.ev-item textarea');
      await ta.fill((await ta.inputValue()).replace(/^\[.*?\]/, '[' + code + ']'));
    };
    const save = () => page.locator('.ev-item').getByText('儲存', { exact: true }).click();
    await edit('DIA-01-01');
    await page.evaluate(() => { window.oldSet = Storage.prototype.setItem; Storage.prototype.setItem = () => { throw Error('full'); }; });
    await save();
    await expect(page.locator('.ev-item [role="alert"]')).toContainText('無法儲存');
    expect(await page.evaluate(() => memoryShelf.events('測試伴侶A', 'DIA'))).toEqual([]);
    await page.evaluate(() => { Storage.prototype.setItem = window.oldSet; });
    await save();
    await expect(page.locator('.ev-item.done .ev-code')).toHaveText('[DIA-01-01]');
    await edit('DIA-01-07');
    await save();
    await expect(page.locator('.ev-item.done .ev-code')).toHaveText('[DIA-01-07]');
    expect(await page.evaluate(() => memoryShelf.events('測試伴侶B', 'DIA')[0].items[0].code)).toBe('DIA-01-01');
    expect(page.errors).toEqual([]);
    await context.close();
  });

  test('不使用代號時仍可編輯事件關鍵字與內文', async ({ browser }) => {
    const { context, page } = await openDevice(browser);
    await page.evaluate(e => {
      memoryShelf.addCompanion('測試伴侶A');
      Object.assign(evSet(), { cats: '', format: PLAIN_FORMAT, title: PLAIN_TITLE });
      memoryShelf.importEvents([e], state.current, 'EVENT');
    }, EV('日常', '2026-03-01'));
    await page.locator('.ev-item').getByText('編輯').click();
    const editor = page.locator('.ev-item textarea');
    await editor.fill((await editor.inputValue()).replace('日常', '散步').replace('家裡', '公園'));
    await page.locator('.ev-item').getByText('儲存', { exact: true }).click();
    await expect(page.locator('.ev-kw')).toHaveText('散步');
    await expect(page.locator('.ev-meta')).toContainText('公園');
    expect(page.errors).toEqual([]);
    await context.close();
  });

  test('自動編號、日期進度、新增一篇事件與改短', async ({ browser }) => {
    const { context, page } = await openDevice(browser);
    await page.evaluate(() => {
      memoryShelf.addCompanion('測試伴侶A', '測試使用者A');
      Object.assign(evSet(), { itemLimit: '500', slotLimit: '2000' });
    });
    const codes = () => page.evaluate(() => memoryShelf.events('測試伴侶A', 'FIR').flatMap(s => s.items.map(i => i.code)));

    let r = await page.evaluate(evs => memoryShelf.importEvents(JSON.stringify(evs), '測試伴侶A', 'FIR'), [EV('一', '2026-02-01'), EV('二', '2026-02-02'), EV('三', '2026-02-03')]);
    expect(r.ok).toBe(true);
    expect(await codes()).toEqual(['FIR-01-01', 'FIR-01-02', 'FIR-01-03']);
    expect(await page.evaluate(() => evRec('測試伴侶A', 'FIR').from)).toBe('2026-02-04');

    // 這篇事件的內文放不下：先停下來問，選「新增一篇事件」後接到 [FIR-02]
    r = await page.evaluate(evs => memoryShelf.importEvents(JSON.stringify(evs), '測試伴侶A', 'FIR'),
      ['長一', '長二', '長三', '長四', '長五'].map((kw, i) => EV(kw, `2026-02-0${5 + i}`, 80)));
    expect(r.pending).toBeTruthy();
    expect((await codes()).some(c => c === 'FIR-01-04')).toBe(true);
    expect(r.pending.canOpenNew).toBe(true);
    await expect(page.locator('#evPendingBar')).toBeVisible();
    await expect(page.locator('#evPendingBar')).toContainText('在等妳決定');
    await page.click('#tabMem');
    await expect(page.locator('#evPendingBar')).toBeHidden();
    await page.click('#tabEv');
    await expect(page.locator('.card.panel.overflow')).toBeVisible();
    await page.waitForTimeout(2200); // 短暫提示消失後，處理提醒仍必須留著
    await expect(page.locator('#evPendingBar')).toBeVisible();
    r = await page.evaluate(() => memoryShelf.resolveEventOverflow('new'));
    expect(r.ok).toBe(true);
    await expect(page.locator('#evPendingBar')).toBeHidden();
    expect((await codes()).some(c => c.startsWith('FIR-02-01'))).toBe(true);

    // 單則超過上限，仍可選擇改短
    r = await page.evaluate(ev => memoryShelf.importEvents(JSON.stringify([ev]), '測試伴侶A', 'FIR'), EV('超長', '2026-02-20', 120));
    expect(r.pending.canOpenNew).toBe(false);
    r = await page.evaluate(() => memoryShelf.resolveEventOverflow('fit', '[FIR-02-99] 超長\n時間：2026/02/20 晚上\n地點：家裡\n細節：\n- 改短後的內容'));
    expect(r.ok).toBe(true);
    expect(r.pending).toBeFalsy();
    const last = await page.evaluate(() => { const s = memoryShelf.events('測試伴侶A', 'FIR'); const it = s[s.length - 1].items; return it[it.length - 1]; });
    expect(last.text).toContain('改短後的內容');
    expect(page.errors).toEqual([]);
    await context.close();
  });

  test('保留原文匯入只放行一段，含分隔線剛好 2000 字，後一段仍須選擇', async ({ browser }) => {
    const { context, page } = await openDevice(browser, { viewport: { width: 390, height: 844 }, mobile: true });
    const name = '測試伴侶A';
    const expected = await page.evaluate(({ name, events }) => {
      memoryShelf.addCompanion(name);
      evSet().slotLimit = '2000';
      evRec(name, 'FIR').slots = [{ no: 1, base: '字'.repeat(1638), hw: 6, closed: false }];
      const format = e => eventText({ ...e, companion: name, cat: 'FIR', slot: 1, idx: 7 });
      for (const e of events) e.fields.細節[0] += '字'.repeat(355 - charCount(format(e)));
      memoryShelf.importEvents(events, name);
      return format(events[0]);
    }, { name, events: [EV('第一段', '2026-03-01'), EV('第二段', '2026-03-02')] });
    await page.click('#confirmEventReview');
    await page.reload();
    await page.click('#tabEv');
    const card = page.locator('#evOverflowCard');
    const keep = card.getByRole('button', { name: '保留原文匯入' });
    await expect(keep).toBeVisible();
    expect(await page.evaluate(() => memoryShelf.pendingEvent())).toMatchObject({ need: 355, canKeep: true, canOpenNew: false });
    await card.getByRole('button', { name: '改短', exact: true }).click();
    await expect(card.locator('textarea')).toHaveValue(expected);
    await expect(card.getByText('使用改短版本')).toBeDisabled();
    await card.locator('textarea').fill(expected + '改');
    await expect(keep).toBeHidden();
    await card.locator('textarea').fill(expected);
    expect(await card.evaluate(c => c.scrollWidth <= c.clientWidth)).toBe(true);
    await keep.click();
    const slots = () => page.evaluate(n => memoryShelf.events(n, 'FIR'), name);
    expect(await slots()).toMatchObject([{ used: 2000, closed: false, items: [{ code: 'FIR-01-07', text: expected }] }]);
    expect(await page.evaluate(() => memoryShelf.pendingEvent())).toMatchObject({ keywords: '第二段', canKeep: false, canOpenNew: true });
    await expect(keep).toHaveCount(0);
    await card.getByText('新增一篇事件').click();
    expect(await slots()).toMatchObject([{ used: 2000, closed: true }, { used: 355, items: [{ code: 'FIR-02-01' }] }]);
    expect(await page.evaluate(() => memoryShelf.pendingEvent())).toBeNull();
    expect(await page.evaluate(() => memoryShelf.eventPrompt())).toContain('每段內文控制在 350 字以內');
    expect(page.errors).toEqual([]);
    await context.close();
  });

  test('保留原文不改自訂上限，總字數不限時逐段確認，不能把精簡稿當作原文', async ({ browser }) => {
    const { context, page } = await openDevice(browser);
    const result = await page.evaluate(events => {
      const name = '測試伴侶A';
      memoryShelf.addCompanion(name);
      Object.assign(evSet(), { itemLimit: '80', slotLimit: '' });
      memoryShelf.importEvents(events, name, 'FIR');
      const first = memoryShelf.resolveEventOverflow('keep', '不應寫入');
      const before = memoryShelf.events(name, 'FIR');
      const second = memoryShelf.resolveEventOverflow('keep');
      return { first, before, second, limit: itemLimit(), from: evRec(name, 'FIR').from };
    }, [EV('甲', '2026-03-01', 20), EV('乙', '2026-03-02', 20)]);
    expect(result.first).toMatchObject({ added: 1, pending: { keywords: '乙', canKeep: true, room: 80 } });
    expect(result.before[0].items[0].text).toContain('細節句子。'.repeat(20));
    expect(result.second).toMatchObject({ added: 1, pending: null });
    expect(result.limit).toBe(80);
    expect(result.from).toBe('2026-03-03');
    expect(page.errors).toEqual([]);
    await context.close();
  });

  test('保留原文重新核對容量，多一字拒絕，連新篇也放不下時不關篇、不占號', async ({ browser }) => {
    const { context, page } = await openDevice(browser);
    const result = await page.evaluate(ev => {
      const name = '測試伴侶A';
      memoryShelf.addCompanion(name);
      const size = charCount(eventText({ ...ev, companion: name, cat: 'FIR', slot: 1, idx: 1 }));
      evRec(name, 'FIR').slots = [{ no: 1, base: '字'.repeat(2000 - size - 7), closed: false }];
      evSet().slotLimit = '2000';
      const first = memoryShelf.importEvents([ev], name, 'FIR').pending;
      evSet().slotLimit = '1999';
      const overflow = memoryShelf.pendingEvent();
      const reject = memoryShelf.resolveEventOverflow('keep');
      evSet().slotLimit = String(size - 1);
      const blocked = memoryShelf.pendingEvent();
      const noNew = memoryShelf.resolveEventOverflow('new');
      render();
      return { first, overflow, reject, blocked, noNew, slots: memoryShelf.events(name, 'FIR') };
    }, EV('太長', '2026-03-01', 90));
    expect(result.first.canKeep).toBe(true);
    expect(result.overflow).toMatchObject({ canKeep: false, canOpenNew: true });
    expect(result.reject.ok).toBe(false);
    expect(result.blocked).toMatchObject({ canKeep: false, canOpenNew: false });
    expect(result.noNew.ok).toBe(false);
    expect(result.slots).toMatchObject([{ closed: false, items: [] }]);
    const card = page.locator('#evOverflowCard');
    await expect(card.getByRole('button')).toHaveCount(1);
    await expect(card.getByText('改短', { exact: true })).toBeVisible();
    expect(page.errors).toEqual([]);
    await context.close();
  });

  test('每段事件預設上限 350 字，保留已儲存的自訂值與留空設定', async ({ browser }) => {
    const { context, page } = await openDevice(browser);
    await page.evaluate(() => memoryShelf.addCompanion('測試伴侶A', '測試使用者A'));
    const result = await page.evaluate(ev => memoryShelf.importEvents(JSON.stringify([ev]), '測試伴侶A', 'FIR'), EV('超過預設上限', '2026-03-01', 71));
    expect(result.pending).toMatchObject({ room: 350, canOpenNew: false });
    for (const limit of ['500', '']) {
      await page.evaluate(value => {
        Object.assign(evSet(), { itemLimit: value, slotLimit: '2000' });
        save();
      }, limit);
      await page.reload();
      await page.click('#openFormat');
      await page.click('#formatTabEv');
      await expect(page.locator('#evItemLimit')).toHaveValue(limit);
      await expect(page.locator('#evSlotLimit')).toHaveValue('2000');
      const prompt = await page.evaluate(() => memoryShelf.eventPrompt('測試伴侶A'));
      if (limit) expect(prompt).toContain('每段內文控制在 500 字以內');
      else expect(prompt).not.toContain('每段內文控制在');
    }
    expect(page.errors).toEqual([]);
    await context.close();
  });

  test('事件格式直接編輯、限制可留空、代號可留空', async ({ browser }) => {
    const { context, page } = await openDevice(browser);
    await page.evaluate(() => memoryShelf.addCompanion('測試伴侶A', '測試使用者A'));
    await page.click('#tabEv');
    await expect(page.locator('#evCatRow')).toHaveCount(0);
    await expect(page.locator('#progressText')).toContainText('事件還沒整理過');
    await page.evaluate(() => openSheet('formatSheet'));
    await expect(page.locator('#formatTabMem')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#formatMemoryPanel')).toBeVisible();
    await expect(page.locator('#formatEventPanel')).toBeHidden();
    expect(await page.locator('#formatText').inputValue()).not.toContain('{伴侶}覺得重要的事');
    await page.click('#formatTabEv');
    await expect(page.locator('#formatTabEv')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#formatMemoryPanel')).toBeHidden();
    await expect(page.locator('#formatEventPanel')).toBeVisible();

    await expect(page.locator('#evFormatDefault')).toHaveCount(0);
    await expect(page.locator('#evFormatCustom')).toHaveCount(0);
    await expect(page.locator('#evFormatPlain')).toHaveCount(0);
    await expect(page.locator('label[for="evTitleFormat"]')).toContainText('大標');
    await expect(page.locator('label[for="evSubtitleFormat"]')).toContainText('小標');
    await expect(page.locator('label[for="evBodyFormat"]')).toHaveText('內文');
    await expect(page.locator('label[for="evItemLimit"]')).toContainText('每段內文的字數上限（含標點）');
    await expect(page.locator('label[for="evSlotLimit"]')).toContainText('每篇事件的總字數上限（含標點）');
    await expect(page.locator('#evTitleFormat')).toBeEditable();
    await expect(page.locator('#evSubtitleFormat')).toBeEditable();
    await expect(page.locator('#evBodyFormat')).toBeEditable();
    await expect(page.locator('#evTitleFormat')).toHaveValue('[代號-第幾篇] 類別名稱');
    await expect(page.locator('#evSubtitleFormat')).toHaveValue('YYYY/MM/DD-現在｜依事件地點進行已發生事件紀錄更新');
    await expect(page.locator('#evBodyFormat')).toHaveValue([
      '[代號-第幾篇-之幾] 關鍵字',
      '時間：YYYY/MM/DD',
      '地點：……',
      '細節：',
      '- ……',
      '- ……'
    ].join('\n'));
    await expect(page.locator('#evCatsText')).toHaveValue(/EST｜資產｜紀錄角色已公開資產/);
    await expect(page.locator('#evCatsText')).toBeEditable();
    await expect(page.locator('#evItemLimit')).toHaveValue('350');
    await expect(page.locator('#evSlotLimit')).toHaveValue('');
    await page.fill('#evItemLimit', '');
    const unlimited = await page.evaluate(ev => memoryShelf.importEvents(JSON.stringify([ev]), '測試伴侶A', 'FIR'), EV('不限制長度', '2026-03-01', 520));
    expect(unlimited.pending).toBeNull();
    await expect(page.locator('#evTitleTpl')).toHaveCount(0);
    await expect(page.locator('#evSubtitleTpl')).toHaveCount(0);
    await expect(page.locator('#evPreview')).toHaveCount(0);

    await page.fill('#evCatsText', '');
    await page.fill('#evTitleFormat', '[第幾篇]');
    await page.fill('#evBodyFormat', '[第幾篇-之幾] 關鍵字\n內容：');
    await page.waitForTimeout(450);
    const plainPrompt = await page.evaluate(() => memoryShelf.eventPrompt('測試伴侶A'));
    expect(plainPrompt).toContain(EVENT_GOAL);
    expect(plainPrompt).not.toContain('只保留和這件事直接相關');
    expect(plainPrompt).toContain('內容（分成幾行，用陣列）：分行寫事情經過和重要對話');
    expect(plainPrompt).toContain('【規則】\n1. 一件事寫成一則');
    expect(plainPrompt).not.toContain('依事件的性質選擇適合的類別');
    expect(plainPrompt).not.toContain('category 固定寫');
    expect(plainPrompt).not.toContain('這次只整理「事件」這一類');
    expect(plainPrompt).not.toContain('使用對話的現實時間');
    const [body, output] = plainPrompt.split('【輸出格式】');
    expect(body).not.toMatch(/^- (companion|category|date)：/m);
    expect(output).toContain('- companion：固定填「測試伴侶A」\n' + REAL_DATE_FIELD);
    expect(plainPrompt).not.toMatch(/- category：|"category"/);
    expect(plainPrompt).not.toContain('每段內文控制在');

    await page.fill('#evItemLimit', '650');
    await page.check('#evPreviewFirst');
    await page.waitForTimeout(450);
    const previewPrompt = await page.evaluate(() => memoryShelf.eventPrompt('測試伴侶A'));
    expect(previewPrompt).toContain('每段內文控制在 650 字以內');
    expect(previewPrompt).toContain('先只整理第一段內文作為預覽');

    await page.fill('#evTitleFormat', '[代號-第幾篇]');
    await page.fill('#evBodyFormat', '[代號-第幾篇-之幾] 關鍵字\n內容：');
    await page.fill('#evCatsText', 'MY｜我的類別｜照我的方式整理');
    await page.waitForTimeout(450);
    expect(await page.evaluate(() => memoryShelf.eventPrompt('測試伴侶A'))).toContain('MY｜我的類別');
    await page.click('#resetEventFormat');
    await expect(page.locator('#evTitleFormat')).toHaveValue('[代號-第幾篇] 類別名稱');
    await expect(page.locator('#evCatsText')).toHaveValue(/EST｜資產｜紀錄角色已公開資產/);
    await expect(page.locator('#evItemLimit')).toHaveValue('350');
    expect(await page.evaluate(() => memoryShelf.eventPrompt('測試伴侶A'))).toContain('每段內文控制在 350 字以內');
    await expect(page.locator('#evSlotLimit')).toHaveValue('');
    await page.setViewportSize({ width: 375, height: 812 });
    expect(await page.evaluate(() => document.scrollingElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    expect(page.errors).toEqual([]);
    await context.close();
  });

  test('匯入前可改分類並預覽編號，確認後才寫入，內文用分隔線', async ({ browser }) => {
    const { context, page } = await openDevice(browser);
    await page.evaluate(() => memoryShelf.addCompanion('測試伴侶A', '測試使用者A'));
    const prompt = await page.evaluate(() => memoryShelf.eventPrompt('測試伴侶A'));
    expect(prompt).toContain(EVENT_GOAL + '\n\n【這次整理】');
    expect(prompt).toContain('【規則】\n1. 一件事寫成一則');
    expect(prompt).not.toContain('依事件的性質選擇適合的類別');
    expect(prompt).toContain('- category：從上方類別選最合適的一個，填代號');
    expect(prompt).toContain('沒有符合的事件時輸出 []');
    const single = await page.evaluate(() => memoryShelf.eventPrompt('測試伴侶A', 'DIA'));
    for (const eventPrompt of [prompt, single]) {
      expect(eventPrompt).toContain('每段內文控制在 350 字以內，標題行、欄位名稱和標點都算在內。');
      const [body, output] = eventPrompt.split('【輸出格式】');
      expect(body).toContain('【每段內文的欄位】\n- 關鍵字');
      expect(body).toContain([
        '- 時間：使用對話的現實時間',
        '- 地點',
        '- 細節（分成幾行，用陣列）：分行寫事情經過和重要對話；對話保留說話者姓名，格式是「名字：「……」」'
      ].join('\n'));
      expect(body).not.toMatch(/^- (companion|category|date)：/m);
      expect(output).toContain([
        '以下欄位供記憶盒辨識與整理資料使用：',
        '- companion：固定填「測試伴侶A」',
        eventPrompt === single ? '- category：固定填「DIA」' : '- category：從上方類別選最合適的一個，填代號',
        REAL_DATE_FIELD,
        '',
        '請只輸出一個 JSON 陣列'
      ].join('\n'));
      expect(eventPrompt.match(/接得上話/g)).toHaveLength(1);
    }
    expect(single).toContain(EVENT_GOAL);
    expect(single).toContain('【規則】\n1. 一件事寫成一則');
    expect(single).not.toContain('依事件的性質選擇適合的類別');
    expect(single).toContain('category：固定填「DIA」');
    expect(prompt).toContain('【這次整理】');
    expect(prompt).toContain('對話裡真的出現、之後能觸發這段內文的字詞');
    expect(prompt).toContain('時間：使用對話的現實時間');
    expect(prompt).not.toContain('親密的內容');
    expect(prompt).not.toContain('不要自己補充或編造');
    expect(prompt.split('\n').filter(line => /^\d+\./.test(line))).toHaveLength(3);
    const review = await page.evaluate(evs => memoryShelf.importEvents(JSON.stringify(evs), '測試伴侶A'), [
      EV('個體、附屬品', '2026-02-13'),
      { ...EV('送照片', '2026-02-14'), category: 'DIA' }
    ]);
    expect(review.needsReview).toBe(true);
    await expect(page.locator('#eventReviewSheet')).toBeVisible();
    await expect(page.locator('#eventReviewList .ev-review-item')).toHaveCount(2);
    await expect(page.locator('#eventReviewList pre').first()).toContainText('[FIR-01-01] 個體、附屬品');
    await page.locator('#eventReviewList select').first().selectOption('DIA');
    await expect(page.locator('#eventReviewList pre').last()).toContainText('[DIA-01-02] 送照片');
    await page.click('#confirmEventReview');
    expect(await page.evaluate(() => liveEvents().map(e => e.cat))).toEqual(['DIA', 'DIA']);
    const slot = await page.evaluate(() => memoryShelf.events('測試伴侶A', 'DIA')[0]);
    expect(slot.title).toBe('[DIA-01] 日常紀錄');
    expect(await page.evaluate(() => slotBody('測試伴侶A', 'DIA', peekEv('測試伴侶A', 'DIA').slots[0]))).toContain('\n\n---\n\n');

    const beyondTwenty = await page.evaluate(ev => {
      state.events = []; const rec = companionRecord('測試伴侶A'); rec.ev = {};
      const r = evRec('測試伴侶A', 'FIR');
      r.slots = Array.from({ length: 20 }, (_, i) => ({ no: i + 1, start: '2026-01-01', end: '2026-01-02', closed: true, base: '已有內容', baseIdx: 1, hw: 1, updatedAt: 1 }));
      save(); return memoryShelf.importEvents(JSON.stringify([ev]), '測試伴侶A', 'FIR');
    }, EV('第21欄', '2026-03-01'));
    expect(beyondTwenty.pending).toBeNull();
    expect(await page.evaluate(() => peekEv('測試伴侶A', 'FIR').slots.some(slot => slot.no === 21))).toBe(true);
    expect(page.errors).toEqual([]);
    await context.close();
  });

  test('事件時間依設定使用現實或狀態欄時間', async ({ browser }) => {
    const { context, page } = await openDevice(browser);
    await page.evaluate(() => memoryShelf.addCompanion('測試伴侶A', '測試使用者A'));
    const realPrompt = await page.evaluate(() => memoryShelf.eventPrompt('測試伴侶A'));
    expect(realPrompt).toContain('時間：使用對話的現實時間');
    expect(realPrompt).toContain(REAL_DATE_FIELD);
    const statusPrompt = await page.evaluate(() => {
      evSet().timeSource = 'status'; save();
      return memoryShelf.eventPrompt('測試伴侶A');
    });
    expect(statusPrompt).toContain('時間：使用對話狀態欄的時間；沒有狀態欄時間時，使用對話的現實時間');
    const [body, output] = statusPrompt.split('【輸出格式】');
    expect(body).not.toMatch(/^- (companion|category|date)：/m);
    expect(output).toContain('- date：填入這段對話的狀態欄日期（YYYY-MM-DD），若無則使用現實日期，用來判斷整理進度，讓下次能接著整理。');
    expect(statusPrompt).not.toContain('聊到往事');
    expect(statusPrompt).not.toContain('18 歲時');
    expect(page.errors).toEqual([]);
    await context.close();
  });

  test('舊版不用代號設定會保留', async ({ browser }) => {
    const legacyPlain = () => localStorage.setItem('companion-memory-shelf.v1', JSON.stringify({
      memories: [], events: [], companions: [], meta: {}, settings: { events: {
        useCodes: false,
        format: ['【{關鍵字}】', '時間：', '地點：', '細節：'].join('\n'),
        title: '{名稱}｜{欄號}',
        subtitle: '{開始}-{結束}｜依事件地點進行已發生事件紀錄更新',
        cats: 'FIR｜關係重大進展｜關係的轉折'
      } }
    }));
    const { context, page } = await openDevice(browser, { init: legacyPlain });
    await page.evaluate(() => openSheet('formatSheet'));
    await page.click('#formatTabEv');
    await expect(page.locator('#evTitleFormat')).toHaveValue('類別名稱｜第幾篇');
    await expect(page.locator('#evSubtitleFormat')).toHaveValue('YYYY/MM/DD-現在｜依事件地點進行已發生事件紀錄更新');
    await expect(page.locator('#evBodyFormat')).toHaveValue('【關鍵字】\n時間：\n地點：\n細節：');
    await expect(page.locator('#evCatsConfig')).toBeVisible();
    await expect(page.locator('#evCatsText')).toHaveValue('');
    await page.fill('#evTitleFormat', '[代號-第幾篇]');
    await page.fill('#evBodyFormat', '[代號-第幾篇-之幾] 關鍵字\n內容：');
    await page.fill('#evCatsText', 'FIR｜關係重大進展｜關係的轉折');
    await expect(page.locator('#evCatsText')).toHaveValue('FIR｜關係重大進展｜關係的轉折');
    expect(await page.locator('#evCatsText').inputValue()).not.toContain('EST｜資產');
    expect(page.errors).toEqual([]);
    await context.close();
  });

  test('舊自訂格式與首版空白代號都會找回原有代號', async ({ browser }) => {
    const legacyCoded = () => localStorage.setItem('companion-memory-shelf.v1', JSON.stringify({
      memories: [],
      events: [{ id: 'old-fir', companion: '測試伴侶A', cat: 'FIR', slot: 1, idx: 1, keywords: '舊事件', date: '2026-02-13', fields: { '細節': '內容還在' } }],
      companions: [{ name: '測試伴侶A', userName: '測試使用者A', ev: { FIR: { from: '', slots: [{ no: 1, start: '2026-02-13', end: '', closed: false }] } } }],
      meta: {}, settings: { events: {
        formatMode: 'custom', unifiedFormat: true,
        title: '[{代號}-{欄號}] {名稱}', format: '[{代號}-{欄號}-{則號}] {關鍵字}\n細節：', subtitle: '{開始}-{結束}',
        cats: '', customCats: ''
      } }
    }));
    const { context, page } = await openDevice(browser, { init: legacyCoded });
    await page.click('#tabEv');
    await page.evaluate(() => openSheet('formatSheet'));
    await page.click('#formatTabEv');
    await expect(page.locator('#evCatsText')).toHaveValue(/FIR｜重大事件紀錄/);
    expect(await page.evaluate(() => visibleCats('測試伴侶A').map(c => c.code))).toContain('FIR');
    expect(await page.evaluate(() => memoryShelf.events('測試伴侶A', 'FIR')[0].items[0].text)).toContain('內容還在');
    expect(page.errors).toEqual([]);
    await context.close();
  });

  test('STY 會接回 STORY 並保留使用者改過的分類說明與內容', async ({ browser }) => {
    const shortLivedSty = () => localStorage.setItem('companion-memory-shelf.v1', JSON.stringify({
      memories: [],
      events: [{ id: 'short-sty', companion: '測試伴侶A', cat: 'STY', slot: 1, idx: 1, keywords: '中山區的大小姐', date: '2026-02-13', fields: { '細節': '這是原本的故事內容' } }],
      companions: [{ name: '測試伴侶A', userName: '測試使用者A', evCat: 'STY', ev: {
        STY: { from: '', slots: [{ no: 1, start: '2026-02-13', end: '', closed: false, base: '[STY-01-01] 舊內文' }] }
      } }],
      meta: {}, settings: { events: {
        unifiedFormat: true, formatVersion: 3,
        title: '[{代號}-{欄號}] {名稱}', format: '[{代號}-{欄號}-{則號}] {關鍵字}\n細節：', subtitle: '{開始}-{結束}',
        cats: 'STY｜人物故事｜測試使用者A剛剛改過的要記什麼'
      } }
    }));
    const { context, page } = await openDevice(browser, { init: shortLivedSty });
    await page.evaluate(() => openSheet('formatSheet'));
    await page.click('#formatTabEv');
    await expect(page.locator('#evCatsText')).toHaveValue('STORY｜人物故事｜測試使用者A剛剛改過的要記什麼');
    expect(await page.evaluate(() => Object.keys(state.companions[0].ev))).toEqual(['STORY']);
    expect(await page.evaluate(() => state.companions[0].evCat)).toBe('STORY');
    expect(await page.evaluate(() => state.companions[0].ev.STORY.slots[0].base)).toContain('[STORY-01-01]');
    const story = await page.evaluate(() => memoryShelf.events('測試伴侶A', 'STORY'));
    expect(story[0].title).toBe('[STORY-01] 人物故事');
    expect(story[0].items[0].text).toContain('這是原本的故事內容');
    expect(await page.evaluate(() => memoryShelf.events('測試伴侶A', 'STY')[0].items[0].code)).toBe('STORY-01-01');
    expect(await page.evaluate(() => memoryShelf.eventPrompt('測試伴侶A'))).toContain('測試使用者A剛剛改過的要記什麼');
    expect(page.errors).toEqual([]);
    await context.close();
  });

  test('沒有代號欄位的空白類別仍維持不用代號', async ({ browser }) => {
    const intentionalPlain = () => localStorage.setItem('companion-memory-shelf.v1', JSON.stringify({
      memories: [], events: [], companions: [], meta: {}, settings: { events: {
        unifiedFormat: true, title: '事件第 {欄號} 篇', format: '【{關鍵字}】\n內容：', subtitle: '{開始}-{結束}', cats: ''
      } }
    }));
    const { context, page } = await openDevice(browser, { init: intentionalPlain });
    await page.evaluate(() => openSheet('formatSheet'));
    await page.click('#formatTabEv');
    await expect(page.locator('#evCatsText')).toHaveValue('');
    expect(await page.evaluate(() => useCodes())).toBe(false);
    await page.evaluate(() => {
      closeSheets();
      memoryShelf.addCompanion('測試伴侶A');
      state.current = '測試伴侶A'; state.tab = 'event'; render();
    });
    await page.click('#importHere');
    await page.fill('#importText', JSON.stringify([EV('無代號', '2026-01-01')]));
    await page.click('#doImport');
    await expect(page.locator('#eventReviewList input')).toBeChecked();
    await expect(page.locator('#eventReviewList select')).toHaveCount(0);
    await expect(page.locator('#eventReviewList pre')).toContainText('【無代號】');
    await page.click('#cancelEventReview');
    await expect(page.locator('#eventReviewSheet')).toBeVisible();
    await page.click('#cancelEventReview');
    await expect(page.locator('#evPendingBar')).toBeHidden();
    expect(await page.evaluate(() => liveEvents().length)).toBe(0);
    expect(page.errors).toEqual([]);
    await context.close();
  });
});

test.describe('備份', () => {
  test('下載時使用低調檔名', async ({ browser }) => {
    const { context, page } = await openDevice(browser);
    await page.evaluate(() => {
      window.__savedBackup = null;
      saveFile = (name, text, type) => { window.__savedBackup = { name, text, type }; };
      openSheet('backupSheet');
    });
    await page.fill('#backupPassword', BACKUP_PASSWORD);
    await page.fill('#backupPasswordAgain', BACKUP_PASSWORD);
    await page.click('#downloadBackup');
    await expect(page.locator('#backupResult')).toContainText('已下載加密備份');
    const saved = await page.evaluate(() => window.__savedBackup);
    expect(saved.name).toMatch(/^memory_box-backup-\d{4}-\d{2}-\d{2}\.memorybox$/);
    expect(saved.type).toBe('application/json');
    expect(page.errors).toEqual([]);
    await context.close();
  });

  test('清除、復原，重新整理後資料還在', async ({ browser }) => {
    const { context, page } = await openDevice(browser);
    await page.evaluate(([mems, evs, otherMems, otherEvs]) => {
      memoryShelf.addCompanion('測試伴侶A', '測試使用者A');
      memoryShelf.importMemories(JSON.stringify(mems), '測試伴侶A');
      memoryShelf.importEvents(JSON.stringify(evs), '測試伴侶A', 'FIR');
      memoryShelf.addCompanion('測試伴侶B', '測試使用者A');
      memoryShelf.importMemories(JSON.stringify(otherMems.map(m => ({ ...m, companion: '測試伴侶B' }))), '測試伴侶B');
      memoryShelf.importEvents(JSON.stringify(otherEvs), '測試伴侶B', 'FIR');
    }, [
      [MEM(1, '雨夜'), MEM(11, '晴天')],
      [EV('一', '2026-02-01'), EV('二', '2026-02-02')],
      [MEM(1, '晨光')],
      [EV('三', '2026-02-03')],
    ]);
    const backup = await page.evaluate(password => encryptBackup(password), BACKUP_PASSWORD);
    const count = () => page.evaluate(() => ({ m: state.memories.filter(m => !m.example).length, e: liveEvents().length }));
    const before = await count();
    expect(before).toEqual({ m: 3, e: 3 });

    await page.evaluate(() => openSheet('backupSheet'));
    await page.click('#clearAll');
    await expect(page.locator('#clearConfirm')).toBeVisible();
    await expect(page.locator('#clearConfirm [role="alertdialog"]')).toBeVisible();
    await expect(page.locator('#clearConfirmText')).toContainText('所有伴侶的全部記憶體、事件與整理進度');
    await expect(page.locator('#clearConfirmText')).toContainText('無法復原');
    await expect(page.locator('#cancelClear')).toBeFocused();
    expect(await count()).toEqual(before);

    await page.click('#cancelClear');
    await expect(page.locator('#clearConfirm')).toBeHidden();
    expect(await count()).toEqual(before);

    await page.click('#clearAll');
    await page.click('#confirmClear');
    await expect(page.locator('#backupResult')).toContainText('已清除');
    expect(await count()).toEqual({ m: 0, e: 0 });

    const result = await page.evaluate(async ([text, password]) => restoreBackup(await decryptBackup(text, password)), [backup, BACKUP_PASSWORD]);
    expect(result).toContain('已復原');
    expect(await count()).toEqual(before);

    await page.reload(); await page.waitForTimeout(300);
    expect(await count()).toEqual(before);
    expect(page.errors).toEqual([]);
    await context.close();
  });
});

test.describe('加密備份與搬移', () => {
  test('電腦加密、錯誤密碼擋下、手機復原與操作', async ({ browser }) => {
    const pc = await openDevice(browser);
    const A = pc.page;
    await A.evaluate(([mems, evs]) => {
      memoryShelf.addCompanion('測試伴侶A', '測試使用者A');
      memoryShelf.importMemories(JSON.stringify(mems), '測試伴侶A');
      memoryShelf.importEvents(JSON.stringify(evs), '測試伴侶A', 'FIR');
      companionRecord('測試伴侶A').files.push({ id: 'f-local-only', name: '原始對話.txt', size: 123, uploadedAt: new Date().toISOString() });
      save();
    }, [[MEM(1, '雨夜'), MEM(11, '晴天')], [EV('一', '2026-02-01')]]);

    await A.evaluate(() => openSheet('backupSheet'));
    await A.fill('#backupPassword', '太短');
    await A.fill('#backupPasswordAgain', '太短');
    await A.click('#downloadBackup');
    await expect(A.locator('#backupResult')).toContainText('至少要有 4 個字元');
    await A.fill('#backupPassword', BACKUP_PASSWORD);
    await A.fill('#backupPasswordAgain', '不是同一組密碼');
    await A.click('#downloadBackup');
    await expect(A.locator('#backupResult')).toContainText('兩次輸入的密碼不一樣');
    await A.fill('#backupPasswordAgain', BACKUP_PASSWORD);
    const downloadReady = A.waitForEvent('download');
    await A.click('#downloadBackup');
    const download = await downloadReady;
    expect(download.suggestedFilename()).toMatch(/^memory_box-backup-\d{4}-\d{2}-\d{2}\.memorybox$/);
    const chunks = [], stream = await download.createReadStream();
    for await (const chunk of stream) chunks.push(chunk);
    const encrypted = Buffer.concat(chunks).toString('utf8');
    await expect(A.locator('#backupResult')).toContainText('已下載加密備份');
    const envelope = JSON.parse(encrypted);
    expect(envelope.app).toBe('companion-memory-shelf-encrypted-backup');
    expect(envelope.encryption.name).toBe('AES-GCM');
    expect(encrypted).not.toContain('雨夜');
    await expect(A.evaluate(([text, password]) => decryptBackup(text, password), [encrypted, '錯的密碼'])).rejects.toThrow('密碼不對');
    const plain = JSON.parse(await A.evaluate(([text, password]) => decryptBackup(text, password), [encrypted, BACKUP_PASSWORD]));
    expect(plain.memories.filter(m => !m.example)).toHaveLength(2);
    expect(plain.companions.find(c => c.name === '測試伴侶A').files).toEqual([]); // 原始對話檔不進備份

    const phone = await openDevice(browser, { viewport: { width: 375, height: 812 }, mobile: true });
    const P = phone.page;
    await P.evaluate(() => openSheet('backupSheet'));
    await P.locator('#restoreFile').setInputFiles({ name: 'memory_box-backup-test.memorybox', mimeType: 'application/json', buffer: Buffer.from(encrypted) });
    await P.fill('#restorePassword', BACKUP_PASSWORD);
    await P.click('#doRestore'); await P.click('#doRestore');
    await expect(P.locator('#backupResult')).toContainText('已復原');
    expect(await realMemories(P)).toBe(2);
    expect(await P.evaluate(() => liveEvents().length)).toBe(1);

    // 手機版面：沒有左右溢出，可以複製整則、標記已轉移；電腦不會跟著改變
    await P.evaluate(() => { closeSheets(); state.current = '測試伴侶A'; state.tab = 'memory'; state.view = 'todo'; render(); });
    expect(await P.evaluate(() => document.scrollingElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    const copyBtn = P.locator('#cards button', { hasText: '複製整則' }).first();
    await copyBtn.scrollIntoViewIfNeeded(); await copyBtn.click();
    expect(await P.evaluate(() => navigator.clipboard.readText())).toContain('地點');
    await P.locator('#cards button', { hasText: '已轉移' }).first().click();
    expect(await P.evaluate(() => state.memories.filter(m => m.transferred).length)).toBe(1);
    expect(await A.evaluate(() => state.memories.filter(m => m.transferred).length)).toBe(0);

    expect(A.errors.concat(P.errors)).toEqual([]);
    await pc.context.close(); await phone.context.close();
  });
});

test.describe('使用說明', () => {
  test('只有一套流程，沒有 Claude 分頁', async ({ browser }) => {
    const { context, page } = await openDevice(browser);
    await page.evaluate(() => openSheet('guideSheet'));
    await expect(page.locator('#flowMain')).toBeVisible();
    await expect(page.locator('#flowMain > li')).toHaveCount(10);
    await expect(page.locator('#flowMain')).toContainText('不用建立 GitHub 帳號');
    await expect(page.locator('#flowMain')).toContainText('新增一位伴侶');
    await expect(page.locator('#flowMain')).toContainText('畫面會自動開啟這位伴侶的頁面');
    await expect(page.locator('#flowMain')).toContainText('填妳在這段關係中的名字');
    await expect(page.locator('#flowMain')).toContainText('設定整理格式，或直接使用預設');
    await expect(page.locator('#flowMain')).toContainText('選擇「記憶體」或「事件」');
    await expect(page.locator('#flowMain')).toContainText('使用 Agent 桌面版程式時，可選擇以下兩種操作方式');
    await expect(page.locator('#flowMain')).toContainText('再請 AI 讀取這個網頁，告訴它要整理哪位伴侶的「記憶體」或「事件」');
    await expect(page.locator('#flowMain')).toContainText('點擊【交給 AI 整理】的「複製指令」');
    await expect(page.locator('#flowMain')).toContainText('AI 只能在聊天視窗回覆文字時');
    await expect(page.locator('#flowMain')).toContainText('不用把檔案上傳到記憶盒');
    await expect(page.locator('#guideSheet')).toContainText('頁面會開啟事件確認畫面');
    await expect(page.locator('#guideSheet')).not.toContainText('上限預設為 2000 字');
    await expect(page.locator('#guideSheet')).toContainText('記憶體、事件和設定會儲存在妳目前使用的這個瀏覽器裡');
    await expect(page.locator('#flowMain')).toContainText('下載備份');
    await expect(page.locator('#flowMain')).toContainText('memory_box-backup-YYYY-MM-DD.memorybox');
    await expect(page.locator('#flowMain')).toContainText('不會被記住、上傳或寫進備份檔');
    await expect(page.locator('#flowMain')).toContainText('貼進「卿卿我我」');
    await expect(page.locator('#flowMain')).toContainText('把手機進度帶回電腦');
    await expect(page.locator('#flowMain')).toContainText('接著手機最新的「已轉移」狀態繼續');
    await page.evaluate(() => { closeSheets(); openSheet('backupSheet'); });
    await expect(page.locator('#backupTitle')).toHaveText('備份與搬移');
    await expect(page.locator('#downloadBackup')).toHaveText('下載備份');
    await expect(page.locator('#backupSheet .file-btn')).toContainText('選擇備份檔');
    await expect(page.locator('#restoreFile')).toHaveAttribute('aria-label', '選擇備份檔');
    await expect(page.locator('#backupSheet')).toContainText('在這台裝置下載備份');
    await expect(page.locator('#backupSheet')).toContainText('在另一台裝置復原');
    await expect(page.locator('#backupSheet')).toContainText('把電腦進度帶到手機');
    await expect(page.locator('#backupSheet')).toContainText('手機進度帶回電腦');
    await expect(page.locator('#backupSheet')).toContainText('備份會先在這台裝置加密');
    await expect(page.locator('#backupSheet')).toContainText('網站不會把密碼傳給作者、GitHub 或傳送備份檔的服務');
    await expect(page.locator('#backupSheet')).toContainText('不含上傳的原始對話檔');
    await expect(page.locator('#ghToken')).toHaveCount(0);
    await expect(page.locator('#tabClaude')).toHaveCount(0);
    await context.close();
  });
});

test.describe('在 Claude Artifact 裡打開', () => {
  const claudeStub = () => {
    window.__claudeUse = []; window.__webMcpTools = [];
    window.claude = { use: x => { window.__claudeUse.push(x); return Promise.resolve(null); } };
    Object.defineProperty(document, 'modelContext', { configurable: true, value: {
      registerTool(tool) { window.__webMcpTools.push(tool); return Promise.resolve(); },
    } });
  };

  test('只顯示正式網址提示，不呼叫 db/user、不存資料、沒有 agent API', async ({ browser }) => {
    const { context, page } = await openDevice(browser, { init: claudeStub });
    await expect(page.locator('#retiredNotice')).toBeVisible();
    await expect(page.locator('#retiredNotice')).toContainText('伴侶記憶盒只在正式網站更新，請改用正式版。');
    await expect(page.locator('.app')).toBeHidden();
    expect(await page.evaluate(() => window.__claudeUse)).toEqual([]);
    expect(await page.evaluate(() => window.__webMcpTools)).toEqual([]);
    expect(await page.evaluate(() => typeof window.memoryShelf)).toBe('undefined');
    expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);
    await expect(page.locator('#retiredOpen')).toHaveAttribute('href', OFFICIAL);
    await page.click('#retiredCopy');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(OFFICIAL);
    expect(page.errors).toEqual([]);
    await context.close();
  });

  test('舊同步金鑰會被清掉，Claude 與一般網頁都不連 GitHub', async ({ browser }) => {
    const oldCfg = { token: 'ghp_old_test_token', id: 'g123' };
    const withOldKey = ([key, value, claude]) => {
      if (claude) window.claude = { use: () => Promise.resolve(null) };
      if (!localStorage.getItem(key)) localStorage.setItem(key, value);
    };

    const claudeCalls = [];
    const c = await browser.newContext(); await c.route('https://api.github.com/**', route => { claudeCalls.push(route.request().url()); return route.abort(); });
    const cp = await c.newPage(); const errors = []; cp.on('pageerror', e => errors.push(e.message));
    await cp.addInitScript(withOldKey, [OLD_SYNC_KEY, JSON.stringify(oldCfg), true]);
    await cp.goto(PAGE); await cp.waitForTimeout(500);
    expect(claudeCalls).toEqual([]);
    expect(await cp.evaluate(key => localStorage.getItem(key), OLD_SYNC_KEY)).toBeNull();
    expect(errors).toEqual([]);
    await c.close();

    const webCalls = [];
    const w = await browser.newContext(); await w.route('https://api.github.com/**', route => { webCalls.push(route.request().url()); return route.abort(); });
    const wp = await w.newPage();
    await wp.addInitScript(withOldKey, [OLD_SYNC_KEY, JSON.stringify(oldCfg), false]);
    await wp.goto(PAGE); await wp.waitForTimeout(500);
    expect(webCalls).toEqual([]);
    expect(await wp.evaluate(key => localStorage.getItem(key), OLD_SYNC_KEY)).toBeNull();
    await w.close();
  });
});
