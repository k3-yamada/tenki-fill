/**
 * TenkiFill - ページ側ロジック
 * collectFields / fillFields は chrome.scripting.executeScript の func として
 * 対象ページへシリアライズ投入されるため、外部スコープを参照せず自己完結させる。
 * ブラウザでは window.TenkiFillPage、Node では module.exports。
 */
(function (global) {
  'use strict';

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
    function inferLabel(el) {
      var i, txt;
      // 1. <label for> / 祖先 label
      if (el.labels && el.labels.length > 0) {
        txt = cleanText(el.labels[0].innerText || el.labels[0].textContent);
        if (txt) return txt;
      }
      var ancLabel = el.closest ? el.closest('label') : null;
      if (ancLabel) {
        txt = cleanText(ancLabel.innerText || ancLabel.textContent);
        if (txt) return txt;
      }
      // 2. aria-label / aria-labelledby
      var aria = el.getAttribute && el.getAttribute('aria-label');
      if (aria && cleanText(aria)) return cleanText(aria);
      var labelledby = el.getAttribute && el.getAttribute('aria-labelledby');
      if (labelledby) {
        var parts = [];
        labelledby.split(/\s+/).forEach(function (id) {
          var n = document.getElementById(id);
          if (n) parts.push(cleanText(n.innerText || n.textContent));
        });
        if (parts.join(' ')) return parts.join(' ');
      }
      // 3. placeholder
      if (el.placeholder && cleanText(el.placeholder)) return cleanText(el.placeholder);
      // 4. 近傍テキスト: 直前の兄弟要素、前段の要素内テキスト
      var sib = el.previousElementSibling;
      if (sib) {
        txt = cleanText(sib.innerText || sib.textContent);
        if (txt && txt.length <= 60) return txt;
      }
      var parent = el.parentElement;
      for (i = 0; i < 3 && parent; i++) {
        // 親要素のうち入力欄より前に現れるテキストノード
        var before = '';
        var nodes = parent.childNodes;
        for (var k = 0; k < nodes.length; k++) {
          if (nodes[k] === el) break;
          if (nodes[k].nodeType === 3) before += nodes[k].textContent;
          else if (nodes[k].nodeType === 1 && !nodes[k].querySelector('input,textarea,select,[contenteditable]')) {
            before += ' ' + (nodes[k].innerText || nodes[k].textContent || '');
          }
        }
        txt = cleanText(before);
        if (txt && txt.length <= 60) return txt;
        parent = parent.parentElement;
      }
      // 4.5. 後方の要素・テキスト (ラベルが入力欄の後ろにある構造)
      var nextSib = el.nextElementSibling;
      if (nextSib && !(nextSib.querySelector && nextSib.querySelector('input,textarea,select,[contenteditable]'))) {
        txt = cleanText(nextSib.innerText || nextSib.textContent);
        if (txt && txt.length <= 60) return txt;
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
          if (cleanText(after)) break;
        }
        txt = cleanText(after);
        if (txt && txt.length <= 60) return txt;
      }
      // 5. name / id
      return el.name || el.id || '';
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

    all.forEach(function (el) {
      var tag = el.tagName.toLowerCase();
      var isEditable = el.isContentEditable === true;
      if (tag === 'input') {
        var t = (el.type || 'text').toLowerCase();
        if (SKIP_TYPES.indexOf(t) >= 0) return;
      }
      if (!isEditable && (el.disabled || el.readOnly) && tag !== 'select') {
        // disabled は対象外。readOnly は値確認のため対象に残さない
        if (el.disabled) return;
      }
      var idx = counter++;
      el.setAttribute('data-tenkifill-idx', String(idx));

      if (tag === 'input' && (el.type || '').toLowerCase() === 'radio') {
        var gname = el.name || ('__single_' + idx);
        var optLabel = '';
        if (el.labels && el.labels.length > 0) optLabel = cleanText(el.labels[0].innerText || el.labels[0].textContent);
        if (!optLabel) {
          var nx = el.nextSibling;
          if (nx && nx.nodeType === 3) optLabel = cleanText(nx.textContent);
        }
        if (radioGroups[gname]) {
          var g = radioGroups[gname];
          g.key += ',' + idx;
          g.options.push({ value: el.value, text: optLabel || el.value });
          return;
        }
        var legendText = '';
        var fs = el.closest ? el.closest('fieldset') : null;
        if (fs) {
          var lg = fs.querySelector('legend');
          if (lg) legendText = cleanText(lg.innerText || lg.textContent);
        }
        var group = {
          key: String(idx), kind: 'radio', type: 'radio',
          label: legendText || inferLabel(el), name: el.name || '', id: el.id || '',
          placeholder: '',
          options: [{ value: el.value, text: optLabel || el.value }]
        };
        radioGroups[gname] = group;
        fields.push(group);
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
    return fields;
  }

  /**
   * 値をフォームへ入力する (ページ側で実行される)。
   * assignments: [{ key, kind, type, value }]  key は collectFields の key
   * 戻り値: [{ key, ok, reason }]
   * React/Vue 対応: native value setter + input/change/blur イベント発火。
   */
  function fillFields(assignments) {
    function norm(s) {
      return String(s == null ? '' : s).normalize('NFKC').trim().toLowerCase();
    }
    function parseBool(v) {
      if (typeof v === 'boolean') return v;
      var s = norm(v);
      if (s === '') return null;
      var truthy = ['はい', 'yes', 'true', '1', '○', '〇', '有', 'あり', '有り', '✓', '✔', '要', 'on', 'チェック', 'する', 'y', 't', '有効'];
      var falsy = ['いいえ', 'no', 'false', '0', '×', '✕', '無', 'なし', '無し', '不要', 'off', 'しない', 'n', 'f', '無効', '-'];
      if (truthy.indexOf(s) >= 0) return true;
      if (falsy.indexOf(s) >= 0) return false;
      // 複合表現 (希望しない / 希望する / 希望あり / 希望なし 等) は末尾で判定する
      if (/(しない|なし|無し)$/.test(s)) return false;
      if (/(する|あり|有り)$/.test(s)) return true;
      return null;
    }
    function normalizeNum(v) {
      if (v == null) return null;
      var s = String(v).normalize('NFKC').trim();
      if (s === '') return null;
      s = s.replace(/[,\s]/g, '');
      s = s.replace(/^[¥$€£]/, '').replace(/円$/, '');
      if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
      return s;
    }
    function toDateValue(v) {
      var s = String(v == null ? '' : v).normalize('NFKC').trim();
      // 末尾の時刻部分 (10:30、T09:05:00 等) は切り捨てる
      s = s.replace(/[\sT]\d{1,2}:\d{2}(:\d{2})?\s*$/, '');
      var m = s.match(/^(\d{4})\D+(\d{1,2})\D+(\d{1,2})\D*$/) || s.match(/^(\d{4})(\d{2})(\d{2})$/);
      if (!m) {
        // 2桁年は 2000 年代として解釈する
        var m2 = s.match(/^(\d{2})\D+(\d{1,2})\D+(\d{1,2})\D*$/);
        if (m2) m = [m2[0], String(2000 + parseInt(m2[1], 10)), m2[2], m2[3]];
      }
      if (!m) return null;
      var y = +m[1], mo = +m[2], d = +m[3];
      if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
      var dt = new Date(Date.UTC(y, mo - 1, d));
      if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
      function pad(n) { return (n < 10 ? '0' : '') + n; }
      return y + '-' + pad(mo) + '-' + pad(d);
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

    var results = [];
    (assignments || []).forEach(function (a) {
      var res = { key: a.key, ok: false, reason: '' };
      try {
        var raw = a.value == null ? '' : String(a.value);
        if (a.kind === 'radio') {
          var parts = String(a.key).split(',');
          var matched = null;
          for (var i = 0; i < parts.length; i++) {
            var r = findOne(parts[i]);
            if (!r) continue;
            var lab = '';
            if (r.labels && r.labels.length > 0) lab = r.labels[0].textContent || '';
            if (norm(r.value) === norm(raw) || norm(lab) === norm(raw)) { matched = r; break; }
          }
          if (!matched) { res.reason = '値に一致する選択肢がありません'; results.push(res); return; }
          if (!matched.checked) {
            matched.focus();
            matched.click();
            fire(matched, 'blur');
          }
          res.ok = matched.checked === true;
          if (!res.ok) res.reason = 'チェック状態を反映できませんでした';
          results.push(res); return;
        }

        var el = findOne(String(a.key).split(',')[0]);
        if (!el) { res.reason = '項目がページ上に見つかりません (再検出してください)'; results.push(res); return; }

        if (a.kind === 'checkbox') {
          var b = parseBool(raw);
          if (b === null) { res.reason = '真偽値として解釈できません: ' + raw; results.push(res); return; }
          if (el.checked !== b) {
            el.focus();
            el.click();
            fire(el, 'blur');
          }
          res.ok = el.checked === b;
          if (!res.ok) res.reason = 'チェック状態を反映できませんでした';
        } else if (a.kind === 'select') {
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
              res.reason = '候補を1件に絞れません: ' + candidates.map(function (o) {
                return (o.text || '').trim();
              }).join(', ');
              results.push(res);
              return;
            }
          }
          if (!hit) { res.reason = '値に一致する選択肢がありません: ' + raw; results.push(res); return; }
          setNativeValue(el, hit.value);
          fire(el, 'input'); fire(el, 'change'); fire(el, 'blur');
          res.ok = el.value === hit.value;
          if (!res.ok) res.reason = '選択を反映できませんでした';
        } else if (a.kind === 'contenteditable') {
          el.focus();
          el.textContent = raw;
          fire(el, 'input', { inputType: 'insertText', data: raw });
          fire(el, 'change'); fire(el, 'blur');
          res.ok = el.textContent === raw;
          if (!res.ok) res.reason = '入力を反映できませんでした';
        } else {
          var v = raw;
          if (a.type === 'date') {
            var dv = toDateValue(raw);
            if (dv === null) { res.reason = '日付として解釈できません: ' + raw; results.push(res); return; }
            v = dv;
          } else if (a.type === 'number' || a.type === 'range') {
            var nv = normalizeNum(raw);
            if (nv === null) { res.reason = '数値として解釈できません: ' + raw; results.push(res); return; }
            v = nv;
          }
          el.focus();
          setNativeValue(el, v);
          fire(el, 'input', { inputType: 'insertText', data: v });
          fire(el, 'change'); fire(el, 'blur');
          res.ok = String(el.value) === v;
          if (!res.ok) res.reason = '入力後の値が一致しません (ページ側で書き換えられた可能性があります)';
        }
      } catch (e) {
        res.reason = '例外: ' + (e && e.message ? e.message : String(e));
      }
      results.push(res);
    });
    return results;
  }

  var api = { collectFields: collectFields, fillFields: fillFields };
  global.TenkiFillPage = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
