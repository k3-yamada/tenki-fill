/**
* TenkiFill - 純粋ロジック (DOM/chrome API に依存しない)
* ブラウザでは window.TenkiFill、Node では module.exports として読み込める。
*/
(function (global) {
'use strict';

/**
* 区切り文字を推定する。先頭行にタブがあれば TSV、なければ CSV。
*/
function detectDelimiter(text) {
var firstLine = String(text).split(/\r\n|\r|\n/, 1)[0] || '';
return firstLine.indexOf('\t') >= 0? '\t': ',';
}

/**
* 区切りテキストを2次元配列に分解する。
* CSV のダブルクォート ("" エスケープ、クォート内の区切り・改行) に対応。
* TSV でも Excel 由来のクォートは同様に処理する。
*/
function parseDelimited(text, delimiter) {
var delim = delimiter || detectDelimiter(text);
var rows = [];
var row = [];
var field = '';
var inQuotes = false;
var s = String(text == null? '': text);
var i = 0;
var started = false; // 現在行に何か入力があったか
while (i < s.length) {
var c = s[i];
if (inQuotes) {
if (c === '"') {
if (s[i + 1] === '"') { field += '"'; i += 2; continue;}
inQuotes = false; i += 1; continue;
}
field += c; i += 1; continue;
}
if (c === '"') { inQuotes = true; started = true; i += 1; continue;}
if (c === delim) { row.push(field); field = ''; started = true; i += 1; continue;}
if (c === '\r' || c === '\n') {
if (c === '\r' && s[i + 1] === '\n') i += 1;
row.push(field); field = '';
rows.push(row); row = [];
started = false; i += 1; continue;
}
field += c; started = true; i += 1;
}
if (started || field!== '' || row.length > 0) {
row.push(field);
rows.push(row);
}
// 末尾の完全な空行を落とす
while (rows.length > 0) {
var last = rows[rows.length - 1];
if (last.length === 1 && last[0] === '') rows.pop(); else break;
}
return rows;
}

/**
* テキストを { headers, rows} に解析する。先頭行をヘッダーとする。
* rows はヘッダー名をキーとするオブジェクトの配列。列不足は '' で埋める。
*/
function parseTable(text) {
var grid = parseDelimited(text);
if (grid.length === 0) return { headers: [], rows: []};
var headers = grid[0].map(function (h, idx) {
var name = String(h == null? '': h).trim();
return name === ''? '列' + (idx + 1): name;
});
var rows = [];
for (var r = 1; r < grid.length; r++) {
var obj = {};
var arr = [];
for (var c = 0; c < headers.length; c++) {
var v = grid[r][c] == null? '': String(grid[r][c]);
obj[headers[c]] = v;
arr.push(v);
}
obj.__values = arr;
rows.push(obj);
}
return { headers: headers, rows: rows};
}

/**
* マッチ用の正規化: NFKC (全角→半角)、小文字化、空白・記号を除去。
*/
function normalize(str) {
if (str == null) return '';
var s = String(str).normalize('NFKC').toLowerCase();
return s.replace(/[\s　_＿\-―・:：;；/／\\|｜()（）\[\]{}｛｝<>＜＞"'’”.,、。!！?？#＃*＊+＋=＝&＆%％@＠^＾~〜`｀]+/g, '');
}

/**
* ヘッダー群とフォーム項目群の自動マッチ。
* fields: [{ key, label, name, id, placeholder}] (label 等は候補文字列)
* 戻り値: { [header]: fieldKey | null}
* 完全一致 (正規化後) を優先し、次に部分一致 (どちらかが他方を含む)。
* 1つの項目に複数ヘッダーは割り当てない。
*/
function autoMatch(headers, fields) {
var result = {};
var used = {};
var candidates = (fields || []).map(function (f) {
var texts = [f.label, f.name, f.id, f.placeholder]
.filter(function (t) { return t!= null && String(t)!== '';})
.map(normalize)
.filter(function (t) { return t!== '';});
return { key: f.key, texts: texts};
});
function find(header, mode) {
var hn = normalize(header);
if (hn === '') return null;
for (var i = 0; i < candidates.length; i++) {
var cand = candidates[i];
if (used[cand.key]) continue;
for (var j = 0; j < cand.texts.length; j++) {
var t = cand.texts[j];
if (mode === 'exact' && t === hn) return cand.key;
if (mode === 'partial' && (t.indexOf(hn) >= 0 || hn.indexOf(t) >= 0)) return cand.key;
}
}
return null;
}
var i, h, key;
for (i = 0; i < headers.length; i++) { result[headers[i]] = null;}
for (i = 0; i < headers.length; i++) {
h = headers[i]; key = find(h, 'exact');
if (key!= null) { result[h] = key; used[key] = true;}
}
for (i = 0; i < headers.length; i++) {
h = headers[i];
if (result[h]!= null) continue;
key = find(h, 'partial');
if (key!= null) { result[h] = key; used[key] = true;}
}
return result;
}

/**
* 日付文字列を HTML date input 用の YYYY-MM-DD に変換する。
* 対応: 2026-11-29 / 2026/11/29 / 2026.11.29 / 2026年11月29日 / 20261129
* 変換できない場合は null。
*/
function convertDate(value) {
if (value == null) return null;
var s = String(value).normalize('NFKC').trim();
if (s === '') return null;
var y, m, d, match;
match = s.match(/^(\d{4})\D+(\d{1,2})\D+(\d{1,2})\D*$/);
if (!match) match = s.match(/^(\d{4})(\d{2})(\d{2})$/);
if (!match) return null;
y = parseInt(match[1], 10); m = parseInt(match[2], 10); d = parseInt(match[3], 10);
if (m < 1 || m > 12 || d < 1 || d > 31) return null;
var dt = new Date(Date.UTC(y, m - 1, d));
if (dt.getUTCFullYear()!== y || dt.getUTCMonth()!== m - 1 || dt.getUTCDate()!== d) return null;
function pad(n) { return (n < 10? '0': '') + n;}
return y + '-' + pad(m) + '-' + pad(d);
}

/**
* 真偽値判定。true/false を返し、判定できない場合は null。
*/
function parseBoolean(value) {
if (typeof value === 'boolean') return value;
if (value == null) return null;
var s = String(value).normalize('NFKC').trim().toLowerCase();
if (s === '') return null;
var truthy = ['はい', 'yes', 'true', '1', '○', '〇', '有', 'あり', 'on', 'チェック', 'する', 'y', 't', '有効'];
var falsy = ['いいえ', 'no', 'false', '0', '×', '✕', '無', 'なし', 'off', 'しない', 'n', 'f', '無効', '-'];
if (truthy.indexOf(s) >= 0) return true;
if (falsy.indexOf(s) >= 0) return false;
return null;
}

var api = {
detectDelimiter: detectDelimiter,
parseDelimited: parseDelimited,
parseTable: parseTable,
normalize: normalize,
autoMatch: autoMatch,
convertDate: convertDate,
parseBoolean: parseBoolean
};

global.TenkiFill = api;
if (typeof module!== 'undefined' && module.exports) {
module.exports = api;
}
})(typeof window!== 'undefined'? window: globalThis);
