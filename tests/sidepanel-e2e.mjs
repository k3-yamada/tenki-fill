/**
 * TenkiFill サイドパネル経由 E2E テスト (Issue #13)
 * - ツールバーアイコンクリック (Extensions.triggerAction) から sidepanel.html を開いて操作
 * - tabs 権限なしで検出・入力できること (Issue #1)
 * - 別タブでアイコンを押し直すと、貼り付けた表を保持したまま検出・入力できること (Issue #1)
 * - 「入力しない」の保持、貼り直し時のテンプレート維持、パス単位分離、削除ボタン、空セル設定 (Issues #3, #4, #10, #15)
 * - React 19.3.1 制御コンポーネント (text/select/textarea/checkbox ON↔OFF/radio) と遅延差し戻し検知 (Issues #2, #9)
 * - radio の not_found / no_option コード区別 (Issue #13)
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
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
      throw new Error('評価エラー: ' + JSON.stringify(r.exceptionDetails).slice(0, 600));
    }
    return r.result.value;
  }
}

function buildReactBundle() {
  const nm = path.join(root, 'node_modules');
  const modules = {
    'scheduler': fs.readFileSync(path.join(nm, 'scheduler/cjs/scheduler.production.js'), 'utf8'),
    'react': fs.readFileSync(path.join(nm, 'react/cjs/react.production.js'), 'utf8'),
    'react-dom': fs.readFileSync(path.join(nm, 'react-dom/cjs/react-dom.production.js'), 'utf8'),
    'react-dom/client': fs.readFileSync(path.join(nm, 'react-dom/cjs/react-dom-client.production.js'), 'utf8'),
  };
  const defs = Object.entries(modules).map(([id, code]) =>
    `${JSON.stringify(id)}: function(require, module, exports) {\n${code}\n}`
  ).join(',\n');
  return `(function(){
    var process = { env: { NODE_ENV: 'production' } };
    var defs = {\n${defs}\n};
    var cache = {};
    function req(id) {
      if (cache[id]) return cache[id].exports;
      if (!defs[id]) throw new Error('Unknown module: ' + id);
      var mod = { exports: {} };
      cache[id] = mod;
      defs[id](req, mod, mod.exports);
      return mod.exports;
    }
    window.React = req('react');
    window.ReactDOMClient = req('react-dom/client');
  })();`;
}

const formHtml = (title, extraNote = '') => `<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8"><title>${title}</title></head>
<body>
  <h1>${title}</h1>
  <form id="f">
    <div><label for="f-name">氏名</label><input id="f-name" name="name" type="text"></div>
    <div><label for="f-memo">備考</label><input id="f-memo" name="memo" type="text"></div>
    <div><label for="f-city">地域</label><select id="f-city" name="city">
      <option value="">選択</option>
      <option value="tokyo">東京都</option>
      <option value="kyoto">京都府</option>
    </select></div>
    <fieldset><legend>支払方法</legend>
      <label><input type="radio" name="pay" value="bank">銀行振込</label>
      <label><input type="radio" name="pay" value="card">カード</label>
    </fieldset>
    ${extraNote}
  </form>
</body></html>`;

const reactFormHtml = `<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8"><title>React 19 制御フォーム</title></head>
<body>
  <div id="root"></div>
  <script src="/vendor/react-bundle.js"></script>
  <script>
    const h = React.createElement;
    function App() {
      const [name, setName] = React.useState('');
      const [plan, setPlan] = React.useState('');
      const [memo, setMemo] = React.useState('');
      const [agree, setAgree] = React.useState(false);
      const [optOut, setOptOut] = React.useState(true);
      const [pay, setPay] = React.useState('bank');
      const [reverted, setReverted] = React.useState('初期値');

      function onRevertChange(e) {
        const next = e.target.value;
        setReverted(next);
        setTimeout(() => setReverted('初期値'), 15);
      }

      const snapshot = JSON.stringify({ name, plan, memo, agree, optOut, pay, reverted });
      return h('form', { id: 'rf' },
        h('div', null, h('label', { htmlFor: 'r-name' }, '氏名'),
          h('input', { id: 'r-name', type: 'text', value: name, onChange: e => setName(e.target.value) })),
        h('div', null, h('label', { htmlFor: 'r-plan' }, 'プラン'),
          h('select', { id: 'r-plan', value: plan, onChange: e => setPlan(e.target.value) },
            h('option', { value: '' }, '選択してください'),
            h('option', { value: 'basic' }, 'ベーシック'),
            h('option', { value: 'pro' }, 'プロ'))),
        h('div', null, h('label', { htmlFor: 'r-memo' }, '備考'),
          h('textarea', { id: 'r-memo', value: memo, onChange: e => setMemo(e.target.value) })),
        h('div', null, h('label', { htmlFor: 'r-agree' }, '同意'),
          h('input', { id: 'r-agree', type: 'checkbox', checked: agree, onChange: e => setAgree(e.target.checked) })),
        h('div', null, h('label', { htmlFor: 'r-optout' }, '配信希望'),
          h('input', { id: 'r-optout', type: 'checkbox', checked: optOut, onChange: e => setOptOut(e.target.checked) })),
        h('fieldset', null, h('legend', null, '支払方法'),
          h('label', null, h('input', { type: 'radio', name: 'rpay', value: 'bank', checked: pay === 'bank', onChange: e => setPay(e.target.value) }), '銀行振込'),
          h('label', null, h('input', { type: 'radio', name: 'rpay', value: 'card', checked: pay === 'card', onChange: e => setPay(e.target.value) }), 'カード')),
        h('div', null, h('label', { htmlFor: 'r-revert' }, '差し戻し欄'),
          h('input', { id: 'r-revert', type: 'text', value: reverted, onChange: onRevertChange })),
        h('pre', { id: 'react-state' }, snapshot)
      );
    }
    ReactDOMClient.createRoot(document.getElementById('root')).render(h(App));
  </script>
</body></html>`;

const reactBundle = buildReactBundle();
const server1 = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];
  if (url === '/vendor/react-bundle.js') {
    res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
    res.end(reactBundle);
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  if (url === '/form-b') {
    res.end(formHtml('フォームB', '<div><label for="f-extra">予備欄</label><input id="f-extra" name="extra" type="text"></div>'));
  } else if (url === '/react-form') {
    res.end(reactFormHtml);
  } else {
    res.end(formHtml('フォームA'));
  }
});
const server2 = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(formHtml('別オリジンフォーム'));
});

await new Promise((r) => server1.listen(0, '127.0.0.1', r));
await new Promise((r) => server2.listen(0, '127.0.0.1', r));
const port1 = server1.address().port;
const port2 = server2.address().port;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'tenkifill-sp-e2e-'));
const chrome = spawn(findChrome(), [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
  '--remote-debugging-pipe',
  '--enable-unsafe-extension-debugging',
  `--user-data-dir=${profile}`,
  `http://127.0.0.1:${port1}/form-a`,
], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });

let passed = 0;
let failures = 0;
function check(name, cond, extra = '') {
  if (cond) { passed++; console.log('ok -', name); }
  else { failures++; console.log('NG -', name, extra); }
}

async function waitFor(cdp, sid, expr, tries = 80, interval = 50) {
  for (let i = 0; i < tries; i++) {
    const val = await cdp.evaluate(expr, sid);
    if (val) return val;
    await sleep(interval);
  }
  throw new Error('タイムアウト: ' + expr.slice(0, 120));
}

async function findTabTarget(cdp, urlPrefix) {
  for (let i = 0; i < 40; i++) {
    const { targetInfos } = await cdp.send('Target.getTargets', { filter: [{}] });
    const t = targetInfos.find((x) => x.type === 'tab' && x.url.startsWith(urlPrefix));
    if (t) return t;
    await sleep(100);
  }
  throw new Error('タブが見つかりません: ' + urlPrefix);
}

async function waitPageLoaded(cdp, urlPrefix) {
  let pageT;
  for (let i = 0; i < 40 && !pageT; i++) {
    const { targetInfos } = await cdp.send('Target.getTargets', { filter: [{}] });
    pageT = targetInfos.find((x) => x.type === 'page' && x.url.startsWith(urlPrefix));
    if (!pageT) await sleep(100);
  }
  if (!pageT) throw new Error('ページが見つかりません: ' + urlPrefix);
  const att = await cdp.send('Target.attachToTarget', { targetId: pageT.targetId, flatten: true });
  await cdp.send('Runtime.enable', {}, att.sessionId);
  await waitFor(cdp, att.sessionId, `document.readyState === 'complete'`);
  return { targetId: pageT.targetId, sessionId: att.sessionId };
}

try {
  const cdp = new PipeCDP(chrome);
  const loaded = await cdp.send('Extensions.loadUnpacked', { path: root });
  const extId = loaded.id;
  check('拡張機能が読み込まれた', !!extId, extId);

  let swReady = false;
  for (let i = 0; i < 40 && !swReady; i++) {
    const { targetInfos } = await cdp.send('Target.getTargets', { filter: [{}] });
    swReady = targetInfos.some((t) =>
      t.type === 'service_worker' && t.url === `chrome-extension://${extId}/background.js`
    );
    if (!swReady) await sleep(100);
  }
  await sleep(300);

  const pageA = await waitPageLoaded(cdp, `http://127.0.0.1:${port1}/form-a`);
  const tabA = await findTabTarget(cdp, `http://127.0.0.1:${port1}/form-a`);

  /* 1. アイコンクリックでサイドパネルを開く */
  await cdp.send('Extensions.triggerAction', { id: extId, targetId: tabA.targetId });
  let panelTarget;
  for (let i = 0; i < 40 && !panelTarget; i++) {
    const { targetInfos } = await cdp.send('Target.getTargets', { filter: [{}] });
    panelTarget = targetInfos.find((t) => t.url === `chrome-extension://${extId}/sidepanel.html`);
    if (!panelTarget) await sleep(100);
  }
  check('アイコンクリックで sidepanel.html が開いた (Issue #1)', !!panelTarget);
  const panelAtt = await cdp.send('Target.attachToTarget', { targetId: panelTarget.targetId, flatten: true });
  const psid = panelAtt.sessionId;
  await cdp.send('Runtime.enable', {}, psid);
  await waitFor(cdp, psid, `typeof detectFields === 'function' && !!document.getElementById('dataInput')`);

  /* 2. 表データ貼り付け → 検出（tabs 権限なし）→ 備考を「入力しない」 → 入力 */
  const tsv1 = '氏名\t備考\t地域\t支払方法\n山田太郎\t入れないメモ\t京都\tカード';
  await cdp.evaluate(`(async () => {
    document.getElementById('dataInput').value = ${JSON.stringify(tsv1)};
    await parseData();
    await detectFields();
  })()`, psid);
  const detect1 = await cdp.evaluate(`document.getElementById('detectInfo').textContent`, psid);
  check('アイコン直後に tabs 権限なしで項目検出が成功 (Issue #1)', detect1.includes('4項目を検出しました'), detect1);

  await cdp.evaluate(`(async () => {
    const memoSel = document.querySelector('select[data-header="備考"]');
    memoSel.value = '';
    memoSel.dispatchEvent(new Event('change', { bubbles: true }));
    await fillCurrentRow();
  })()`, psid);
  const vals1 = await cdp.evaluate(`({
    name: document.getElementById('f-name').value,
    memo: document.getElementById('f-memo').value,
    city: document.getElementById('f-city').value,
    pay: (document.querySelector('input[name="pay"]:checked')||{}).value || ''
  })`, pageA.sessionId);
  check('サイドパネル経由の1行入力が成功し、除外列は未入力・京都は京都府を選択 (#1/#3/#5)',
    vals1.name === '山田太郎' && vals1.memo === '' && vals1.city === 'kyoto' && vals1.pay === 'card',
    JSON.stringify(vals1));
  const delBtnEnabled = await cdp.evaluate(`!document.getElementById('deleteTemplateBtn').disabled`, psid);
  check('保存後にテンプレート削除ボタンが有効化される (Issue #15)', delBtnEnabled);

  /* 3. ページリロード→再検出で「入力しない」維持 & 新しい表貼り直しでも維持 */
  await cdp.send('Page.enable', {}, pageA.sessionId);
  await cdp.send('Page.reload', {}, pageA.sessionId);
  await sleep(300);
  await waitFor(cdp, pageA.sessionId, `document.readyState === 'complete'`);
  await cdp.evaluate(`detectFields()`, psid);
  const memoMapAfterReload = await cdp.evaluate(`document.querySelector('select[data-header="備考"]').value`, psid);
  check('再検出後も「備考」が「入力しない」のまま維持される (Issue #3)', memoMapAfterReload === '', memoMapAfterReload);

  const tsv2 = '氏名\t備考\t地域\t支払方法\n佐藤花子\tやっぱり入れない\t東京\t銀行振込';
  await cdp.evaluate(`(async () => {
    document.getElementById('dataInput').value = ${JSON.stringify(tsv2)};
    await parseData();
  })()`, psid);
  const memoMapAfterPaste = await cdp.evaluate(`document.querySelector('select[data-header="備考"]').value`, psid);
  check('新しい表を貼り直してもテンプレートの除外設定が維持される (Issue #4)', memoMapAfterPaste === '', memoMapAfterPaste);

  /* 4. 空セルのスキップ vs clearEmptyChk で消去 (Issue #10) */
  // 全セル空の行は parseTable がデータ行から落とすため、除外列(備考)にだけ値を入れる
  const tsvEmpty = '氏名\t備考\t地域\t支払方法\n\tダミー\t\t';
  await cdp.evaluate(`(async () => {
    document.getElementById('f-name').value = '残る値';
    document.getElementById('f-city').value = 'tokyo';
  })()`, pageA.sessionId);
  await cdp.evaluate(`(async () => {
    document.getElementById('dataInput').value = ${JSON.stringify(tsvEmpty)};
    await parseData();
    document.getElementById('clearEmptyChk').checked = false;
    await fillCurrentRow();
  })()`, psid);
  const skipState = await cdp.evaluate(`({
    name: document.getElementById('f-name').value,
    city: document.getElementById('f-city').value,
  })`, pageA.sessionId);
  const skipText = await cdp.evaluate(`document.getElementById('resultList').textContent`, psid);
  check('空セルは既定で変更せず「空のため変更なし」を表示 (Issue #10)',
    skipState.name === '残る値' && skipState.city === 'tokyo' && skipText.includes('空のため変更なし'),
    JSON.stringify({ skipState, skipText }));

  await cdp.evaluate(`(async () => {
    document.getElementById('clearEmptyChk').checked = true;
    await fillCurrentRow();
  })()`, psid);
  const clearState = await cdp.evaluate(`({
    name: document.getElementById('f-name').value,
    city: document.getElementById('f-city').value,
  })`, pageA.sessionId);
  check('clearEmptyChk ON でテキスト・select ともに消去される (Issue #10)',
    clearState.name === '' && clearState.city === '', JSON.stringify(clearState));

  /* 5. ラジオの no_option と not_found コード区別 (Issue #13) */
  const radioCodes = await cdp.evaluate(`(async () => {
    const res = await executeInTab(state.currentTab.id, async function () {
      const fs = window.TenkiFillPage.collectFields();
      const radio = fs.find(f => f.kind === 'radio');
      const rNoOpt = await window.TenkiFillPage.fillFields([{ key: radio.key, kind: 'radio', type: 'radio', value: '存在しない支払' }]);
      document.querySelectorAll('input[name="pay"]').forEach(el => el.remove());
      const rNotFound = await window.TenkiFillPage.fillFields([{ key: radio.key, kind: 'radio', type: 'radio', value: 'カード' }]);
      return { noOpt: rNoOpt[0], notFound: rNotFound[0] };
    });
    return res[0].result;
  })()`, psid);
  check('radio の選択肢不一致は no_option、要素消失は not_found を返す (Issue #13)',
    radioCodes.noOpt.code === 'no_option' && radioCodes.notFound.code === 'not_found',
    JSON.stringify(radioCodes));

  /* 6. 同一ホスト別パス (/form-b) は別テンプレートとして独立 (Issue #4) */
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port1}/form-b` }, pageA.sessionId);
  await sleep(300);
  await waitFor(cdp, pageA.sessionId, `document.getElementById('f-extra') !== null`);
  await cdp.evaluate(`(async () => {
    document.getElementById('dataInput').value = ${JSON.stringify(tsv1)};
    await parseData();
    await detectFields();
  })()`, psid);
  const memoMapFormB = await cdp.evaluate(`document.querySelector('select[data-header="備考"]').value`, psid);
  check('同一ホストの別パス /form-b は /form-a の除外テンプレートに上書きされない (Issue #4)',
    memoMapFormB !== '', memoMapFormB);

  /* 7. /form-a に戻り、テンプレート削除ボタンで削除できる (Issue #15) */
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port1}/form-a` }, pageA.sessionId);
  await sleep(300);
  await waitFor(cdp, pageA.sessionId, `document.getElementById('f-memo') !== null`);
  await cdp.evaluate(`(async () => {
    await detectFields();
    await deleteTemplate();
    await detectFields();
  })()`, psid);
  const afterDel = await cdp.evaluate(`({
    memoVal: document.querySelector('select[data-header="備考"]').value,
    delDisabled: document.getElementById('deleteTemplateBtn').disabled,
  })`, psid);
  check('テンプレート削除後は再検出で自動マッチに戻りボタンが無効になる (Issue #15)',
    afterDel.memoVal !== '' && afterDel.delDisabled === true, JSON.stringify(afterDel));

  /* 7.5. 番号だけが違うパスでは同じ対応付けを適用し、そこからも削除できる (Issue #4) */
  const openOrder = async (n) => {
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port1}/orders/${n}/edit` }, pageA.sessionId);
    await sleep(300);
    await waitFor(cdp, pageA.sessionId, `location.pathname === '/orders/${n}/edit' && document.getElementById('f-memo') !== null`);
    await cdp.evaluate(`detectFields()`, psid);
  };
  await openOrder(123);
  await cdp.evaluate(`(async () => {
    const memoSel = document.querySelector('select[data-header="備考"]');
    memoSel.value = '';
    memoSel.dispatchEvent(new Event('change', { bubbles: true }));
    await saveTemplate();
  })()`, psid);
  await openOrder(124);
  const orderState = `({
    memoVal: document.querySelector('select[data-header="備考"]').value,
    delDisabled: document.getElementById('deleteTemplateBtn').disabled,
  })`;
  const similar = await cdp.evaluate(orderState, psid);
  check('番号だけが違うパスでも保存した対応付けを適用する (Issue #4)',
    similar.memoVal === '' && similar.delDisabled === false, JSON.stringify(similar));
  const orderKeys = await cdp.evaluate(`(async () => {
    await saveTemplate();
    return Object.keys(await loadTemplates()).filter(k => k.includes('/orders/'));
  })()`, psid);
  check('番号違いのパスで保存すると同じテンプレートを更新する (Issue #4)',
    orderKeys.length === 1 && orderKeys[0].endsWith('/orders/123/edit'), JSON.stringify(orderKeys));
  await cdp.evaluate(`(async () => { await deleteTemplate(); await detectFields(); })()`, psid);
  const similarDel = await cdp.evaluate(orderState, psid);
  check('番号違いのパスから適用中のテンプレートを削除できる (Issue #4/#15)',
    similarDel.memoVal !== '' && similarDel.delDisabled === true, JSON.stringify(similarDel));

  /* 8. 別オリジンのタブに切り替え → アイコン押し直しで表を保持したまま検出 (Issue #1) */
  const createdOther = await cdp.send('Target.createTarget', { url: `http://127.0.0.1:${port2}/other` });
  const pageOther = await waitPageLoaded(cdp, `http://127.0.0.1:${port2}/other`);
  const tabOther = await findTabTarget(cdp, `http://127.0.0.1:${port2}/other`);
  await cdp.send('Target.activateTarget', { targetId: createdOther.targetId });
  await sleep(200);
  await cdp.evaluate(`detectFields()`, psid);
  const deniedInfo = await cdp.evaluate(`document.getElementById('detectInfo').textContent`, psid);
  check('別タブでアイコンを押す前は権限エラー案内が出る (Issue #1)',
    deniedInfo.includes('対象のタブで TenkiFill のアイコンを押してください'), deniedInfo);

  await cdp.send('Extensions.triggerAction', { id: extId, targetId: tabOther.targetId });
  await sleep(300);
  const keptAndDetected = await cdp.evaluate(`(async () => {
    const kept = document.getElementById('dataInput').value;
    await detectFields();
    return { kept, detectInfo: document.getElementById('detectInfo').textContent };
  })()`, psid);
  check('別タブでアイコンを押し直すと表を保持したまま検出成功 (Issue #1)',
    keptAndDetected.kept === tsv1 && keptAndDetected.detectInfo.includes('4項目を検出しました'),
    JSON.stringify(keptAndDetected));
  await cdp.send('Target.closeTarget', { targetId: createdOther.targetId });

  /* 9. React 19.3.1 制御コンポーネント入力 & 遅延差し戻し検知 (Issues #2, #9, #13) */
  await cdp.send('Target.activateTarget', { targetId: pageA.targetId });
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port1}/react-form` }, pageA.sessionId);
  await sleep(300);
  await waitFor(cdp, pageA.sessionId, `!!document.getElementById('react-state')`);
  await cdp.send('Extensions.triggerAction', { id: extId, targetId: tabA.targetId });
  await sleep(200);

  const reactTsv = [
    '氏名\tプラン\t備考\t同意\t配信希望\t支払方法\t差し戻し欄',
    '鈴木一郎\tプロ\tReactテスト\tはい\tいいえ\tカード\t一時変更',
  ].join('\n');
  await cdp.evaluate(`(async () => {
    document.getElementById('clearEmptyChk').checked = false;
    document.getElementById('dataInput').value = ${JSON.stringify(reactTsv)};
    await parseData();
    await detectFields();
    await fillCurrentRow();
  })()`, psid);
  const reactState = JSON.parse(await cdp.evaluate(`document.getElementById('react-state').textContent`, pageA.sessionId));
  const reactResultText = await cdp.evaluate(`document.getElementById('resultList').textContent`, psid);
  check('React 19.3.1 制御コンポーネント全項目の state が更新された (#2)',
    reactState.name === '鈴木一郎' &&
    reactState.plan === 'pro' &&
    reactState.memo === 'Reactテスト' &&
    reactState.agree === true &&
    reactState.optOut === false &&
    reactState.pay === 'card',
    JSON.stringify(reactState));
  check('React 19.3.1 で遅延差し戻しされた欄が失敗(✗)と判定された (#9)',
    reactState.reverted === '初期値' && reactResultText.includes('✗ 差し戻し欄'),
    JSON.stringify({ reactState, reactResultText }));
} finally {
  chrome.kill('SIGKILL');
  await new Promise((r) => chrome.once('exit', r));
  await sleep(50);
  server1.close();
  server2.close();
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
}

console.log(`\nsidepanel-e2e: ${passed} passed, ${failures} failed.`);
if (failures > 0) process.exit(1);
