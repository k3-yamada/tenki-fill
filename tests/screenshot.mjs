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
      throw new Error('評価エラー: ' + JSON.stringify(r.exceptionDetails).slice(0, 400));
    }
    return r.result.value;
  }
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'tenkifill-shot-'));
const chrome = spawn(findChrome(), [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
  '--window-size=1280,800',
  '--remote-debugging-pipe',
  '--enable-unsafe-extension-debugging',
  `--user-data-dir=${profile}`,
  'about:blank',
], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });

try {
  const cdp = new PipeCDP(chrome);
  const loaded = await cdp.send('Extensions.loadUnpacked', { path: root });
  const extId = loaded.id;
  if (!extId) throw new Error('拡張を読み込めませんでした');

  const panelUrl = `chrome-extension://${extId}/sidepanel.html`;
  const created = await cdp.send('Target.createTarget', { url: panelUrl });
  const att = await cdp.send('Target.attachToTarget', { targetId: created.targetId, flatten: true });
  const sid = att.sessionId;
  await cdp.send('Runtime.enable', {}, sid);
  await cdp.send('Page.enable', {}, sid);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, sid);

  for (let i = 0; i < 40; i++) {
    const ok = await cdp.evaluate(`typeof TenkiFill !== 'undefined' && !!document.getElementById('sampleLoadBtn')`, sid).catch(() => false);
    if (ok) break;
    await sleep(200);
  }

  /* サイドパネルらしい幅で中央に置く (製品コードは変更しない) */
  await cdp.evaluate(`{
    const style = document.createElement('style');
    style.textContent = 'html{background:#e8edf1;scrollbar-width:none} html::-webkit-scrollbar{display:none} body{width:780px;margin:0 auto;min-height:800px;box-shadow:0 0 24px rgba(28,39,51,.16)} textarea{font-size:11px}';
    document.head.appendChild(style);
  }`, sid);

  /* 1枚目: サンプル表を読み込んで解析した状態 */
  await cdp.evaluate(`document.getElementById('sampleLoadBtn').click()`, sid);
  await sleep(400);
  const info1 = await cdp.evaluate(`({
    parseInfo: document.getElementById('parseInfo').textContent,
    previewLines: document.getElementById('rowPreview').textContent.split('\\n').length,
    scrollHeight: document.documentElement.scrollHeight,
    footerBottom: document.querySelector('footer').getBoundingClientRect().bottom,
    feedbackVisible: (() => { const r = document.querySelector('[data-testid="feedback-link"]').getBoundingClientRect(); return r.top >= 0 && r.bottom <= 800; })()
  })`, sid);
  console.log('screenshot-1 state:', JSON.stringify(info1));
  let shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, sid);
  let out = path.join(root, 'store-assets', 'screenshot-1.png');
  fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
  console.log('wrote', out);

  /* 2枚目: 入力結果に失敗理由と「次に直すこと」が出る状態。 */
  await cdp.evaluate(`{
    const input = document.getElementById('dataInput');
    input.value = input.value.replace('富山県', '北海道').replace('はい', 'たぶん');
    document.getElementById('parseBtn').click();
  }`, sid);
  await sleep(400);
  await cdp.evaluate(`renderResults([
    { header: '氏名', label: '氏名', ok: true, code: 'ok' },
    { header: 'メールアドレス', label: 'メールアドレス', ok: true, code: 'ok' },
    { header: '電話番号', label: '電話番号', ok: true, code: 'ok' },
    { header: '納品日', label: '納品日', ok: true, code: 'ok' },
    { header: '都道府県', label: '都道府県', ok: false, code: 'no_option', reason: '値に一致する選択肢がありません: 北海道' },
    { header: 'お知らせ希望', label: 'お知らせ希望', ok: false, code: 'not_boolean', reason: '真偽値として解釈できません: たぶん' },
    { header: '支払方法', label: '支払方法', ok: true, code: 'ok' }
  ])`, sid);
  await cdp.evaluate(`document.querySelector('footer').scrollIntoView({ block: 'end' })`, sid);
  await sleep(400);
  const info2 = await cdp.evaluate(`({
    results: [...document.querySelectorAll('#resultList li')].map(li => li.textContent),
    feedbackVisible: (() => { const r = document.querySelector('[data-testid="feedback-link"]').getBoundingClientRect(); return r.top >= 0 && r.bottom <= 800; })()
  })`, sid);
  console.log('screenshot-2 state:', JSON.stringify(info2));
  shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, sid);
  out = path.join(root, 'store-assets', 'screenshot-2.png');
  fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
  console.log('wrote', out);
} finally {
  chrome.kill('SIGKILL');
  await new Promise((r) => chrome.once('exit', r));
  await sleep(50);
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
}
