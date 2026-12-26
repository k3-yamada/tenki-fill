/**
 * TenkiFill - ページ側ロジック
 * 対象ページへ lib.js -> page.js の順で chrome.scripting.executeScript({ files }) により
 * 投入し、window.TenkiFill の変換ロジックを共有する（重複実装を避ける）。
 * ブラウザでは window.TenkiFillPage、Node では module.exports。
 */
(function (global) {
  'use strict';
  var TF = global.TenkiFill || (typeof require === 'function' ? require('./lib.js') : null);

  /**
   * アクティブタブの入力項目を収集する (ページ側で実行される)。
   * 各要素に data-tenkifill-idx 属性を付け、後で fillFields が再特定できるようにする。
   * radio は name グループを1項目にまとめる。
   * 戻り値: [{ key, kind, type, label, name, id, placeholder, options }]
   *   kind: text | textarea | select | checkbox | radio | contenteditable
   *   key: data-tenkifill-idx の値 (radio グループはカンマ区切り)
   */
  function collectFields() {
    function cleanText(t) {
      return String(t == null ? '' : t).replace(/\s+/g, ' ').trim();
    }
    function isBadgeOnly(txt) {
      var cleaned = cleanText(txt)
        .normalize('NFKC')
        .toLowerCase()
        .replace(/[\s　*()（）\[\]{}｛｝【】<>＜＞*＊※・:：\-―_＿/／!！]+/g, '');
      if (!cleaned) return true;
      var badges = ['必須', '任意', 'required', 'optional', '必須項目', '任意項目'];
      return badges.indexOf(cleaned) >= 0;
    }
    function extractLabelText(node) {
      if (!node) return '';
      if (node.cloneNode) {
        var clone = node.cloneNode(true);
        Array.prototype.forEach.call(
          clone.querySelectorAll('input, textarea, select, button, [contenteditable], script, style'),
          function (child) { if (child.parentNode) child.parentNode.removeChild(child); }
        );
        return cleanText(clone.textContent);
      }
      return cleanText(node.innerText || node.textContent);
    }
    function isVisible(el) {
      if (!el) return false;
      if (typeof el.checkVisibility === 'function') {
        return el.checkVisibility({ checkVisibilityCSS: true });
      }
      var cur = el;
      while (cur && cur.nodeType === 1) {
        if (cur.hidden) return false;
        var st = window.getComputedStyle ? window.getComputedStyle(cur) : null;
        if (st && (st.display === 'none' || st.visibility === 'hidden' || st.visibility === 'collapse')) {
          return false;
        }
        cur = cur.parentElement;
      }
      return true;
    }
    // 独自デザインのチェックボックス/ラジオは input を隠して label だけを見せるため、label の表示も見る
    function isUserVisible(el) {
      if (isVisible(el)) return true;
      if (el.type !== 'checkbox' && el.type !== 'radio') return false;
      return Array.prototype.some.call(el.labels || [], isVisible);
    }
    function inferLabel(el) {
      var i, txt;
      // 1. <label for> / 祖先 label (select 等を囲む場合に選択肢文字を混ぜない)
      if (el.labels && el.labels.length > 0) {
        for (i = 0; i < el.labels.length; i++) {
          txt = extractLabelText(el.labels[i]);
          if (txt && !isBadgeOnly(txt)) return txt;
        }
      }
      var ancLabel = el.closest ? el.closest('label') : null;
      if (ancLabel) {
        txt = extractLabelText(ancLabel);
        if (txt && !isBadgeOnly(txt)) return txt;
      }
      // 2. aria-label / aria-labelledby
      var aria = el.getAttribute && el.getAttribute('aria-label');
      if (aria && cleanText(aria) && !isBadgeOnly(aria)) return cleanText(aria);
      var labelledby = el.getAttribute && el.getAttribute('aria-labelledby');
      if (labelledby) {
        var parts = [];
        labelledby.split(/\s+/).forEach(function (id) {
          var n = document.getElementById(id);
          if (n) {
            var nt = cleanText(n.innerText || n.textContent);
            if (nt && !isBadgeOnly(nt)) parts.push(nt);
          }
        });
        if (parts.join(' ')) return parts.join(' ');
      }
      // 3. placeholder
      if (el.placeholder && cleanText(el.placeholder) && !isBadgeOnly(el.placeholder)) {
        return cleanText(el.placeholder);
      }
      // 4. 近傍テキスト: 直前の兄弟要素 (必須/任意バッジはスキップ)
      var sib = el.previousElementSibling;
      while (sib) {
        if (sib.querySelector && sib.querySelector('input,textarea,select,[contenteditable]')) break;
        txt = cleanText(sib.innerText || sib.textContent);
        if (txt && txt.length <= 60 && !isBadgeOnly(txt)) return txt;
        sib = sib.previousElementSibling;
      }
      var parent = el.parentElement;
      var stopBranch = el;
      for (i = 0; i < 3 && parent; i++) {
        var pTag = parent.tagName ? parent.tagName.toLowerCase() : '';
        if (pTag === 'form' || pTag === 'body' || pTag === 'html') break;
        var beforeParts = [];
        var nodes = parent.childNodes;
        for (var k = 0; k < nodes.length; k++) {
          if (nodes[k] === stopBranch) break;
          var piece = '';
          if (nodes[k].nodeType === 3) {
            piece = cleanText(nodes[k].textContent);
          } else if (nodes[k].nodeType === 1 && !(nodes[k].querySelector && nodes[k].querySelector('input,textarea,select,[contenteditable]'))) {
            piece = cleanText(nodes[k].innerText || nodes[k].textContent);
          }
          if (piece && !isBadgeOnly(piece)) beforeParts.push(piece);
        }
        txt = cleanText(beforeParts.join(' '));
        if (txt && txt.length <= 60 && !isBadgeOnly(txt)) return txt;
        stopBranch = parent;
        parent = parent.parentElement;
      }
      // 4.5. 後方の要素・テキスト (ラベルが入力欄の後ろにある構造)
      var nextSib = el.nextElementSibling;
      while (nextSib) {
        if (nextSib.querySelector && nextSib.querySelector('input,textarea,select,[contenteditable]')) break;
        txt = cleanText(nextSib.innerText || nextSib.textContent);
        if (txt && txt.length <= 60 && !isBadgeOnly(txt)) return txt;
        nextSib = nextSib.nextElementSibling;
      }
      var par2 = el.parentElement;
      if (par2) {
        var after = '';
        var seenEl = false;
        var cn = par2.childNodes;
        for (var q = 0; q < cn.length; q++) {
          if (cn[q] === el) { seenEl = true; continue; }
          if (!seenEl) continue;
          if (cn[q].nodeType === 3) {
            after += cn[q].textContent;
          } else if (cn[q].nodeType === 1) {
            if (cn[q].querySelector && cn[q].querySelector('input,textarea,select,[contenteditable]')) break;
            after += ' ' + (cn[q].innerText || cn[q].textContent || '');
          }
          if (cleanText(after) && !isBadgeOnly(after)) break;
        }
        txt = cleanText(after);
        if (txt && txt.length <= 60 && !isBadgeOnly(txt)) return txt;
      }
      // 5. name / id
      return el.name || el.id || '';
    }
    function findLCA(els) {
      if (!els || els.length === 0) return null;
      var lca = els[0].parentElement;
      while (lca) {
        var allInside = true;
        for (var i = 1; i < els.length; i++) {
          if (!lca.contains(els[i])) { allInside = false; break; }
        }
        if (allInside) return lca;
        lca = lca.parentElement;
      }
      return els[0].parentElement;
    }
    function inferRadioGroupLabel(groupEls) {
      var r0 = groupEls[0];
      var fs = r0.closest ? r0.closest('fieldset') : null;
      if (fs) {
        var lg = fs.querySelector('legend');
        if (lg) {
          var ltxt = cleanText(lg.innerText || lg.textContent);
          if (ltxt && !isBadgeOnly(ltxt)) return ltxt;
        }
      }
      var rg = r0.closest ? r0.closest('[role="radiogroup"]') : null;
      if (rg) {
        var rAria = rg.getAttribute && rg.getAttribute('aria-label');
        if (rAria && cleanText(rAria) && !isBadgeOnly(rAria)) return cleanText(rAria);
        var rBy = rg.getAttribute && rg.getAttribute('aria-labelledby');
        if (rBy) {
          var rParts = [];
          rBy.split(/\s+/).forEach(function (id) {
            var n = document.getElementById(id);
            if (n) {
              var nt = cleanText(n.innerText || n.textContent);
              if (nt && !isBadgeOnly(nt)) rParts.push(nt);
            }
          });
          if (rParts.join(' ')) return rParts.join(' ');
        }
      }
      // 各選択肢ラベル要素を除外して、グループ外側のテキストを探す
      var optionLabels = [];
      groupEls.forEach(function (re) {
        if (re.labels) {
          Array.prototype.forEach.call(re.labels, function (lb) { optionLabels.push(lb); });
        }
        var anc = re.closest ? re.closest('label') : null;
        if (anc && optionLabels.indexOf(anc) < 0) optionLabels.push(anc);
      });
      var cur = findLCA(groupEls);
      var childBranch = null;
      for (var depth = 0; depth < 4 && cur; depth++) {
        var cTag = cur.tagName ? cur.tagName.toLowerCase() : '';
        if (cTag === 'form' || cTag === 'body' || cTag === 'html') break;
        var stopNode = childBranch;
        if (!stopNode) {
          for (var n = 0; n < cur.childNodes.length; n++) {
            var cand = cur.childNodes[n];
            if (cand === r0 || (cand.contains && cand.contains(r0))) {
              stopNode = cand;
              break;
            }
          }
        }
        if (stopNode) {
          var parts = [];
          for (var m = 0; m < cur.childNodes.length; m++) {
            var nd = cur.childNodes[m];
            if (nd === stopNode) break;
            var piece = '';
            if (nd.nodeType === 3) {
              piece = cleanText(nd.textContent);
            } else if (nd.nodeType === 1 && optionLabels.indexOf(nd) < 0 &&
              !(nd.querySelector && nd.querySelector('input,textarea,select,[contenteditable]'))) {
              piece = cleanText(nd.innerText || nd.textContent);
            }
            if (piece && !isBadgeOnly(piece)) parts.push(piece);
          }
          var joined = cleanText(parts.join(' '));
          if (joined && joined.length <= 60 && !isBadgeOnly(joined)) return joined;
        }
        var prev = cur.previousElementSibling;
        while (prev) {
          if (prev.querySelector && prev.querySelector('input,textarea,select,[contenteditable]')) break;
          if (optionLabels.indexOf(prev) < 0) {
            var pt = cleanText(prev.innerText || prev.textContent);
            if (pt && pt.length <= 60 && !isBadgeOnly(pt)) return pt;
          }
          prev = prev.previousElementSibling;
        }
        childBranch = cur;
        cur = cur.parentElement;
      }
      return r0.name || r0.id || '';
    }

    Array.prototype.forEach.call(document.querySelectorAll('[data-tenkifill-idx]'), function (oldEl) {
      oldEl.removeAttribute('data-tenkifill-idx');
    });
    var selector = 'input, textarea, select, [contenteditable]';
    var all = Array.prototype.slice.call(document.querySelectorAll(selector));
    var SKIP_TYPES = ['hidden', 'submit', 'button', 'reset', 'image', 'file'];
    var fields = [];
    var counter = 0;
    var radioGroups = {};
    var radioGroupList = [];

    all.forEach(function (el) {
      var tag = el.tagName.toLowerCase();
      var isEditable = el.isContentEditable === true;
      if (tag !== 'input' && tag !== 'textarea' && tag !== 'select' && !isEditable) return;
      if (tag === 'input') {
        var t = (el.type || 'text').toLowerCase();
        if (SKIP_TYPES.indexOf(t) >= 0) return;
      }
      var isDisabled = (el.matches && el.matches(':disabled')) || !!el.disabled;
      if (!isEditable && (isDisabled || !!el.readOnly)) return;
      if (!isUserVisible(el)) return;

      var idx = counter++;
      el.setAttribute('data-tenkifill-idx', String(idx));

      if (tag === 'input' && (el.type || '').toLowerCase() === 'radio') {
        var gname = el.name || ('__single_' + idx);
        var optLabel = '';
        if (el.labels && el.labels.length > 0) optLabel = extractLabelText(el.labels[0]);
        if (!optLabel) {
          var nx = el.nextSibling;
          if (nx && nx.nodeType === 3) optLabel = cleanText(nx.textContent);
        }
        if (radioGroups[gname]) {
          var g = radioGroups[gname];
          g.field.key += ',' + idx;
          g.field.options.push({ value: el.value, text: optLabel || el.value });
          g.els.push(el);
          return;
        }
        var groupField = {
          key: String(idx), kind: 'radio', type: 'radio',
          label: '', name: el.name || '', id: el.id || '',
          placeholder: '',
          options: [{ value: el.value, text: optLabel || el.value }]
        };
        var entry = { field: groupField, els: [el] };
        radioGroups[gname] = entry;
        radioGroupList.push(entry);
        fields.push(groupField);
        return;
      }

      var kind;
      if (isEditable) kind = 'contenteditable';
      else if (tag === 'select') kind = 'select';
      else if (tag === 'textarea') kind = 'textarea';
      else if ((el.type || '').toLowerCase() === 'checkbox') kind = 'checkbox';
      else kind = 'text';

      var options = [];
      if (tag === 'select') {
        Array.prototype.forEach.call(el.options, function (o) {
          options.push({ value: o.value, text: cleanText(o.text) });
        });
      }
      fields.push({
        key: String(idx),
        kind: kind,
        type: tag === 'input' ? (el.type || 'text').toLowerCase() : tag,
        label: inferLabel(el),
        name: el.name || '',
        id: el.id || '',
        placeholder: el.placeholder || '',
        options: options
      });
    });
    radioGroupList.forEach(function (entry) {
      entry.field.label = inferRadioGroupLabel(entry.els);
    });
    return fields;
  }

  /**
   * 値をフォームへ入力する (ページ側で実行される)。
   * assignments: [{ key, kind, type, value }]  key は collectFields の key
   * options: { clearEmpty?: boolean }
   * 戻り値: Promise<[{ key, ok, skipped?, reason }]>
   * React/Vue 対応: native value setter + click/input/change/blur イベント発火。
   */
  function fillFields(assignments, options) {
    var clearEmpty = !!(options && options.clearEmpty);
    var lib = TF || (typeof window !== 'undefined' ? window.TenkiFill : null);
    if (!lib) {
      return Promise.resolve((assignments || []).map(function (a) {
        return { key: a.key, ok: false, code: 'unknown', reason: '変換ロジック (lib.js) が読み込まれていません' };
      }));
    }
    function cleanText(t) {
      return String(t == null ? '' : t).replace(/\s+/g, ' ').trim();
    }
    function norm(s) {
      return String(s == null ? '' : s).normalize('NFKC').trim().toLowerCase();
    }
    function radioOptionLabel(el) {
      var lab = '';
      if (el.labels && el.labels.length > 0) {
        var node = el.labels[0];
        if (node.cloneNode) {
          var clone = node.cloneNode(true);
          Array.prototype.forEach.call(
            clone.querySelectorAll('input, textarea, select, button, [contenteditable], script, style'),
            function (child) { if (child.parentNode) child.parentNode.removeChild(child); }
          );
          lab = cleanText(clone.textContent);
        } else {
          lab = cleanText(node.innerText || node.textContent);
        }
      }
      if (!lab) {
        var nx = el.nextSibling;
        if (nx && nx.nodeType === 3) lab = cleanText(nx.textContent);
      }
      return lab;
    }
    function fire(el, type, opts) {
      var ev;
      if (type === 'input' && typeof InputEvent === 'function') {
        ev = new InputEvent('input', Object.assign({ bubbles: true, cancelable: true }, opts || {}));
      } else {
        ev = new Event(type, { bubbles: true, cancelable: true });
      }
      el.dispatchEvent(ev);
    }
    function setNativeValue(el, value) {
      var proto = el.constructor && el.constructor.prototype;
      var setter = proto ? Object.getOwnPropertyDescriptor(proto, 'value') : null;
      if (setter && setter.set) setter.set.call(el, value);
      else el.value = value;
    }
    function findOne(keyPart) {
      return document.querySelector('[data-tenkifill-idx="' + keyPart + '"]');
    }
    function fail(res, code, reason) {
      res.ok = false;
      res.code = code;
      res.reason = reason;
    }

    var results = [];
    var verifiers = [];
    var rewrittenMsg = '入力後の値が一致しません (ページ側で書き換えられた可能性があります)';

    (assignments || []).forEach(function (a) {
      var res = { key: a.key, ok: false, code: 'unknown', reason: '' };
      try {
        var raw = a.value == null ? '' : String(a.value);
        if (a.kind === 'radio') {
          var parts = String(a.key).split(',');
          var radioEls = [];
          for (var i = 0; i < parts.length; i++) {
            var r = findOne(parts[i]);
            if (r) radioEls.push(r);
          }
          if (radioEls.length === 0) {
            fail(res, 'not_found', '項目がページ上に見つかりません (再検出してください)');
            results.push(res); return;
          }
          if (raw === '') {
            if (!clearEmpty) {
              res.ok = true; res.skipped = true; res.code = 'empty_skipped'; res.reason = '空のため変更なし';
              results.push(res); return;
            }
            radioEls.forEach(function (re) {
              if (re.checked) {
                re.checked = false;
                fire(re, 'input'); fire(re, 'change'); fire(re, 'blur');
              }
            });
            var clearSyncOk = radioEls.every(function (re) { return !re.checked; });
            res.ok = clearSyncOk;
            res.code = clearSyncOk ? 'ok' : 'not_applied';
            if (!clearSyncOk) res.reason = 'チェック状態を反映できませんでした';
            verifiers.push(function () {
              var afterOk = radioEls.every(function (re) { return !re.checked; });
              if (!afterOk) {
                fail(res, clearSyncOk ? 'rewritten' : 'not_applied', clearSyncOk ? rewrittenMsg : 'チェック状態を反映できませんでした');
              }
            });
            results.push(res); return;
          }
          var matched = null;
          for (var j = 0; j < radioEls.length; j++) {
            var re2 = radioEls[j];
            var lab = radioOptionLabel(re2);
            if (norm(re2.value) === norm(raw) || norm(lab) === norm(raw)) { matched = re2; break; }
          }
          if (!matched) {
            fail(res, 'no_option', '値に一致する選択肢がありません: ' + raw);
            results.push(res); return;
          }
          if (!matched.checked) {
            matched.focus();
            matched.click();
            fire(matched, 'blur');
          }
          var radioSyncOk = matched.checked === true;
          res.ok = radioSyncOk;
          res.code = radioSyncOk ? 'ok' : 'not_applied';
          if (!radioSyncOk) res.reason = 'チェック状態を反映できませんでした';
          verifiers.push(function () {
            if (matched.checked !== true) {
              fail(res, radioSyncOk ? 'rewritten' : 'not_applied', radioSyncOk ? rewrittenMsg : 'チェック状態を反映できませんでした');
            }
          });
          results.push(res); return;
        }

        var el = findOne(String(a.key).split(',')[0]);
        if (!el) {
          fail(res, 'not_found', '項目がページ上に見つかりません (再検出してください)');
          results.push(res); return;
        }

        if (raw === '' && !clearEmpty) {
          res.ok = true; res.skipped = true; res.code = 'empty_skipped'; res.reason = '空のため変更なし';
          results.push(res); return;
        }

        if (a.kind === 'checkbox') {
          var b = raw === '' ? false : lib.parseBoolean(raw);
          if (b === null) {
            fail(res, 'not_boolean', '真偽値として解釈できません: ' + raw);
            results.push(res); return;
          }
          if (el.checked !== b) {
            el.focus();
            el.click();
            fire(el, 'blur');
          }
          var cbSyncOk = el.checked === b;
          res.ok = cbSyncOk;
          res.code = cbSyncOk ? 'ok' : 'not_applied';
          if (!cbSyncOk) res.reason = 'チェック状態を反映できませんでした';
          verifiers.push(function () {
            if (el.checked !== b) {
              fail(res, cbSyncOk ? 'rewritten' : 'not_applied', cbSyncOk ? rewrittenMsg : 'チェック状態を反映できませんでした');
            }
          });
        } else if (a.kind === 'select') {
          if (raw === '') {
            var hasEmptyOpt = Array.prototype.some.call(el.options, function (o) { return o.value === ''; });
            if (hasEmptyOpt) setNativeValue(el, '');
            else el.selectedIndex = -1;
            fire(el, 'input'); fire(el, 'change'); fire(el, 'blur');
            var selClearSyncOk = hasEmptyOpt ? el.value === '' : el.selectedIndex === -1;
            res.ok = selClearSyncOk;
            res.code = selClearSyncOk ? 'ok' : 'not_applied';
            if (!selClearSyncOk) res.reason = '選択を反映できませんでした';
            verifiers.push(function () {
              var okNow = hasEmptyOpt ? el.value === '' : el.selectedIndex === -1;
              if (!okNow) {
                fail(res, selClearSyncOk ? 'rewritten' : 'not_applied', selClearSyncOk ? rewrittenMsg : '選択を反映できませんでした');
              }
            });
            results.push(res); return;
          }
          var nr = norm(raw);
          var hit = null;
          Array.prototype.forEach.call(el.options, function (o) {
            if (hit) return;
            if (o.value === raw || norm(o.value) === nr || norm(o.text) === nr) hit = o;
          });
          if (!hit && nr.length >= 2) {
            // 前方一致を先に試し、1件に絞れる場合だけ採用する。無ければ部分一致を試す。
            var prefixHits = [];
            var partialHits = [];
            Array.prototype.forEach.call(el.options, function (o) {
              if (o.value === '') return;
              var ot = norm(o.text);
              if (!ot) return;
              if (ot.indexOf(nr) === 0) prefixHits.push(o);
              if (ot.indexOf(nr) >= 0 || nr.indexOf(ot) >= 0) partialHits.push(o);
            });
            var candidates = prefixHits.length > 0 ? prefixHits : partialHits;
            if (candidates.length === 1) {
              hit = candidates[0];
            } else if (candidates.length > 1) {
              fail(res, 'ambiguous_option', '候補を1件に絞れません: ' + candidates.map(function (o) {
                return (o.text || '').trim();
              }).join(', '));
              results.push(res);
              return;
            }
          }
          if (!hit) {
            fail(res, 'no_option', '値に一致する選択肢がありません: ' + raw);
            results.push(res); return;
          }
          setNativeValue(el, hit.value);
          fire(el, 'input'); fire(el, 'change'); fire(el, 'blur');
          var selSyncOk = el.value === hit.value;
          res.ok = selSyncOk;
          res.code = selSyncOk ? 'ok' : 'not_applied';
          if (!selSyncOk) res.reason = '選択を反映できませんでした';
          verifiers.push(function () {
            if (el.value !== hit.value) {
              fail(res, selSyncOk ? 'rewritten' : 'not_applied', selSyncOk ? rewrittenMsg : '選択を反映できませんでした');
            }
          });
        } else if (a.kind === 'contenteditable') {
          el.focus();
          el.textContent = raw;
          fire(el, 'input', { inputType: raw === '' ? 'deleteContentBackward' : 'insertText', data: raw });
          fire(el, 'change'); fire(el, 'blur');
          var ceSyncOk = el.textContent === raw;
          res.ok = ceSyncOk;
          res.code = ceSyncOk ? 'ok' : 'not_applied';
          if (!ceSyncOk) res.reason = '入力を反映できませんでした';
          verifiers.push(function () {
            if (el.textContent !== raw) {
              fail(res, ceSyncOk ? 'rewritten' : 'not_applied', ceSyncOk ? rewrittenMsg : '入力を反映できませんでした');
            }
          });
        } else {
          var v = raw;
          if (raw === '' && a.type === 'range') {
            fail(res, 'not_applied', '範囲入力欄は空にできません');
            results.push(res); return;
          }
          if (raw !== '') {
            if (a.type === 'date') {
              var dv = lib.convertDate(raw);
              if (dv === null) { fail(res, 'not_date', '日付として解釈できません: ' + raw); results.push(res); return; }
              v = dv;
            } else if (a.type === 'datetime-local') {
              var dtv = lib.convertDateTimeLocal(raw);
              if (dtv === null) { fail(res, 'not_datetime', '日時として解釈できません: ' + raw); results.push(res); return; }
              v = dtv;
            } else if (a.type === 'month') {
              var mv = lib.convertMonth(raw);
              if (mv === null) { fail(res, 'not_month', '年月として解釈できません: ' + raw); results.push(res); return; }
              v = mv;
            } else if (a.type === 'time') {
              var tv = lib.convertTime(raw);
              if (tv === null) { fail(res, 'not_time', '時刻として解釈できません: ' + raw); results.push(res); return; }
              v = tv;
            } else if (a.type === 'week') {
              var wv = raw.normalize('NFKC').trim();
              if (!/^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/.test(wv)) {
                fail(res, 'not_date', '日付として解釈できません: ' + raw);
                results.push(res); return;
              }
              v = wv;
            } else if (a.type === 'number' || a.type === 'range') {
              var nv = lib.normalizeNumber(raw);
              if (nv === null) { fail(res, 'not_number', '数値として解釈できません: ' + raw); results.push(res); return; }
              v = nv;
            }
          }
          var tagName = el.tagName ? el.tagName.toLowerCase() : '';
          var checksMaxLen = tagName === 'textarea' ||
            (tagName === 'input' &&
             ['text', 'search', 'url', 'tel', 'email', 'password'].indexOf((el.type || 'text').toLowerCase()) >= 0);
          if (checksMaxLen && typeof el.maxLength === 'number' && el.maxLength >= 0 && v.length > el.maxLength) {
            fail(res, 'too_long', '文字数の上限（' + el.maxLength + '文字）を超えています（' + v.length + '文字）');
            results.push(res); return;
          }
          el.focus();
          setNativeValue(el, v);
          fire(el, 'input', { inputType: v === '' ? 'deleteContentBackward' : 'insertText', data: v });
          fire(el, 'change'); fire(el, 'blur');
          var isNumLike = a.type === 'number' || a.type === 'range';
          function matchesVal() {
            var curVal = String(el.value);
            if (curVal === v) return true;
            if (isNumLike && v !== '' && curVal !== '' && Number(curVal) === Number(v)) return true;
            return false;
          }
          res.ok = matchesVal();
          res.code = res.ok ? 'ok' : 'rewritten';
          if (!res.ok) res.reason = rewrittenMsg;
          verifiers.push(function () {
            if (!matchesVal()) {
              fail(res, 'rewritten', rewrittenMsg);
            } else {
              res.ok = true;
              res.code = 'ok';
              res.reason = '';
            }
          });
        }
      } catch (e) {
        fail(res, 'unknown', '例外: ' + (e && e.message ? e.message : String(e)));
      }
      results.push(res);
    });

    if (verifiers.length === 0) return Promise.resolve(results);
    return new Promise(function (resolve) {
      setTimeout(function () {
        verifiers.forEach(function (fn) {
          try { fn(); } catch (e) { /* 個別の確認失敗は無視 */ }
        });
        resolve(results);
      }, 50);
    });
  }

  var api = { collectFields: collectFields, fillFields: fillFields };
  global.TenkiFillPage = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
