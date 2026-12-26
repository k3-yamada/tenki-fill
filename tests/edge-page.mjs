/**
 * TenkiFill 追加検証セット (page.js): ラベル推定の端ケースと、
 * 数値・日付・select・checkbox の入力変換を実 Chromium で検証する。
 * tests/e2e.mjs と同じ CDP ハーネスを使う (拡張機能の読み込みは不要。
 * page.js を直接投入する)。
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
const PORT = 9334;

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

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'tenkifill-edge-'));
const chrome = spawn(findChrome(), [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${profile}`,
  'about:blank',
], { stdio: 'ignore' });

let passed = 0;
let failures = 0;
function check(name, cond, extra = '') {
  if (cond) { passed++; console.log('ok -', name); }
  else { failures++; console.log('NG -', name, extra); }
}

try {
  await waitJson(`http://127.0.0.1:${PORT}/json/version`);
  const formUrl = 'file://' + path.join(here, 'edge-form.html');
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

  await cdp.evaluate(fs.readFileSync(path.join(root, 'lib.js'), 'utf8'));
  await cdp.evaluate(fs.readFileSync(path.join(root, 'page.js'), 'utf8'));
  const fields = await cdp.evaluate('TenkiFillPage.collectFields()');
  const byId = {};
  for (const f of fields) byId[f.id] = f;
  const byName = {};
  for (const f of fields) byName[f.name] = f;

  /* --- ラベル推定 --- */
  check('label: placeholder のみの項目は placeholder をラベルにする',
    byId['e-ph'] && byId['e-ph'].label === '郵便番号', byId['e-ph'] && byId['e-ph'].label);
  check('label: name のみの項目は name をラベルにする',
    byName['company'] && byName['company'].label === 'company', byName['company'] && byName['company'].label);
  check('label: 入力欄の後ろの要素テキストをラベルにする',
    byId['e-after'] && byId['e-after'].label === '電話番号', byId['e-after'] && byId['e-after'].label);
  check('label: 入力欄の後ろのテキストノードをラベルにする',
    byId['e-afternode'] && byId['e-afternode'].label.includes('FAX番号'), byId['e-afternode'] && byId['e-afternode'].label);

  /* --- autoMatch との連携 --- */
  const mapping = TenkiFill.autoMatch(['郵便番号', '電話番号', 'FAX番号', 'company'], fields);
  check('match: 郵便番号 → placeholder 項目', mapping['郵便番号'] === (byId['e-ph'] || {}).key);
  check('match: 電話番号 → 後方ラベル項目', mapping['電話番号'] === (byId['e-after'] || {}).key);
  check('match: FAX番号 → 後方テキスト項目', mapping['FAX番号'] === (byId['e-afternode'] || {}).key);
  check('match: company → name のみ項目', mapping['company'] === (byName['company'] || {}).key);

  /* --- 入力変換 --- */
  async function fillOne(field, value) {
    const a = [{ key: field.key, kind: field.kind, type: field.type, value }];
    const r = await cdp.evaluate(`TenkiFillPage.fillFields(${JSON.stringify(a)})`);
    return r[0];
  }

  let r = await fillOne(byName['amount'], '￥12,000');
  let v = await cdp.evaluate(`document.getElementById('e-amount').value`);
  check('fill: 数値欄に「￥12,000」→ 12000', r.ok && v === '12000', `ok=${r.ok} value=${v} reason=${r.reason}`);

  r = await fillOne(byName['amount'], '３４５６');
  v = await cdp.evaluate(`document.getElementById('e-amount').value`);
  check('fill: 数値欄に全角「３４５６」→ 3456', r.ok && v === '3456', `ok=${r.ok} value=${v} reason=${r.reason}`);

  r = await fillOne(byName['deadline'], '2026/11/29 10:30');
  v = await cdp.evaluate(`document.getElementById('e-date').value`);
  check('fill: 日付欄に時刻付き → 2026-11-29', r.ok && v === '2026-11-29', `ok=${r.ok} value=${v} reason=${r.reason}`);

  r = await fillOne(byName['deadline'], '26/1/5');
  v = await cdp.evaluate(`document.getElementById('e-date').value`);
  check('fill: 日付欄に2桁年は失敗し既存の値を残す (Issue #12)', !r.ok && v === '2026-11-29', `ok=${r.ok} value=${v} reason=${r.reason}`);

  r = await fillOne(byName['amount'], '1,5');
  v = await cdp.evaluate(`document.getElementById('e-amount').value`);
  check('fill: 数値欄に「1,5」は失敗し既存の値を残す (Issue #12)', !r.ok && v === '3456', `ok=${r.ok} value=${v} reason=${r.reason}`);

  r = await fillOne(byName['area'], '富山県');
  v = await cdp.evaluate(`document.getElementById('e-area').value`);
  check('fill: select は表示テキストの部分一致でも選べる', r.ok && v === 'ty', `ok=${r.ok} value=${v} reason=${r.reason}`);

  r = await fillOne(byName['news'], '有り');
  v = await cdp.evaluate(`document.getElementById('e-news').checked`);
  check('fill: checkbox に「有り」→ チェック', r.ok && v === true, `ok=${r.ok} checked=${v} reason=${r.reason}`);

  r = await fillOne(byName['news'], '希望しない');
  v = await cdp.evaluate(`document.getElementById('e-news').checked`);
  check('fill: checkbox に「希望しない」→ チェック解除', r.ok && v === false, `ok=${r.ok} checked=${v} reason=${r.reason}`);

  /* --- Issue #5: プルダウンの前方一致優先と複数候補の失敗 --- */
  r = await fillOne(byName['pref'], '京都');
  v = await cdp.evaluate(`document.getElementById('e-pref').value`);
  check('fill: select 「京都」で京都府が選ばれる (Issue #5)', r.ok && v === 'kyoto', `ok=${r.ok} value=${v} reason=${r.reason}`);

  r = await fillOne(byName['pref'], '福');
  check('fill: 1文字や曖昧な値は選択されず失敗 (Issue #5)', !r.ok, `ok=${r.ok} reason=${r.reason}`);

  await cdp.evaluate(`{
    const s = document.getElementById('e-pref');
    const o1 = document.createElement('option'); o1.value = 'osaka1'; o1.textContent = '大阪支店（北）'; s.appendChild(o1);
    const o2 = document.createElement('option'); o2.value = 'osaka2'; o2.textContent = '大阪支店（南）'; s.appendChild(o2);
  }`);
  r = await fillOne(byName['pref'], '大阪支店');
  check('fill: select 候補が複数残る場合は失敗して候補を示す (Issue #5)',
    !r.ok && r.reason.includes('大阪支店（北）') && r.reason.includes('大阪支店（南）'),
    `ok=${r.ok} reason=${r.reason}`);

  /* --- Issue #8: 対象外欄が検出に含まれないこと --- */
  check('collectFields: readonly を除外 (Issue #8)', !byId['e-readonly']);
  check('collectFields: disabled select を除外 (Issue #8)', !byId['e-disabled-sel']);
  check('collectFields: fieldset disabled 内を除外 (Issue #8)', !byId['e-fs-disabled']);
  check('collectFields: 非表示欄を除外し表示欄のみ検出 (Issue #8)', !byId['e-hidden'] && !!byId['e-visible']);
  check('collectFields: contenteditable="false" を除外 (Issue #8)', !byId['e-ce-false']);

  const customCb = await fillOne(byName['customCb'], 'はい');
  const customRadio = await fillOne(byName['customRadio'], '郵送');
  const customState = await cdp.evaluate(`[document.getElementById('e-custom-cb').checked, document.getElementById('e-custom-r2').checked]`);
  check('fill: label だけが見えるチェックボックスとラジオを検出して入力できる (Issue #8)',
    customCb.ok && customRadio.ok && customState[0] && customState[1], JSON.stringify({ customCb, customRadio, customState }));
  check('collectFields: label ごと非表示のチェックボックスは除外 (Issue #8)', !byId['e-hidden-cb']);

  /* --- Issue #9: maxlength と遅延書き換え --- */
  r = await fillOne(byName['maxlen'], '1234567890');
  v = await cdp.evaluate(`document.getElementById('e-maxlen').value`);
  check('fill: maxlength 超過は失敗し代入しない (Issue #9)', !r.ok && v === '' && r.reason.includes('7'), `ok=${r.ok} value=${v} reason=${r.reason}`);

  r = await fillOne(byName['delayed'], '入力値');
  check('fill: 遅れて消された欄が失敗になる (Issue #9)', !r.ok, `ok=${r.ok} reason=${r.reason}`);

  /* --- Issue #10: 空セルの統一処理 --- */
  const emptySkip = await cdp.evaluate(`(async () => {
    const t = document.getElementById('e-maxlen'); t.value = '123';
    const d = document.getElementById('e-date'); d.value = '2026-11-29';
    const n = document.getElementById('e-amount'); n.value = '99';
    const s = document.getElementById('e-area'); s.value = 'ty';
    const fs = TenkiFillPage.collectFields();
    const pick = id => fs.find(f => f.id === id);
    const items = ['e-maxlen', 'e-date', 'e-amount', 'e-area'].map(id => {
      const f = pick(id); return { key: f.key, kind: f.kind, type: f.type, value: '' };
    });
    const rSkip = await TenkiFillPage.fillFields(items);
    const valsSkip = { t: t.value, d: d.value, n: n.value, s: s.value };
    const rClear = await TenkiFillPage.fillFields(items, { clearEmpty: true });
    const valsClear = { t: t.value, d: d.value, n: n.value, s: s.value };
    return { rSkip, valsSkip, rClear, valsClear };
  })()`);
  check('empty: 既定では全種別を変更せずスキップ (Issue #10)',
    emptySkip.rSkip.every(x => x.ok && x.skipped) &&
    emptySkip.valsSkip.t === '123' && emptySkip.valsSkip.d === '2026-11-29' &&
    emptySkip.valsSkip.n === '99' && emptySkip.valsSkip.s === 'ty',
    JSON.stringify(emptySkip.valsSkip));
  check('empty: clearEmpty 指定時は全種別を消去 (Issue #10)',
    emptySkip.rClear.every(x => x.ok && !x.skipped) &&
    emptySkip.valsClear.t === '' && emptySkip.valsClear.d === '' &&
    emptySkip.valsClear.n === '' && emptySkip.valsClear.s === '',
    JSON.stringify(emptySkip.valsClear));

  /* --- Issue #11: バッジ除外・label内select・fieldset無しradio --- */
  check('label: 直前の「必須」バッジを飛ばして「会社住所」を取得 (Issue #11)',
    byId['e-badge'] && byId['e-badge'].label === '会社住所', byId['e-badge'] && byId['e-badge'].label);
  check('label: label が select を囲んでも選択肢文字が混ざらない (Issue #11)',
    byName['area'] && byName['area'].label === '配送地域', byName['area'] && byName['area'].label);
  check('label: fieldset の無い radio は外側テキスト「性別」を取得 (Issue #11)',
    byName['gender'] && byName['gender'].label === '性別', byName['gender'] && byName['gender'].label);

  /* --- Issue #12: datetime-local / month / time --- */
  const dtRes = await cdp.evaluate(`(async () => {
    const fs = TenkiFillPage.collectFields();
    const pick = id => fs.find(f => f.id === id);
    const dt = pick('e-dt'), mo = pick('e-month'), ti = pick('e-time');
    const rOk = await TenkiFillPage.fillFields([
      { key: dt.key, kind: dt.kind, type: dt.type, value: '2026/11/29 9:05' },
      { key: mo.key, kind: mo.kind, type: mo.type, value: '2026年11月' },
      { key: ti.key, kind: ti.kind, type: ti.type, value: '9時5分' },
    ]);
    const vOk = {
      dt: document.getElementById('e-dt').value,
      mo: document.getElementById('e-month').value,
      ti: document.getElementById('e-time').value,
    };
    const rBad = await TenkiFillPage.fillFields([
      { key: dt.key, kind: dt.kind, type: dt.type, value: '不正日時' },
      { key: mo.key, kind: mo.kind, type: mo.type, value: '26/11' },
      { key: ti.key, kind: ti.kind, type: ti.type, value: '25:99' },
    ]);
    const vBad = {
      dt: document.getElementById('e-dt').value,
      mo: document.getElementById('e-month').value,
      ti: document.getElementById('e-time').value,
    };
    return { rOk, vOk, rBad, vBad };
  })()`);
  check('fill: datetime-local / month / time を正しく変換して入力 (Issue #12)',
    dtRes.rOk.every(x => x.ok) && dtRes.vOk.dt === '2026-11-29T09:05' &&
    dtRes.vOk.mo === '2026-11' && dtRes.vOk.ti === '09:05', JSON.stringify(dtRes));
  check('fill: 不正な日時/年月/時刻は失敗し既存の値を残す (Issue #12)',
    dtRes.rBad.every(x => !x.ok) && dtRes.vBad.dt === '2026-11-29T09:05' &&
    dtRes.vBad.mo === '2026-11' && dtRes.vBad.ti === '09:05', JSON.stringify(dtRes));

  /* --- Issue #7: 再検出後の data-tenkifill-idx 重複解消 --- */
  const redetectCheck = await cdp.evaluate(`(async () => {
    const a = document.getElementById('e-redetect-a');
    const b = document.getElementById('e-redetect-b');
    a.value = ''; b.value = '';
    TenkiFillPage.collectFields();
    a.disabled = true;
    const fields2 = TenkiFillPage.collectFields();
    a.disabled = false;
    const indices = Array.from(document.querySelectorAll('[data-tenkifill-idx]')).map(el => el.getAttribute('data-tenkifill-idx'));
    const dupCount = indices.length - new Set(indices).size;
    const fb = fields2.find(f => f.id === 'e-redetect-b');
    const res = await TenkiFillPage.fillFields([{ key: fb.key, kind: fb.kind, type: fb.type, value: 'Bの値' }]);
    return { dupCount, aVal: a.value, bVal: b.value, ok: res[0].ok };
  })()`);
  check('collectFields: 再検出後に重複 data-tenkifill-idx がない (Issue #7)', redetectCheck.dupCount === 0, JSON.stringify(redetectCheck));
  check('fill: 一時 disabled 後の再検出でも B 欄に正しく入る (Issue #7)',
    redetectCheck.ok && redetectCheck.aVal === '' && redetectCheck.bVal === 'Bの値', JSON.stringify(redetectCheck));

  ws.close();
} finally {
  chrome.kill('SIGKILL');
  await new Promise((r) => chrome.once('exit', r));
  await sleep(50);
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
}

console.log(`\nedge-page: ${passed} passed, ${failures} failed.`);
if (failures > 0) process.exit(1);
