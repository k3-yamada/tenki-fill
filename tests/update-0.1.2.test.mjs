/**
 * TenkiFill 0.1.2 新規機能の単体テスト
 * - SAMPLE_TSV（サンプル表）
 * - classifyFailure / adviseFailure（失敗時の次の一手）
 * 既存テストは変更せず、本ファイルを追加する。
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const TenkiFill = require('../lib.js');
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

let failed = 0;
function check(name, cond, extra) {
  if (cond) console.log('ok -', name);
  else { failed++; console.log('NG -', name, extra == null ? '' : extra); }
}

/* SAMPLE_TSV */
check('SAMPLE_TSV が文字列', typeof TenkiFill.SAMPLE_TSV === 'string');
check('SAMPLE_TSV は TSV', TenkiFill.detectDelimiter(TenkiFill.SAMPLE_TSV) === '\t');
const parsed = TenkiFill.parseTable(TenkiFill.SAMPLE_TSV);
check('SAMPLE_TSV は4列以上', parsed.headers.length >= 4, parsed.headers.length);
check('SAMPLE_TSV は2行以上', parsed.rows.length >= 2, parsed.rows.length);
check('SAMPLE_TSV に空ヘッダー列なし', !parsed.headers.some((h) => /^列\d+$/.test(h)), parsed.headers.join(','));
check('SAMPLE_TSV に氏名列がある', parsed.headers.includes('氏名'));
check('SAMPLE_TSV にメールアドレス列がある', parsed.headers.includes('メールアドレス'));

/* classifyFailure / adviseFailure */
const cases = [
  ['項目がページ上に見つかりません (再検出してください)', 'not_found'],
  ['値に一致する選択肢がありません', 'no_option'],
  ['値に一致する選択肢がありません: 東京', 'no_option'],
  ['真偽値として解釈できません: たぶん', 'not_boolean'],
  ['日付として解釈できません: 来週', 'not_date'],
  ['数値として解釈できません: 約3', 'not_number'],
  ['チェック状態を反映できませんでした', 'not_applied'],
  ['選択を反映できませんでした', 'not_applied'],
  ['入力を反映できませんでした', 'not_applied'],
  ['入力後の値が一致しません (ページ側で書き換えられた可能性があります)', 'rewritten'],
  ['対応付けされた列がありません', 'no_mapping'],
  ['結果が返りませんでした', 'unknown'],
  ['例外: Cannot read properties of null', 'unknown'],
  ['入力に失敗しました: boom', 'unknown'],
  ['', 'unknown'],
  ['まったく新しい理由', 'unknown'],
];
for (const [reason, want] of cases) {
  const got = TenkiFill.classifyFailure(reason);
  check('classifyFailure: ' + JSON.stringify(reason).slice(0, 40), got === want, 'got ' + got);
  const adv = TenkiFill.adviseFailure(reason);
  check('adviseFailure 非空かつ60字以内: ' + want, typeof adv === 'string' && adv.trim() !== '' && adv.length <= 60, adv);
  if (want === 'unknown') {
    check('unknown は原因を特定できませんを含む', adv.includes('原因を特定できません'), adv);
  }
}

/* UI 静的マーカー */
const html = fs.readFileSync(path.join(root, 'sidepanel.html'), 'utf8');
check('sample-load ボタンがある', html.includes('data-testid="sample-load"'));
check('feedback-link がある', html.includes('data-testid="feedback-link"') && html.includes('https://www.azally.jp/feedback.html'));
check('feedback は target=_blank rel=noopener', /target="_blank"/.test(html) && /rel="[^"]*noopener/.test(html));

/* page.js collectFields が存在する（変更禁止の回帰用スモーク） */
const page = fs.readFileSync(path.join(root, 'page.js'), 'utf8');
const i = page.indexOf('function collectFields');
const j = page.indexOf('function fillFields');
check('collectFields が page.js にある', i >= 0 && j > i);

if (failed > 0) {
  console.log('\nupdate-0.1.2: ' + failed + ' failed');
  process.exit(1);
}
console.log('\nupdate-0.1.2: all checks passed.');
