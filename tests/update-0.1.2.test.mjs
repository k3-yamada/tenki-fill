/**
 * TenkiFill 0.1.2+ 新規機能の単体テスト
 * - SAMPLE_TSV（サンプル表）
 * - classifyFailure / adviseFailure（理由コードベース）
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

/* classifyFailure / adviseFailure (理由コード) */
const codes = [
  'not_found',
  'no_option',
  'ambiguous_option',
  'not_boolean',
  'not_date',
  'not_datetime',
  'not_month',
  'not_time',
  'not_number',
  'too_long',
  'not_applied',
  'rewritten',
  'no_mapping',
  'permission_denied',
  'unknown',
];
for (const code of codes) {
  check('classifyFailure(code): ' + code, TenkiFill.classifyFailure(code) === code);
  check('classifyFailure({ code, reason }):文言を変えてもコードで分類: ' + code,
    TenkiFill.classifyFailure({ code, reason: 'まったく別の日本語文言' }) === code);
  const adv = TenkiFill.adviseFailure(code);
  check('adviseFailure 非空かつ60字以内: ' + code, typeof adv === 'string' && adv.trim() !== '' && adv.length <= 60, adv);
  if (code === 'unknown') {
    check('unknown は原因を特定できませんを含む', adv.includes('原因を特定できません'), adv);
  }
}

/* 未知コード・日本語文字列のみの場合は unknown に落ちる */
for (const bad of ['日本語の理由だけ', '日付として解釈できません: 来週', '', null, undefined, 'nonexistent_code']) {
  check('classifyFailure unknown fallback: ' + JSON.stringify(bad), TenkiFill.classifyFailure(bad) === 'unknown');
}

/* UI 静的マーカー */
const html = fs.readFileSync(path.join(root, 'sidepanel.html'), 'utf8');
check('sample-load ボタンがある', html.includes('data-testid="sample-load"'));
check('feedback-link がある', html.includes('data-testid="feedback-link"') && html.includes('https://www.azally.jp/feedback.html'));
check('feedback は target=_blank rel=noopener', /target="_blank"/.test(html) && /rel="[^"]*noopener/.test(html));
check('deleteTemplateBtn がある', html.includes('id="deleteTemplateBtn"'));
check('clearEmptyChk がある', html.includes('id="clearEmptyChk"'));

/* page.js collectFields / fillFields が存在する */
const page = fs.readFileSync(path.join(root, 'page.js'), 'utf8');
const i = page.indexOf('function collectFields');
const j = page.indexOf('function fillFields');
check('collectFields が page.js にある', i >= 0 && j > i);

if (failed > 0) {
  console.log('\nupdate-0.1.2: ' + failed + ' failed');
  process.exit(1);
}
console.log('\nupdate-0.1.2: all checks passed.');
