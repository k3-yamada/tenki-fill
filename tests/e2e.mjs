/**
 * TenkiFill E2E: Chromium (headless) に拡張を読み込み、
 * tests/test-form.html に対して項目検出と一括入力を実際に行う。
 * 前提: Chrome / Chromium バイナリ（CHROME_BIN または PATH / 標準パスから自動探索）。
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const TenkiFill = require('../lib.js');
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

function findChrome() {
  const candidates = [process.env.CHROME_BIN].filter(Boolean);
  const pwRoot = path.join(os.homedir(), '.cache', 'ms-playwright');
  if (fs.existsSync(pwRoot)) {
    for (const d of fs.readdirSync(pwRoot).sort().reverse()) {
      if (/^chromium-\d+$/.test(d)) candidates.push(path.join(pwRoot, d, 'chrome-linux', 'chrome'));
    }
  }
  candidates.push(
    '/opt/meta-chromium/chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    'google-chrome',
    'google-chrome-stable',
    'chromium',
    'chromium-browser'
  );
  for (const c of candidates) {
    if (c.includes('/') && fs.existsSync(c)) return c;
  }
  return 'chromium';
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class PipeCDP {
  constructor(proc) {
    this.proc = proc;
    this.buf = '';
    this.id = 0;
    this.pending = new Map();
    proc.stdio[4].on('data', (chunk) => {
      this.buf += chunk.toString('utf8');
      let idx;
      while ((idx = this.buf.indexOf('\0')) >= 0) {
        const msg = JSON.parse(this.buf.slice(0, idx));
        this.buf = this.buf.slice(idx + 1);
        const key = (msg.sessionId || '') + ':' + msg.id;
        if (msg.id && this.pending.has(key)) {
          const { resolve, reject } = this.pending.get(key);
          this.pending.delete(key);
          if (msg.error) reject(new Error(JSON.stringify(msg.error)));
          else resolve(msg.result);
        }
      }
    });
  }
  send(method, params = {}, sessionId = '') {
    const id = ++this.id;
    const key = sessionId + ':' + id;
    return new Promise((resolve, reject) => {
      this.pending.set(key, { resolve, reject });
      const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
      this.proc.stdio[3].write(JSON.stringify(payload) + '\0');
    });
  }
  async evaluate(expression, sessionId = '') {
    const r = await this.send('Runtime.evaluate', {
      expression, returnByValue: true, awaitPromise: true,
    }, sessionId);
    if (r.exceptionDetails) {
      throw new Error('ページ内評価エラー: ' + JSON.stringify(r.exceptionDetails).slice(0, 500));
    }
    return r.result.value;
  }
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'tenkifill-e2e-'));
const chrome = spawn(findChrome(), [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
  '--remote-debugging-pipe',
  '--enable-unsafe-extension-debugging',
  `--user-data-dir=${profile}`,
  'about:blank',
], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });

let failures = 0;
function check(name, cond, extra = '') {
  if (cond) console.log('ok -', name);
  else { failures++; console.log('NG -', name, extra); }
}

try {
  const cdp = new PipeCDP(chrome);

  /* 1. 拡張機能が読み込まれ、TenkiFill 本体の service worker が起動するか */
  const loaded = await cdp.send('Extensions.loadUnpacked', { path: root });
  const extId = loaded && loaded.id;
  let swFound = false;
  for (let i = 0; i < 25 && !swFound; i++) {
    const { targetInfos } = await cdp.send('Target.getTargets', { filter: [{}] });
    swFound = targetInfos.some((t) =>
      t.type === 'service_worker' && t.url === `chrome-extension://${extId}/background.js`
    );
    if (!swFound) await sleep(200);
  }
  check('拡張機能が読み込まれ service worker (background.js) が起動した', !!extId && swFound, `(extId=${extId}, sw=${swFound})`);

  /* 2. テストフォームを開く */
  const formUrl = 'file://' + path.join(here, 'test-form.html');
  const created = await cdp.send('Target.createTarget', { url: formUrl });
  const att = await cdp.send('Target.attachToTarget', { targetId: created.targetId, flatten: true });
  const sid = att.sessionId;
  await cdp.send('Runtime.enable', {}, sid);
  await cdp.send('Page.enable', {}, sid);
  for (let i = 0; i < 25; i++) {
    if (await cdp.evaluate('document.readyState', sid) === 'complete') break;
    await sleep(200);
  }

  /* 3. lib.js と page.js を投入し項目検出 (executeScript と同じ順) */
  await cdp.evaluate(fs.readFileSync(path.join(root, 'lib.js'), 'utf8'), sid);
  await cdp.evaluate(fs.readFileSync(path.join(root, 'page.js'), 'utf8'), sid);
  const fields = await cdp.evaluate('TenkiFillPage.collectFields()', sid);
  check('項目を10件検出した (radioはグループで1件)', fields.length === 10, `実際: ${fields.length}件`);
  const byKind = {};
  for (const f of fields) byKind[f.kind] = (byKind[f.kind] || 0) + 1;
  check('contenteditable を検出した', byKind.contenteditable === 1);
  check('select を検出した', byKind.select === 1);
  check('checkbox を検出した', byKind.checkbox === 1);
  check('radio グループを検出した', byKind.radio === 1);
  const radio = fields.find((f) => f.kind === 'radio');
  check('radio のラベルが legend の「支払方法」', radio && radio.label === '支払方法', radio && radio.label);
  check('radio の選択肢が3件', radio && radio.options.length === 3);

  /* 4. lib で自動マッチし、サンプル行を入力する */
  const sample = [
    '氏名\tメールアドレス\t電話番号\t数量\t納品日\t都道府県\tお知らせ希望\t支払方法\t備考\t詳細メモ',
    '山田太郎\ttaro@example.jp\t076-444-5608\t3\t2026/11/29\t富山県\tはい\tカード\tテスト備考です\tリッチテキストのメモ',
  ].join('\n');
  const table = TenkiFill.parseTable(sample);
  const mapping = TenkiFill.autoMatch(table.headers, fields);
  const matched = Object.values(mapping).filter(Boolean).length;
  check('自動マッチが9件以上', matched >= 9, `実際: ${matched}件`);
  const row = table.rows[0];
  const assignments = [];
  for (const h of table.headers) {
    const key = mapping[h];
    if (!key) continue;
    const f = fields.find((x) => x.key === key);
    assignments.push({ key: f.key, kind: f.kind, type: f.type, value: row[h] });
  }
  const results = await cdp.evaluate(
    `TenkiFillPage.fillFields(${JSON.stringify(assignments)})`, sid);
  const ng = results.filter((r) => !r.ok);
  check('全項目の入力が成功した', ng.length === 0, JSON.stringify(ng));

  /* 5. ページ上の実際の値を検証する */
  const values = await cdp.evaluate(`({
    name: document.getElementById('f-name').value,
    email: document.getElementById('f-email').value,
    tel: document.getElementById('f-tel').value,
    amount: document.getElementById('f-amount').value,
    date: document.getElementById('f-date').value,
    pref: document.getElementById('f-pref').value,
    news: document.getElementById('f-news').checked,
    payment: (document.querySelector('input[name="payment"]:checked')||{}).value || '',
    memo: document.getElementById('f-memo').value,
    rich: document.getElementById('f-rich').textContent,
    events: window.__events || []
  })`, sid);
  check('text: 氏名', values.name === '山田太郎', values.name);
  check('email', values.email === 'taro@example.jp', values.email);
  check('tel', values.tel === '076-444-5608', values.tel);
  check('number: 数量', values.amount === '3', values.amount);
  check('date: 2026/11/29 → 2026-11-29 に変換', values.date === '2026-11-29', values.date);
  check('select: 表示テキスト「富山県」で照合', values.pref === '16', values.pref);
  check('checkbox: 「はい」でチェック', values.news === true);
  check('radio: 表示テキスト「カード」で選択', values.payment === 'card', values.payment);
  check('textarea: 備考', values.memo === 'テスト備考です', values.memo);
  check('contenteditable: 詳細メモ', values.rich === 'リッチテキストのメモ', values.rich);
  check('input/change イベントが発火した', values.events.some((e) => e.startsWith('change:')) && values.events.length >= 8,
    values.events.join(','));
} finally {
  chrome.kill('SIGKILL');
  await new Promise((r) => chrome.once('exit', r));
  await sleep(50);
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
}

if (failures > 0) {
  console.log(`\nE2E: ${failures} 件失敗`);
  process.exit(1);
}
console.log('\nE2E: all checks passed.');
