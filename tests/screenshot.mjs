/**
 * TenkiFill ストア用スクリーンショット生成 (1280x800)
 * 実 Chromium に拡張を読み込み、サイドパネル画面を撮影する。
 * screenshot-1.png: 「サンプル表で試す」でサンプル表を読み込み解析した状態
 * screenshot-2.png: 入力失敗時に理由と「次に直すこと」が表示される状態
 * サンプルデータはすべて架空のものです。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const PORT = 9346;

function findChrome() {
  const candidates = [process.env.CHROME_BIN].filter(Boolean);
  const pwRoot = path.join(os.homedir(), '.cache', 'ms-playwright');
  if (fs.existsSync(pwRoot)) {
    for (const d of fs.readdirSync(pwRoot).sort().reverse()) {
      if (/^chromium-\d+$/.test(d)) candidates.push(path.join(pwRoot, d, 'chrome-linux', 'chrome'));
    }
  }
  candidates.push('/opt/meta-chromium/chrome', 'google-chrome', 'chromium');
  for (const c of candidates) if (c.includes('/') && fs.existsSync(c)) return c;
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
  throw new Error('接続できません: ' + url);
}

class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map();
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
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('評価エラー: ' + JSON.stringify(r.exceptionDetails).slice(0, 400));
    return r.result.value;
  }
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'tenkifill-shot-'));
const chrome = spawn(findChrome(), [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
  '--window-size=1280,800',
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${profile}`,
  `--disable-extensions-except=${root}`,
  `--load-extension=${root}`,
  'about:blank',
], { stdio: 'ignore' });

try {
  await waitJson(`http://127.0.0.1:${PORT}/json/version`);
  let extId = null;
  for (let i = 0; i < 25 && !extId; i++) {
    const targets = await waitJson(`http://127.0.0.1:${PORT}/json/list`);
    const sw = targets.find((t) => t.type === 'service_worker' && t.url.startsWith('chrome-extension://'));
    if (sw) extId = sw.url.split('/')[2];
    else await sleep(200);
  }
  if (!extId) throw new Error('拡張を読み込めませんでした');

  const panelUrl = `chrome-extension://${extId}/sidepanel.html`;
  const created = await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(panelUrl)}`, { method: 'PUT' }).then((r) => r.json());
  const ws = new WebSocket(created.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  const cdp = new CDP(ws);
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });

  for (let i = 0; i < 40; i++) {
    const ok = await cdp.evaluate(`typeof TenkiFill !== 'undefined' && !!document.getElementById('sampleLoadBtn')`).catch(() => false);
    if (ok) break;
    await sleep(200);
  }

  /* サイドパネルらしい幅で中央に置く (製品コードは変更しない) */
  await cdp.evaluate(`{
    const style = document.createElement('style');
    style.textContent = 'html{background:#e8edf1;scrollbar-width:none} html::-webkit-scrollbar{display:none} body{width:780px;margin:0 auto;min-height:800px;box-shadow:0 0 24px rgba(28,39,51,.16)} textarea{font-size:11px}';
    document.head.appendChild(style);
  }`);

  /* 1枚目: サンプル表を読み込んで解析した状態 */
  await cdp.evaluate(`document.getElementById('sampleLoadBtn').click()`);
  await sleep(400);
  const info1 = await cdp.evaluate(`({
    parseInfo: document.getElementById('parseInfo').textContent,
    previewLines: document.getElementById('rowPreview').textContent.split('\\n').length,
    scrollHeight: document.documentElement.scrollHeight,
    footerBottom: document.querySelector('footer').getBoundingClientRect().bottom,
    feedbackVisible: (() => { const r = document.querySelector('[data-testid="feedback-link"]').getBoundingClientRect(); return r.top >= 0 && r.bottom <= 800; })()
  })`);
  console.log('screenshot-1 state:', JSON.stringify(info1));
  let shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  let out = path.join(root, 'store-assets', 'screenshot-1.png');
  fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
  console.log('wrote', out);

  /* 2枚目: 入力結果に失敗理由と「次に直すこと」が出る状態。
     プレビューと結果が食い違わないよう、表の値も失敗する値に書き換えて再解析する。
     実際の renderResults / adviseFailure を使い、架空の結果を表示する。 */
  await cdp.evaluate(`{
    const input = document.getElementById('dataInput');
    input.value = input.value.replace('富山県', '北海道').replace('はい', 'たぶん');
    document.getElementById('parseBtn').click();
  }`);
  await sleep(400);
  await cdp.evaluate(`renderResults([
    { header: '氏名', label: '氏名', ok: true },
    { header: 'メールアドレス', label: 'メールアドレス', ok: true },
    { header: '電話番号', label: '電話番号', ok: true },
    { header: '納品日', label: '納品日', ok: true },
    { header: '都道府県', label: '都道府県', ok: false, reason: '値に一致する選択肢がありません: 北海道' },
    { header: 'お知らせ希望', label: 'お知らせ希望', ok: false, reason: '真偽値として解釈できません: たぶん' },
    { header: '支払方法', label: '支払方法', ok: true }
  ])`);
  await cdp.evaluate(`document.querySelector('footer').scrollIntoView({ block: 'end' })`);
  await sleep(400);
  const info2 = await cdp.evaluate(`({
    results: [...document.querySelectorAll('#resultList li')].map(li => li.textContent),
    feedbackVisible: (() => { const r = document.querySelector('[data-testid="feedback-link"]').getBoundingClientRect(); return r.top >= 0 && r.bottom <= 800; })()
  })`);
  console.log('screenshot-2 state:', JSON.stringify(info2));
  shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  out = path.join(root, 'store-assets', 'screenshot-2.png');
  fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
  console.log('wrote', out);
  ws.close();
} finally {
  chrome.kill('SIGKILL');
  fs.rmSync(profile, { recursive: true, force: true });
}
