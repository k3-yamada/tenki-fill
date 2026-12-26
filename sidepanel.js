'use strict';
/* TenkiFill サイドパネル UI ロジック */

var state = {
  headers: [],
  rows: [],           // lib.parseTable の rows (ヘッダー名キー + __values)
  fields: [],          // 検出したフォーム項目
  currentTab: null,    // { id, url, host, path, templateKey }
  mapping: {},         // header -> fieldKey | null
  mappingDirty: false, // 利用者が対応付けを手動変更したか
  matchGen: 0,         // 非同期テンプレート適用の世代カウンタ
  hasSavedTemplate: false
};

var els = {};
['dataInput', 'parseBtn', 'parseInfo', 'rowSelect', 'rowPreview', 'detectBtn',
 'detectInfo', 'mappingArea', 'saveTemplateBtn', 'deleteTemplateBtn', 'templateInfo', 'fillBtn',
 'nextRowBtn', 'clearEmptyChk', 'resultList'].forEach(function (id) { els[id] = document.getElementById(id); });

/* ---------- 表の解析 ---------- */

function parseData() {
  var text = els.dataInput.value;
  if (!text.trim()) {
    state.headers = []; state.rows = [];
    state.mappingDirty = false;
    els.parseInfo.textContent = 'データが空です';
    renderRows();
    return rematchWithTemplate();
  }
  var parsed = TenkiFill.parseTable(text);
  state.headers = parsed.headers;
  state.rows = parsed.rows;
  state.mappingDirty = false;
  els.parseInfo.textContent = state.rows.length === 0
    ? 'ヘッダーのみのデータです (データ行がありません)'
    : state.headers.length + '列 × ' + state.rows.length + '行を読み取りました';
  renderRows();
  return rematchWithTemplate();
}

function renderRows() {
  els.rowSelect.innerHTML = '';
  state.rows.forEach(function (row, i) {
    var opt = document.createElement('option');
    opt.value = String(i);
    var first = row.__values.length > 0 ? row.__values[0] : '';
    opt.textContent = (i + 1) + '行目: ' + first;
    els.rowSelect.appendChild(opt);
  });
  updatePreview();
  updateButtons();
}

function selectedRow() {
  var i = parseInt(els.rowSelect.value || '0', 10);
  return state.rows[i] || null;
}

function updatePreview() {
  var row = selectedRow();
  if (!row) { els.rowPreview.textContent = ''; return; }
  els.rowPreview.textContent = state.headers.map(function (h) {
    return h + ': ' + (row[h] || '');
  }).join('\n');
  renderMappingValues();
}

function updateButtons() {
  var ready = state.rows.length > 0 && state.fields.length > 0;
  els.fillBtn.disabled = !ready;
  els.nextRowBtn.disabled = state.rows.length === 0;
  els.saveTemplateBtn.disabled = state.headers.length === 0 || state.fields.length === 0;
  if (els.deleteTemplateBtn) els.deleteTemplateBtn.disabled = !state.hasSavedTemplate;
}

/* ---------- フォーム検出 ---------- */

function getActiveTab() {
  return chrome.tabs.query({ active: true, currentWindow: true }).then(function (tabs) {
    if (!tabs || tabs.length === 0) throw new Error('アクティブなタブが取得できません');
    var tab = tabs[0];
    var host = '';
    var path = '';
    var templateKey = '';
    try {
      var u = new URL(tab.url);
      host = u.hostname;
      path = u.pathname || '/';
      templateKey = host ? (host + path) : '';
    } catch (e) { /* chrome:// 等 */ }
    state.currentTab = { id: tab.id, url: tab.url || '', host: host, path: path, templateKey: templateKey };
    return state.currentTab;
  });
}

function isAccessDeniedError(err) {
  var msg = err && err.message ? err.message : String(err || '');
  return /Cannot access contents of url|Extension manifest must request permission|Missing host permission|chrome:\/\/|chrome-extension:\/\/|edge:\/\/|extensions gallery/i.test(msg);
}

function formatAccessError(err) {
  var msg = err && err.message ? err.message : String(err || '');
  if (/Cannot access contents of url|Extension manifest must request permission|Missing host permission/i.test(msg)) {
    return 'このタブへのアクセス権がありません。対象のタブで TenkiFill のアイコンを押してください。';
  }
  if (/chrome:\/\/|chrome-extension:\/\/|edge:\/\/|extensions gallery/i.test(msg)) {
    return 'ブラウザの設定ページやウェブストアでは動作しません（通常のWebフォームを開いてください）。';
  }
  return msg + '（対象のタブで TenkiFill のアイコンを押し直してください）';
}

function executeInTab(tabId, func, args) {
  return chrome.scripting.executeScript({
    target: { tabId: tabId },
    files: ['lib.js', 'page.js']
  }).then(function () {
    var spec = { target: { tabId: tabId }, func: func };
    if (args) spec.args = args;
    return chrome.scripting.executeScript(spec);
  });
}

function detectFields() {
  els.detectInfo.textContent = '検出中…';
  return getActiveTab().then(function (tab) {
    return executeInTab(tab.id, function () {
      return window.TenkiFillPage.collectFields();
    });
  }).then(function (results) {
    var fields = (results && results[0] && results[0].result) || [];
    state.fields = fields;
    state.mappingDirty = false;
    els.detectInfo.textContent = fields.length + '項目を検出しました' +
      (state.currentTab && state.currentTab.host ? ' (' + state.currentTab.host + ')' : '');
    return rematchWithTemplate();
  }).catch(function (err) {
    state.fields = [];
    state.hasSavedTemplate = false;
    els.detectInfo.textContent = '検出できませんでした: ' + formatAccessError(err);
    renderMapping(); updateButtons();
  });
}

function rematchWithTemplate() {
  var gen = ++state.matchGen;
  var tab = state.currentTab;
  var key = tab ? (tab.templateKey || tab.host) : '';
  if (state.headers.length === 0 || state.fields.length === 0) {
    state.mapping = {};
    state.headers.forEach(function (h) { state.mapping[h] = null; });
    renderMapping();
    if (!key) {
      state.hasSavedTemplate = false;
      updateButtons();
      return Promise.resolve();
    }
    return loadTemplates().then(function (templates) {
      if (gen !== state.matchGen) return;
      state.hasSavedTemplate = !!findSavedTemplate(templates, tab);
      updateButtons();
    }).catch(function () {
      if (gen !== state.matchGen) return;
      state.hasSavedTemplate = false;
      updateButtons();
    });
  }
  if (!key) {
    state.hasSavedTemplate = false;
    state.mapping = TenkiFill.autoMatch(state.headers, state.fields);
    renderMapping();
    updateButtons();
    return Promise.resolve();
  }
  return loadTemplates().then(function (templates) {
    if (gen !== state.matchGen) return;
    var saved = findSavedTemplate(templates, tab);
    state.hasSavedTemplate = !!saved;
    var matched = TenkiFill.matchWithTemplate(state.headers, state.fields, saved);
    state.mapping = matched.mapping;
    if (saved && matched.appliedCount > 0) {
      els.templateInfo.textContent = key + ' の保存済みテンプレートを適用しました (' + matched.appliedCount + '件)';
    }
    renderMapping();
    updateButtons();
  }).catch(function () {
    if (gen !== state.matchGen) return;
    state.hasSavedTemplate = false;
    state.mapping = TenkiFill.autoMatch(state.headers, state.fields);
    renderMapping();
    updateButtons();
  });
}

/* ---------- マッピング UI ---------- */

function fieldOptionLabel(f) {
  var base = f.label || f.name || f.id || '(名称不明)';
  var kind = f.kind === 'text' ? f.type : f.kind;
  return base + ' [' + kind + ']';
}

function renderMapping() {
  els.mappingArea.innerHTML = '';
  if (state.headers.length === 0 || state.fields.length === 0) {
    if (state.headers.length > 0 && state.fields.length === 0) {
      els.mappingArea.textContent = 'フォーム項目が未検出です。「フォームの項目を検出」を押してください。';
    }
    renderMappingValues();
    return;
  }
  var table = document.createElement('table');
  table.className = 'mapping';
  var thead = document.createElement('tr');
  thead.innerHTML = '<th>表の列</th><th>入力先の項目</th>';
  table.appendChild(thead);
  state.headers.forEach(function (h) {
    var tr = document.createElement('tr');
    var tdH = document.createElement('td');
    tdH.className = 'hdr';
    tdH.textContent = h;
    var valDiv = document.createElement('div');
    valDiv.className = 'val';
    valDiv.setAttribute('data-val-for', h);
    tdH.appendChild(valDiv);
    var tdS = document.createElement('td');
    var sel = document.createElement('select');
    sel.setAttribute('data-header', h);
    var none = document.createElement('option');
    none.value = ''; none.textContent = '（入力しない）';
    sel.appendChild(none);
    state.fields.forEach(function (f) {
      var o = document.createElement('option');
      o.value = f.key; o.textContent = fieldOptionLabel(f);
      sel.appendChild(o);
    });
    sel.value = state.mapping[h] || '';
    sel.addEventListener('change', function () {
      state.mapping[h] = sel.value || null;
      state.mappingDirty = true;
    });
    tdS.appendChild(sel);
    tr.appendChild(tdH); tr.appendChild(tdS);
    table.appendChild(tr);
  });
  els.mappingArea.appendChild(table);
  renderMappingValues();
}

function renderMappingValues() {
  var row = selectedRow();
  document.querySelectorAll('[data-val-for]').forEach(function (node) {
    var h = node.getAttribute('data-val-for');
    node.textContent = row ? '値: ' + (row[h] || '') : '';
  });
}

/* ---------- テンプレート保存 / 適用 ---------- */

var TEMPLATES_KEY = 'tenkifill.templates';

function loadTemplates() {
  return chrome.storage.local.get(TEMPLATES_KEY).then(function (obj) {
    return obj[TEMPLATES_KEY] || {};
  });
}

function findSavedTemplate(templates, tab) {
  if (!templates || !tab) return null;
  if (tab.templateKey && Object.prototype.hasOwnProperty.call(templates, tab.templateKey)) {
    return templates[tab.templateKey];
  }
  // v0.1.2 互換: ホスト名のみをキーにしていた保存データを読み込む
  if (tab.host && Object.prototype.hasOwnProperty.call(templates, tab.host)) {
    return templates[tab.host];
  }
  return null;
}

function saveTemplate() {
  if (!state.currentTab || !state.currentTab.host) {
    els.templateInfo.textContent = 'ホスト名が取得できないページでは保存できません';
    return Promise.resolve();
  }
  if (state.headers.length === 0 || state.fields.length === 0) {
    els.templateInfo.textContent = '表とフォーム項目がそろってから保存してください';
    return Promise.resolve();
  }
  var key = state.currentTab.templateKey || state.currentTab.host;
  return loadTemplates().then(function (templates) {
    var existing = templates[key];
    var saved = (existing && typeof existing === 'object') ? Object.assign({}, existing) : {};
    state.headers.forEach(function (h) {
      var fieldKey = state.mapping[h];
      if (!fieldKey) {
        saved[h] = null; // 「入力しない」指定も保存する
        return;
      }
      var f = state.fields.filter(function (x) { return x.key === fieldKey; })[0];
      if (f) saved[h] = TenkiFill.fieldSignature(f);
    });
    templates[key] = saved;
    var obj = {}; obj[TEMPLATES_KEY] = templates;
    return chrome.storage.local.set(obj);
  }).then(function () {
    state.mappingDirty = false;
    state.hasSavedTemplate = true;
    updateButtons();
    els.templateInfo.textContent = key + ' のテンプレートを保存しました';
  }).catch(function (err) {
    els.templateInfo.textContent = '保存に失敗しました: ' + err.message;
  });
}

function deleteTemplate() {
  if (!state.currentTab || !state.currentTab.host) {
    els.templateInfo.textContent = 'ホスト名が取得できないページでは削除できません';
    return Promise.resolve();
  }
  var tab = state.currentTab;
  var key = tab.templateKey || tab.host;
  return loadTemplates().then(function (templates) {
    var deleted = false;
    if (tab.templateKey && Object.prototype.hasOwnProperty.call(templates, tab.templateKey)) {
      delete templates[tab.templateKey];
      deleted = true;
    } else if (tab.host && Object.prototype.hasOwnProperty.call(templates, tab.host)) {
      delete templates[tab.host];
      deleted = true;
    }
    if (!deleted) {
      state.hasSavedTemplate = false;
      updateButtons();
      els.templateInfo.textContent = key + ' に保存されたテンプレートはありません';
      return undefined;
    }
    var obj = {}; obj[TEMPLATES_KEY] = templates;
    return chrome.storage.local.set(obj).then(function () {
      state.hasSavedTemplate = !!findSavedTemplate(templates, tab);
      updateButtons();
      els.templateInfo.textContent = key + ' のテンプレートを削除しました';
    });
  }).catch(function (err) {
    els.templateInfo.textContent = '削除に失敗しました: ' + err.message;
  });
}

/* ---------- 入力実行 ---------- */

function fillCurrentRow() {
  var row = selectedRow();
  if (!row || !state.currentTab) return Promise.resolve();
  var assignments = [];
  state.headers.forEach(function (h) {
    var key = state.mapping[h];
    if (!key) return;
    var f = state.fields.filter(function (x) { return x.key === key; })[0];
    if (!f) return;
    assignments.push({ key: f.key, kind: f.kind, type: f.type, value: row[h] || '', header: h, label: f.label || f.name || f.id || '' });
  });
  if (assignments.length === 0) {
    renderResults([{ header: '', label: '', ok: false, code: 'no_mapping', reason: '対応付けされた列がありません' }]);
    return Promise.resolve();
  }
  var payload = assignments.map(function (a) {
    return { key: a.key, kind: a.kind, type: a.type, value: a.value };
  });
  var options = { clearEmpty: !!(els.clearEmptyChk && els.clearEmptyChk.checked) };
  return executeInTab(state.currentTab.id, function (p, o) {
    return window.TenkiFillPage.fillFields(p, o);
  }, [payload, options]).then(function (results) {
    var res = (results && results[0] && results[0].result) || [];
    var byKey = {};
    res.forEach(function (r) { byKey[r.key] = r; });
    renderResults(assignments.map(function (a) {
      var r = byKey[a.key] || { ok: false, code: 'unknown', reason: '結果が返りませんでした' };
      return {
        header: a.header,
        label: a.label,
        ok: r.ok,
        skipped: !!r.skipped,
        code: r.code || (r.ok ? (r.skipped ? 'empty_skipped' : 'ok') : 'unknown'),
        reason: r.reason || ''
      };
    }));
    // 利用者が対応付けを変更した場合だけ自動保存する
    if (state.mappingDirty) {
      return saveTemplate();
    }
    return undefined;
  }).catch(function (err) {
    renderResults([{
      header: '',
      label: '',
      ok: false,
      code: isAccessDeniedError(err) ? 'permission_denied' : 'unknown',
      reason: '入力に失敗しました: ' + formatAccessError(err)
    }]);
  });
}

function renderResults(list) {
  els.resultList.innerHTML = '';
  list.forEach(function (r) {
    var li = document.createElement('li');
    var name = r.header ? (r.header + ' → ' + r.label) : '全体';
    var text;
    if (r.skipped) {
      li.className = 'skip';
      text = '— ' + name + ': ' + (r.reason || '空のため変更なし');
    } else {
      li.className = r.ok ? 'ok' : 'ng';
      text = (r.ok ? '✓ ' : '✗ ') + name;
      if (!r.ok && r.reason) {
        text += ': ' + r.reason + ' → ' + TenkiFill.adviseFailure(r.code);
      }
    }
    li.textContent = text;
    els.resultList.appendChild(li);
  });
}

function loadSampleTable() {
  els.dataInput.value = TenkiFill.SAMPLE_TSV;
  parseData();
}

/* ---------- イベント ---------- */

els.parseBtn.addEventListener('click', parseData);
document.getElementById('sampleLoadBtn').addEventListener('click', loadSampleTable);
els.dataInput.addEventListener('input', parseData);
els.rowSelect.addEventListener('change', updatePreview);
els.detectBtn.addEventListener('click', detectFields);
els.saveTemplateBtn.addEventListener('click', saveTemplate);
if (els.deleteTemplateBtn) els.deleteTemplateBtn.addEventListener('click', deleteTemplate);
els.fillBtn.addEventListener('click', fillCurrentRow);
els.nextRowBtn.addEventListener('click', function () {
  var i = parseInt(els.rowSelect.value || '0', 10);
  if (i + 1 < state.rows.length) {
    els.rowSelect.value = String(i + 1);
    updatePreview();
  }
});

updateButtons();
