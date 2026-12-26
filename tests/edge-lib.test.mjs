/**
 * TenkiFill 追加検証セット (lib.js): 仕様の端を狙ったケース。
 * 既存 lib.test.mjs とは別に、弱点洗い出し用に作ったもの。
 * 1件でも失敗したら exit 1。
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const TenkiFill = require('../lib.js');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('ok -', name);
  } catch (e) {
    failed++;
    console.log('NG -', name, '::', String(e.message || e).split('\n')[0]);
  }
}
function eq(actual, expected, what) {
  if (actual !== expected) {
    throw new Error(`${what || 'value'}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

/* ---- 表パース ---- */
test('parse: 中間の空セルは空文字として保持', () => {
  const t = TenkiFill.parseTable('A\tB\tC\n1\t\t3');
  eq(t.rows[0]['B'], '', 'B');
  eq(t.rows[0]['C'], '3', 'C');
});

test('parse: 中間の完全な空行はデータ行にしない', () => {
  const t = TenkiFill.parseTable('A\tB\n1\t2\n\n3\t4\n');
  eq(t.rows.length, 2, 'rows');
  eq(t.rows[1]['A'], '3', 'row2 A');
});

test('parse: 重複ヘッダーでも両列の値を保持する', () => {
  const t = TenkiFill.parseTable('名前\t名前\n山田\t佐藤');
  eq(new Set(t.headers).size, 2, 'headers unique');
  const vals = t.rows[0].__values;
  eq(vals[0], '山田', 'col1');
  eq(vals[1], '佐藤', 'col2');
  // 両方のキーが行オブジェクトから引けること
  const keys = Object.keys(t.rows[0]).filter((k) => k !== '__values');
  eq(keys.length, 2, 'row keys');
  eq(t.rows[0][keys[0]], '山田', 'key1 value');
  eq(t.rows[0][keys[1]], '佐藤', 'key2 value');
});

test('parse: ヘッダーより多い列は捨てずに保持する', () => {
  const t = TenkiFill.parseTable('A\tB\n1\t2\t3');
  eq(t.headers.length, 3, 'headers');
  eq(t.rows[0].__values[2], '3', 'overflow value');
});

test('parse: 値の前後の空白をトリムする', () => {
  const t = TenkiFill.parseTable('氏名\t数量\n  山田太郎  \t 3 ');
  eq(t.rows[0]['氏名'], '山田太郎', 'trimmed name');
  eq(t.rows[0]['数量'], '3', 'trimmed qty');
});

test('parse: TSV のクォート内タブ', () => {
  const t = TenkiFill.parseTable('備考\t数量\n"a\tb"\t7');
  eq(t.rows[0]['備考'], 'a\tb', 'quoted tab');
  eq(t.rows[0]['数量'], '7', 'qty');
});

test('parse: CR のみの改行', () => {
  const t = TenkiFill.parseTable('A,B\r1,2\r3,4');
  eq(t.rows.length, 2, 'rows');
  eq(t.rows[1]['B'], '4', 'B');
});

test('parse: 空文字列は空の表', () => {
  const t = TenkiFill.parseTable('');
  eq(t.headers.length, 0, 'headers');
  eq(t.rows.length, 0, 'rows');
});

test('parse: セル途中の引用符は囲みとして扱わない (Issue #6)', () => {
  const t = TenkiFill.parseTable('品名\t数量\n5"パイプ\t3\n6"パイプ\t4\nボルト\t9');
  eq(t.rows.length, 3, 'rows');
  eq(t.rows[0]['品名'], '5"パイプ', 'row1 name');
  eq(t.rows[0]['数量'], '3', 'row1 qty');
  eq(t.rows[1]['品名'], '6"パイプ', 'row2 name');
  eq(t.rows[2]['品名'], 'ボルト', 'row3 name');
});

test('parse: 単独の引用符が途中にある場合も後続行を巻き込まない (Issue #6)', () => {
  const t = TenkiFill.parseTable('品名\t数量\n10"モニター\t1\nキーボード\t2');
  eq(t.rows.length, 2, 'rows');
  eq(t.rows[0]['品名'], '10"モニター', 'row1');
  eq(t.rows[1]['品名'], 'キーボード', 'row2');
});

/* ---- テンプレート優先マッチ ---- */
test('matchWithTemplate: 除外(null)列は再検出後も自動マッチされない (Issue #3)', () => {
  const fields = [
    { key: '0', label: '氏名', name: 'name', id: '', kind: 'text' },
    { key: '1', label: '備考', name: 'memo', id: '', kind: 'textarea' },
  ];
  const saved = { '氏名': TenkiFill.fieldSignature(fields[0]), '備考': null };
  const res = TenkiFill.matchWithTemplate(['氏名', '備考'], fields, saved);
  eq(res.mapping['氏名'], '0', 'name mapped');
  eq(res.mapping['備考'], null, 'memo excluded');
  eq(res.appliedCount, 2, 'appliedCount');
});

test('matchWithTemplate: 1項目へ複数列が重複割当されない (Issue #3)', () => {
  const fields = [
    { key: '0', label: '住所1', name: 'addr1', id: '', kind: 'text' },
    { key: '1', label: '住所2', name: 'addr2', id: '', kind: 'text' },
  ];
  const saved = { 'お届け先住所': TenkiFill.fieldSignature(fields[0]) };
  const res = TenkiFill.matchWithTemplate(['住所1', 'お届け先住所'], fields, saved);
  eq(res.mapping['お届け先住所'], '0', 'template wins');
  eq(res.mapping['住所1'], null, 'no duplicate assignment');
});

test('matchWithTemplate: v0.1.2 形式(文字列値のみ)も読み込める (Issue #3)', () => {
  const fields = [{ key: '0', label: '氏名', name: 'name', id: '', kind: 'text' }];
  const saved = { '氏名': '氏名|name||text' };
  const res = TenkiFill.matchWithTemplate(['氏名'], fields, saved);
  eq(res.mapping['氏名'], '0', 'legacy template loaded');
});

/* ---- 自動マッチ ---- */
test('match: 半角カタカナのヘッダーがメールアドレスに一致', () => {
  const fields = [{ key: '0', label: 'メールアドレス', name: 'email' }];
  const m = TenkiFill.autoMatch(['ﾒｰﾙｱﾄﾞﾚｽ'], fields);
  eq(m['ﾒｰﾙｱﾄﾞﾚｽ'], '0', 'halfwidth kana');
});

test('match: ラベルに「（必須）」が付いていても氏名に一致', () => {
  const fields = [{ key: '0', label: '氏名（必須）', name: '' }];
  const m = TenkiFill.autoMatch(['氏名'], fields);
  eq(m['氏名'], '0', 'required mark');
});

test('match: 部分一致は最も近い候補を選ぶ (順序に依存しない)', () => {
  const fields = [
    { key: 'member', label: '会員番号（必須）', name: '' },
    { key: 'tel', label: '電話番号', name: '' },
  ];
  const m = TenkiFill.autoMatch(['番号'], fields);
  eq(m['番号'], 'tel', 'closest partial');
});

test('match: 電話番号と携帯電話番号の競合で完全一致を優先', () => {
  const fields = [
    { key: 'mobile', label: '携帯電話番号', name: '' },
    { key: 'tel', label: '電話番号', name: '' },
  ];
  const m = TenkiFill.autoMatch(['電話番号', '携帯電話番号'], fields);
  eq(m['電話番号'], 'tel', 'tel');
  eq(m['携帯電話番号'], 'mobile', 'mobile');
});

test('match: 短いASCII語 No. は name="note" に誤って部分一致しない (Issue #11)', () => {
  const fields = [{ key: 'note', label: '備考', name: 'note' }];
  const m = TenkiFill.autoMatch(['No.'], fields);
  eq(m['No.'], null, 'No. should not match note');
});

/* ---- 日付・日時・年月・時刻変換 ---- */
test('date: 時刻付き (空白区切り)', () => {
  eq(TenkiFill.convertDate('2026/11/29 10:30'), '2026-11-29');
});
test('date: 時刻付き (T区切り)', () => {
  eq(TenkiFill.convertDate('2026-11-29T09:05'), '2026-11-29');
});
test('date: 2桁年は誤解釈を防ぐため null (Issue #12)', () => {
  eq(TenkiFill.convertDate('26/11/29'), null, '26/11/29');
  eq(TenkiFill.convertDate('95/3/1'), null, '95/3/1');
});
test('date: 2桁年の日本語表記は null (Issue #12)', () => {
  eq(TenkiFill.convertDate('26年1月5日'), null, '26年1月5日');
  eq(TenkiFill.convertDate('08年11月29日'), null, '08年11月29日');
});
test('date: 月日のみは年が定まらないため null', () => {
  eq(TenkiFill.convertDate('11/29'), null);
});
test('date: 存在しない日 (4/31) は null', () => {
  eq(TenkiFill.convertDate('2026/4/31'), null);
});
test('date: 曜日付き日本語表記', () => {
  eq(TenkiFill.convertDate('2026年11月29日（日）'), '2026-11-29');
});
test('datetime-local: 日時表記の変換 (Issue #12)', () => {
  eq(TenkiFill.convertDateTimeLocal('2026/11/29 9:05'), '2026-11-29T09:05');
  eq(TenkiFill.convertDateTimeLocal('2026-11-29T09:05:30'), '2026-11-29T09:05:30');
  eq(TenkiFill.convertDateTimeLocal('2026年11月29日 9時5分'), '2026-11-29T09:05');
  eq(TenkiFill.convertDateTimeLocal('2026年11月29日9時5分'), '2026-11-29T09:05');
  eq(TenkiFill.convertDateTimeLocal('2026/11/29 09:05:00'), '2026-11-29T09:05');
  eq(TenkiFill.convertDateTimeLocal('26/11/29 09:05'), null);
  eq(TenkiFill.convertDateTimeLocal('2026/11/29'), null);
});
test('month: 年月表記の変換 (Issue #12)', () => {
  eq(TenkiFill.convertMonth('2026/1'), '2026-01');
  eq(TenkiFill.convertMonth('2026年11月'), '2026-11');
  eq(TenkiFill.convertMonth('202611'), '2026-11');
  eq(TenkiFill.convertMonth('26/11'), null);
  eq(TenkiFill.convertMonth('2026/13'), null);
});
test('time: 時刻表記の変換 (Issue #12)', () => {
  eq(TenkiFill.convertTime('9:05'), '09:05');
  eq(TenkiFill.convertTime('09:05:30'), '09:05:30');
  eq(TenkiFill.convertTime('9時5分'), '09:05');
  eq(TenkiFill.convertTime('25:00'), null);
});

/* ---- テンプレートの選択 (Issue #4) ---- */
const tplFields = [
  { key: '0', label: '氏名', name: 'n', id: '', kind: 'text' },
  { key: '1', label: '備考', name: 'm', id: '', kind: 'text' },
];
const nameSig = TenkiFill.fieldSignature(tplFields[0]);
const memoSig = TenkiFill.fieldSignature(tplFields[1]);
const tplKey = (t, p, fs = tplFields) => TenkiFill.findTemplateKey(t, 'a.test', p, fs);
test('template: 完全一致のパスを最優先し、次に v0.1.2 のホスト名キー (Issue #4)', () => {
  const t = { 'a.test': { x: nameSig }, 'a.test/orders/1': { x: nameSig }, 'a.test/orders/2': { x: nameSig } };
  eq(tplKey(t, '/orders/1'), 'a.test/orders/1');
  eq(tplKey(t, '/other'), 'a.test');
  eq(tplKey({}, '/other'), null);
});
test('template: 番号だけが違うパスのテンプレートを使う (Issue #4)', () => {
  const t = { 'a.test/orders/123/edit': { x: memoSig, y: null } };
  eq(tplKey(t, '/orders/124/edit'), 'a.test/orders/123/edit');
  eq(tplKey(t, '/orders/new/edit'), null, '数字を含まない区切り');
  eq(tplKey(t, '/users/124/edit'), null, '別の画面');
  eq(tplKey(t, '/orders/124/edit', [tplFields[0]]), null, '保存した項目が無いフォーム');
  eq(TenkiFill.findTemplateKey(t, 'b.test', '/orders/124/edit', tplFields), null, '別ホスト');
});
test('template: 番号違いの候補が複数なら一致項目が最も多いものを選ぶ (Issue #4)', () => {
  eq(tplKey({ 'a.test/o/1': { x: nameSig, y: memoSig }, 'a.test/o/2': { x: nameSig } }, '/o/3'), 'a.test/o/1');
  eq(tplKey({ 'a.test/o/1': { x: nameSig }, 'a.test/o/2': { x: nameSig, y: memoSig } }, '/o/3'), 'a.test/o/2');
});

/* ---- 真偽値 ---- */
test('bool: 有り / 無し', () => {
  eq(TenkiFill.parseBoolean('有り'), true, '有り');
  eq(TenkiFill.parseBoolean('無し'), false, '無し');
});
test('bool: チェック記号 ✓', () => {
  eq(TenkiFill.parseBoolean('✓'), true, '✓');
});
test('bool: 要 / 不要', () => {
  eq(TenkiFill.parseBoolean('要'), true, '要');
  eq(TenkiFill.parseBoolean('不要'), false, '不要');
});
test('bool: 希望する / 希望しない (複合表現)', () => {
  eq(TenkiFill.parseBoolean('希望する'), true, '希望する');
  eq(TenkiFill.parseBoolean('希望しない'), false, '希望しない');
});
test('bool: 希望あり / 希望なし (複合表現)', () => {
  eq(TenkiFill.parseBoolean('希望あり'), true, '希望あり');
  eq(TenkiFill.parseBoolean('希望なし'), false, '希望なし');
});

/* ---- 数値正規化 (新規 API 想定) ---- */
test('number: カンマ区切りを除去', () => {
  eq(TenkiFill.normalizeNumber('1,200'), '1200');
});
test('number: 通貨記号とカンマ', () => {
  eq(TenkiFill.normalizeNumber('￥12,000'), '12000');
});
test('number: 全角数字', () => {
  eq(TenkiFill.normalizeNumber('１２３４'), '1234');
});
test('number: 末尾の「円」', () => {
  eq(TenkiFill.normalizeNumber('12,000円'), '12000');
});
test('number: マイナスと小数', () => {
  eq(TenkiFill.normalizeNumber('-1,500'), '-1500');
  eq(TenkiFill.normalizeNumber('1.5'), '1.5');
});
test('number: 3桁区切りでないカンマ・途中空白は null (Issue #12)', () => {
  eq(TenkiFill.normalizeNumber('1,5'), null, '1,5');
  eq(TenkiFill.normalizeNumber('12,34'), null, '12,34');
  eq(TenkiFill.normalizeNumber('1 500'), null, '1 500');
});
test('number: 数値でないものは null', () => {
  eq(TenkiFill.normalizeNumber('abc'), null);
  eq(TenkiFill.normalizeNumber(''), null);
});

console.log(`\nedge-lib: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
