import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const TenkiFill = require('../lib.js');

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('ok -', name);
}

/* TSV 解析 */
test('TSV: ヘッダーと行を解析する', () => {
  const t = TenkiFill.parseTable('氏名\tメールアドレス\t数量\n山田太郎\ta@example.com\t3\n佐藤花子\tb@example.com\t5');
  assert.deepEqual(t.headers, ['氏名', 'メールアドレス', '数量']);
  assert.equal(t.rows.length, 2);
  assert.equal(t.rows[0]['氏名'], '山田太郎');
  assert.equal(t.rows[1]['数量'], '5');
});

test('TSV: 列不足は空文字で埋める', () => {
  const t = TenkiFill.parseTable('A\tB\tC\n1\t2');
  assert.equal(t.rows[0]['C'], '');
});

test('TSV: 末尾改行を無視する', () => {
  const t = TenkiFill.parseTable('A\tB\n1\t2\n');
  assert.equal(t.rows.length, 1);
});

/* CSV 解析 */
test('CSV: 基本', () => {
  const t = TenkiFill.parseTable('氏名,金額\n山田,1200');
  assert.deepEqual(t.headers, ['氏名', '金額']);
  assert.equal(t.rows[0]['金額'], '1200');
});

test('CSV: クォート内のカンマ', () => {
  const t = TenkiFill.parseTable('会社名,住所\n"株式会社サンプル, 本社","富山市, 高田"');
  assert.equal(t.rows[0]['会社名'], '株式会社サンプル, 本社');
  assert.equal(t.rows[0]['住所'], '富山市, 高田');
});

test('CSV: 引用符のエスケープ ("")', () => {
  const t = TenkiFill.parseTable('備考\n"彼は""OK""と言った"');
  assert.equal(t.rows[0]['備考'], '彼は"OK"と言った');
});

test('CSV: クォート内の改行', () => {
  const t = TenkiFill.parseTable('備考,数量\n"1行目\n2行目",7');
  assert.equal(t.rows[0]['備考'], '1行目\n2行目');
  assert.equal(t.rows[0]['数量'], '7');
});

test('CSV: CRLF', () => {
  const t = TenkiFill.parseTable('A,B\r\n1,2\r\n3,4');
  assert.equal(t.rows.length, 2);
  assert.equal(t.rows[1]['B'], '4');
});

/* 正規化 */
test('normalize: 全角英字と大文字', () => {
  assert.equal(TenkiFill.normalize('Ｅｍａｉｌ'), 'email');
  assert.equal(TenkiFill.normalize('EMAIL'), 'email');
});

test('normalize: 空白と記号を除去', () => {
  assert.equal(TenkiFill.normalize('メール アドレス'), 'メールアドレス');
  assert.equal(TenkiFill.normalize('TEL（電話）'), 'tel電話');
  assert.equal(TenkiFill.normalize('納品-日'), '納品日');
});

test('normalize: null/undefined は空文字', () => {
  assert.equal(TenkiFill.normalize(null), '');
  assert.equal(TenkiFill.normalize(undefined), '');
});

/* 自動マッチ */
test('autoMatch: 完全一致を割り当てる', () => {
  const fields = [
    { key: '0', label: '氏名', name: 'customerName' },
    { key: '1', label: 'メールアドレス', name: 'email' },
  ];
  const m = TenkiFill.autoMatch(['氏名', 'メールアドレス'], fields);
  assert.equal(m['氏名'], '0');
  assert.equal(m['メールアドレス'], '1');
});

test('autoMatch: 全角・表記ゆれでも一致', () => {
  const fields = [{ key: '9', label: '', name: 'email' }];
  const m = TenkiFill.autoMatch(['Ｅｍａｉｌ'], fields);
  assert.equal(m['Ｅｍａｉｌ'], '9');
});

test('autoMatch: 部分一致は完全一致の後', () => {
  const fields = [
    { key: '0', label: '納品日（希望）', name: '' },
    { key: '1', label: '住所', name: '' },
  ];
  const m = TenkiFill.autoMatch(['納品日'], fields);
  assert.equal(m['納品日'], '0');
});

test('autoMatch: 1項目へ重複割当しない', () => {
  const fields = [{ key: '0', label: '名前', name: 'name' }];
  const m = TenkiFill.autoMatch(['名前', '名前(カナ)'], fields);
  const assigned = Object.values(m).filter((v) => v !== null);
  assert.equal(assigned.length, 1);
});

test('autoMatch: 一致なしは null', () => {
  const fields = [{ key: '0', label: '住所', name: 'addr' }];
  const m = TenkiFill.autoMatch(['血液型'], fields);
  assert.equal(m['血液型'], null);
});

/* 日付変換 */
test('convertDate: スラッシュ区切り', () => {
  assert.equal(TenkiFill.convertDate('2026/11/29'), '2026-11-29');
});
test('convertDate: 日本語表記', () => {
  assert.equal(TenkiFill.convertDate('2026年11月29日'), '2026-11-29');
});
test('convertDate: すでに ISO 形式', () => {
  assert.equal(TenkiFill.convertDate('2026-11-29'), '2026-11-29');
});
test('convertDate: ゼロ埋め', () => {
  assert.equal(TenkiFill.convertDate('2026/1/5'), '2026-01-05');
});
test('convertDate: 全角数字', () => {
  assert.equal(TenkiFill.convertDate('２０２６年１１月２９日'), '2026-11-29');
});
test('convertDate: 不正な日付は null', () => {
  assert.equal(TenkiFill.convertDate('2026/13/40'), null);
  assert.equal(TenkiFill.convertDate('2026/2/30'), null);
  assert.equal(TenkiFill.convertDate('来週'), null);
  assert.equal(TenkiFill.convertDate(''), null);
});

/* 真偽値 */
test('parseBoolean: true 系', () => {
  for (const v of ['はい', 'yes', 'YES', 'true', '1', '○', '有', 'on']) {
    assert.equal(TenkiFill.parseBoolean(v), true, v);
  }
});
test('parseBoolean: false 系', () => {
  for (const v of ['いいえ', 'no', 'false', '0', '×', '無', 'off']) {
    assert.equal(TenkiFill.parseBoolean(v), false, v);
  }
});
test('parseBoolean: 判定不能は null', () => {
  assert.equal(TenkiFill.parseBoolean('たぶん'), null);
  assert.equal(TenkiFill.parseBoolean(''), null);
  assert.equal(TenkiFill.parseBoolean(null), null);
});
test('parseBoolean: boolean はそのまま', () => {
  assert.equal(TenkiFill.parseBoolean(true), true);
  assert.equal(TenkiFill.parseBoolean(false), false);
});

console.log(`\nAll ${passed} tests passed.`);
