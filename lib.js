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
var atFieldStart = true; // 現在セルの先頭にいるか
while (i < s.length) {
var c = s[i];
if (inQuotes) {
if (c === '"') {
if (s[i + 1] === '"') { field += '"'; i += 2; continue;}
inQuotes = false; i += 1; continue;
}
field += c; i += 1; continue;
}
if (c === '"' && atFieldStart) { inQuotes = true; started = true; atFieldStart = false; i += 1; continue;}
if (c === delim) { row.push(field); field = ''; started = true; atFieldStart = true; i += 1; continue;}
if (c === '\r' || c === '\n') {
if (c === '\r' && s[i + 1] === '\n') i += 1;
row.push(field); field = '';
rows.push(row); row = [];
started = false; atFieldStart = true; i += 1; continue;
}
field += c; started = true; atFieldStart = false; i += 1;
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
// 列数は全行の最大幅に合わせ、ヘッダーより多い列も捨てない
var width = 0;
grid.forEach(function (r) { if (r.length > width) width = r.length;});
var seen = {};
var headers = [];
for (var c = 0; c < width; c++) {
var name = String(grid[0][c] == null? '': grid[0][c]).trim();
if (name === '') name = '列' + (c + 1);
if (seen[name]) {
// 重複ヘッダーは一意化し、両列の値を保持する (手動マッピング可能にする)
var n = 2;
while (seen[name + '（' + n + '）']) n++;
name = name + '（' + n + '）';
}
seen[name] = true;
headers.push(name);
}
var rows = [];
for (var r = 1; r < grid.length; r++) {
// 完全に空の行はデータ行にしない
var allEmpty = true;
for (var k = 0; k < grid[r].length; k++) {
if (String(grid[r][k] == null? '': grid[r][k]).trim()!== '') { allEmpty = false; break;}
}
if (allEmpty) continue;
var obj = {};
var arr = [];
for (var c2 = 0; c2 < headers.length; c2++) {
var v = grid[r][c2] == null? '': String(grid[r][c2]).trim();
obj[headers[c2]] = v;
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
function findPartial(header) {
// 部分一致は出現順ではなく、文字列長が最も近い候補を選ぶ
var hn = normalize(header);
if (hn === '') return null;
var best = null;
var bestScore = Infinity;
for (var i = 0; i < candidates.length; i++) {
var cand = candidates[i];
if (used[cand.key]) continue;
for (var j = 0; j < cand.texts.length; j++) {
var t = cand.texts[j];
if (t.indexOf(hn) >= 0 || hn.indexOf(t) >= 0) {
var score = Math.abs(t.length - hn.length);
if (score < bestScore) { bestScore = score; best = cand.key;}
}
}
}
return best;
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
key = findPartial(h);
if (key!= null) { result[h] = key; used[key] = true;}
}
return result;
}

/**
 * フォーム項目の識別署名。テンプレート保存・適用で使う。
 */
function fieldSignature(f) {
return [f.label || '', f.name || '', f.id || '', f.kind || ''].join('|');
}

/**
 * 保存済みテンプレートを優先適用し、未確定の列と未使用の項目だけに対して autoMatch を実行する。
 * savedTemplate の値が null または '' の列は「入力しない」指定として自動マッチから除外する。
 * 戻り値: { mapping, appliedCount }
 */
function matchWithTemplate(headers, fields, savedTemplate) {
var hs = headers || [];
var fs = fields || [];
var result = {};
var resolved = {};
var usedFieldKeys = {};
var appliedCount = 0;
var i, h, j, f;
for (i = 0; i < hs.length; i++) {
result[hs[i]] = null;
}
if (savedTemplate && typeof savedTemplate === 'object') {
for (i = 0; i < hs.length; i++) {
h = hs[i];
if (!Object.prototype.hasOwnProperty.call(savedTemplate, h)) continue;
var val = savedTemplate[h];
if (val === null || val === '') {
result[h] = null;
resolved[h] = true;
appliedCount++;
continue;
}
if (typeof val === 'string') {
for (j = 0; j < fs.length; j++) {
f = fs[j];
if (usedFieldKeys[f.key]) continue;
if (fieldSignature(f) === val) {
result[h] = f.key;
usedFieldKeys[f.key] = true;
resolved[h] = true;
appliedCount++;
break;
}
}
}
}
}
var remHeaders = hs.filter(function (hdr) { return !resolved[hdr]; });
var remFields = fs.filter(function (fld) { return !usedFieldKeys[fld.key]; });
if (remHeaders.length > 0 && remFields.length > 0) {
var auto = autoMatch(remHeaders, remFields);
remHeaders.forEach(function (hdr) { result[hdr] = auto[hdr]; });
}
return { mapping: result, appliedCount: appliedCount };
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
// 末尾の時刻部分 (10:30、T09:05:00 等) は切り捨てる
s = s.replace(/[\sT]\d{1,2}:\d{2}(:\d{2})?\s*$/, '');
var y, m, d, match;
match = s.match(/^(\d{4})\D+(\d{1,2})\D+(\d{1,2})\D*$/);
if (!match) match = s.match(/^(\d{4})(\d{2})(\d{2})$/);
if (!match) {
// 2桁年は 2000 年代として解釈する
var m2 = s.match(/^(\d{2})\D+(\d{1,2})\D+(\d{1,2})\D*$/);
if (m2) match = [m2[0], String(2000 + parseInt(m2[1], 10)), m2[2], m2[3]];
}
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
var truthy = ['はい', 'yes', 'true', '1', '○', '〇', '有', 'あり', '有り', '✓', '✔', '要', 'on', 'チェック', 'する', 'y', 't', '有効'];
var falsy = ['いいえ', 'no', 'false', '0', '×', '✕', '無', 'なし', '無し', '不要', 'off', 'しない', 'n', 'f', '無効', '-'];
if (truthy.indexOf(s) >= 0) return true;
if (falsy.indexOf(s) >= 0) return false;
// 複合表現 (希望しない / 希望する / 希望あり / 希望なし 等) は末尾で判定する
if (/(しない|なし|無し)$/.test(s)) return false;
if (/(する|あり|有り)$/.test(s)) return true;
return null;
}

/**
* 数値文字列を input[type=number] へ入れられる形に正規化する。
* 全角→半角、カンマ・空白の除去、通貨記号 (¥$€£) と末尾の「円」の除去。
* 数値として解釈できない場合は null。
*/
function normalizeNumber(value) {
if (value == null) return null;
var s = String(value).normalize('NFKC').trim();
if (s === '') return null;
s = s.replace(/[,\s]/g, '');
s = s.replace(/^[¥$€£]/, '').replace(/円$/, '');
if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
return s;
}

/**
 * 業務フォーム向けのサンプル表 (TSV)。sidepanel の「サンプル表で試す」から貼り付け欄へ入れる。
 * tests/test-form.html のラベルと対応しやすい列名にする。
 */
var SAMPLE_TSV = [
  '氏名\tメールアドレス\t電話番号\t数量\t納品日\t都道府県\tお知らせ希望\t支払方法\t備考\t詳細メモ',
  '山田 太郎\ttarou@example.com\t090-1234-5678\t3\t2026/11/29\t富山県\tはい\tカード\t午前中希望\t会社名・部署を備考に記載',
  '佐藤 花子\thanako@example.com\t080-9876-5432\t1\t2026-12-01\t東京都\tいいえ\t銀行振込\t特になし\t返品不可の確認済み'
].join('\n');

/**
 * 入力失敗理由を分類コードに落とす。
 * not_found / no_option / not_boolean / not_date / not_number / not_applied / rewritten / no_mapping / unknown
 */
function classifyFailure(reason) {
  var s = reason == null ? '' : String(reason);
  if (s.indexOf('項目がページ上に見つかりません') >= 0) return 'not_found';
  if (s.indexOf('値に一致する選択肢がありません') >= 0) return 'no_option';
  if (s.indexOf('真偽値として解釈できません') >= 0) return 'not_boolean';
  if (s.indexOf('日付として解釈できません') >= 0) return 'not_date';
  if (s.indexOf('数値として解釈できません') >= 0) return 'not_number';
  if (s.indexOf('チェック状態を反映できませんでした') >= 0) return 'not_applied';
  if (s.indexOf('選択を反映できませんでした') >= 0) return 'not_applied';
  if (s.indexOf('入力を反映できませんでした') >= 0) return 'not_applied';
  if (s.indexOf('入力後の値が一致しません') >= 0) return 'rewritten';
  if (s.indexOf('対応付けされた列がありません') >= 0) return 'no_mapping';
  return 'unknown';
}

/**
 * 分類に応じた次の一手（60字以内）。unknown は原因を断定せず「原因を特定できません」を含める。
 */
function adviseFailure(reason) {
  var code = classifyFailure(reason);
  var advice = {
    not_found: 'フォームを開き直し、「フォームの項目を検出」を押してください。',
    no_option: '表の値を、選択肢の表示名に合わせて書き換えてください。',
    not_boolean: 'はい/いいえ、あり/なしなど、はっきりした真偽の語にしてください。',
    not_date: '日付を YYYY-MM-DD や 2026/11/29 の形にしてください。',
    not_number: '数量や金額を半角の数字だけにしてください。',
    not_applied: 'ページを再読み込みし、もう一度入力を試してください。',
    rewritten: 'ページ側の自動変換の可能性があります。入力後の値を目で確認してください。',
    no_mapping: '「フォームの項目を検出」のあと、列と項目を対応付けてください。',
    unknown: '原因を特定できません。ページを更新し、対応付けを見直して再試行してください。'
  };
  return advice[code] || advice.unknown;
}

var api = {
detectDelimiter: detectDelimiter,
parseDelimited: parseDelimited,
parseTable: parseTable,
normalize: normalize,
autoMatch: autoMatch,
fieldSignature: fieldSignature,
matchWithTemplate: matchWithTemplate,
convertDate: convertDate,
parseBoolean: parseBoolean,
normalizeNumber: normalizeNumber,
SAMPLE_TSV: SAMPLE_TSV,
classifyFailure: classifyFailure,
adviseFailure: adviseFailure
};

global.TenkiFill = api;
if (typeof module!== 'undefined' && module.exports) {
module.exports = api;
}
})(typeof window!== 'undefined'? window: globalThis);
