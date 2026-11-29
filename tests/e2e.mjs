/**
 * TenkiFill E2E: Chromium (headless) に拡張を読み込み、
 * tests/test-form.html に対して項目検出と一括入力を実際に行う。
 * 前提: Chromium / Chrome バイナリ。パスは環境変数 CHROME_BIN、無ければ
 * /opt/meta-chromium/chrome、google-chrome、chromium の順に探す。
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
const PORT = 9333;

function findChrome() {
  const candidates = [process.env.CHROME_BIN].filter(Boolean);
  // Playwright のフル Chromium (拡張機能を読み込めるビルド) を優先する
  const pwRoot = path.join(os.homedir(), '.cache', 'ms-playwright');
  if (fs.existsSync(pwRoot)) {
    for (const d of fs.readdirSync(pwRoot).sort().reverse()) {
      if (/^chromium-\d+$/.test(d)) candidates.push(path.join(pwRoot, d, 'chrome-linux', 'chrome'));
    }
  }
  candidates.push('/opt/meta-chromium/chrome');
  candidates.push('google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser');
  for (const c of candidates) {
    if (c.includes('/') && fs.existsSync(c)) return c;
  }
  return 'chromium';
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitJson(url, tries = 50) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) return await res.json();
    } catch { /* 起動待ち */ }
    await sleep(200);
  }
  throw new Error('DevTools エンドポイントに接続できません: ' + url);
}

/* 最小の CDP クライアント (WebSocket) */
class CDP {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map();
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error))); else resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async evaluate(expression) {
    const r = await this.send('Runtime.evaluate', {
      expression, returnByValue: true, awaitPromise: true,
    });
    if (r.exceptionDetails) {
      throw new Error('ページ内評価エラー: ' + JSON.stringify(r.exceptionDetails).slice(0, 500));
    }
    return r.result.value;
  }
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'tenkifill-e2e-'));
const chrome = spawn(findChrome(), [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${profile}`,
  `--disable-extensions-except=${root}`,
  `--load-extension=${root}`,
  'about:blank',
], { stdio: 'ignore' });

let failures = 0;
function check(name, cond, extra = '') {
  if (cond) console.log('ok -', name);
  else { failures++; console.log('NG -', name, extra); }
}

try {
  await waitJson(`http://127.0.0.1:${PORT}/json/version`);

  /* 1. 拡張機能が読み込まれているか (service worker ターゲット) */
  let extId = null;
  for (let i = 0; i < 25 && !extId; i++) {
    const targets = await waitJson(`http://127.0.0.1:${PORT}/json/list`);
    const sw = targets.find((t) => t.type === 'service_worker' && t.url.startsWith('chrome-extension://'));
    if (sw) extId = sw.url.split('/')[2];
    else await sleep(200);
  }
  check('拡張機能が読み込まれ service worker が起動した', !!extId, '(extensionId 未検出)');

  /* 2. テストフォームを開く */
  const formUrl = 'file://' + path.join(here, 'test-form.html');
  const created = await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(formUrl)}`, { method: 'PUT' }).then((r) => r.json());
  const ws = new WebSocket(created.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  const cdp = new CDP(ws);
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  for (let i = 0; i < 25; i++) {
    if (await cdp.evaluate('document.readyState') === 'complete') break;
    await sleep(200);
  }

  /* 3. page.js を投入し項目検出 (executeScript と同じ関数を使う) */
  await cdp.evaluate(fs.readFileSync(path.join(root, 'page.js'), 'utf8'));
  const fields = await cdp.evaluate('TenkiFillPage.collectFields()');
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

  /* 4. lib で自動マッチし、サンプル行を入力する (サイドパネルと同じ手順) */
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
    `TenkiFillPage.fillFields(${JSON.stringify(assignments)})`);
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
  })`);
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

  ws.close();
} finally {
  chrome.kill('SIGKILL');
  fs.rmSync(profile, { recursive: true, force: true });
}

if (failures > 0) {
  console.log(`\nE2E: ${failures} 件失敗`);
  process.exit(1);
}
console.log('\nE2E: all checks passed.');
