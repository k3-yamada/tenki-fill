# かんたん転記入力 TenkiFill

- Chromeウェブストア（無料公開中）: https://chromewebstore.google.com/detail/cjpjbkiegnkmjajbcddbkapmgienpikn
- ご要望・不具合報告: https://www.azally.jp/feedback.html

Excel / Googleスプレッドシートからコピーした表（TSV）やCSVを貼り付け、開いている業務Webフォームへ1行分を一括入力する Chrome 拡張機能（Manifest V3）です。

スプレッドシートと業務システムの間で起きる「転記コピペ」を、項目の対応付け（マッピング）付きで1クリック化します。既存の自動入力拡張が失敗しやすい React / Vue 等の動的フォーム、日付欄、プルダウン、contenteditable への入力に対応します。

## 特徴

- 表の貼り付け → 先頭行をヘッダーとして解析し、行を選んで入力
- 初回向けの「サンプル表で試す」ボタンで、業務フォーム向けのサンプルをすぐ読み込める
- フォーム項目の自動検出（input 各種、textarea、select、checkbox、radio、contenteditable）
  - ラベルは label 要素、aria-label、placeholder、name、id、近傍テキストから推定
- ヘッダーと項目の自動マッチ（全角半角・記号の表記ゆれを正規化し、完全一致→部分一致）
  - マッピングは手動で変更可能
- 入力は native value setter を使い input / change / blur イベントを発火するため、React / Vue の状態管理と連動します
- 日付の自動変換（`2026/11/29`、`2026年11月29日` → `2026-11-29`）
- select は値または表示テキストで照合、checkbox は「はい / yes / true / 1 / ○」等で判定
- 入力結果を項目ごとに成功 / 失敗で表示し、失敗時は理由と「次に直すこと」を表示
- テンプレート保存: サイト（ホスト名）ごとに対応付けを保存し、次回検出時に自動適用
- データは外部へ一切送信しません。処理はすべてブラウザ内で完結し、保存もこのブラウザ内（chrome.storage.local）のみです
- 権限は `activeTab`、`scripting`、`storage`、`sidePanel`、`tabs` のみ。`host_permissions` は要求しません（入力はユーザーが開いているタブに対してのみ行います）

## インストール方法（デベロッパーモード）

1. このフォルダを手元に用意します
2. Chrome で `chrome://extensions` を開きます
3. 右上の「デベロッパーモード」をオンにします
4. 「パッケージ化されていない拡張機能を読み込む」を押し、このフォルダ（`manifest.json` のある場所）を選択します
5. ツールバーの TenkiFill アイコンをクリックするとサイドパネルが開きます

## 使い方

1. 入力先の業務フォームをタブで開いておきます
2. Excel / スプレッドシートで転記したい範囲（ヘッダー行を含む）をコピーし、サイドパネルのテキストエリアに貼り付けます
3. 入力する行を選択します
4. 「フォームの項目を検出」を押します。表の列とフォーム項目が自動で対応付きます（保存済みテンプレートがあれば自動適用されます）
5. 対応付けを確認し、違う項目はプルダウンで直します
6. 「この行を入力」を押します。項目ごとに成功 / 失敗が表示されます
7. 続けて入力する場合は「次の行」で行を進めます

## ストア提出用 zip の作り方

```sh
./package.sh   # tenkifill.zip ができます (tests/ は含みません)
```

手動の場合は、`manifest.json`、`background.js`、`lib.js`、`page.js`、`sidepanel.html`、`sidepanel.css`、`sidepanel.js`、`icons/` を zip 化してください（`manifest.json` が zip のルートに来るように）。

## テスト

```sh
node tests/lib.test.mjs   # lib.js の単体テスト (TSV/CSV解析、正規化、マッチ、日付、真偽値)
node tests/e2e.mjs        # Chromium で拡張を読み込み、tests/test-form.html へ実際に入力する E2E
```

`tests/test-form.html` は text / email / tel / number / date / select / checkbox / radio / textarea / contenteditable を含む検証用フォームです。

## 制限事項

- 入力対象は、サイドパネルを開いた時点でアクティブなタブのフォームです。ページを再読み込みした場合は「フォームの項目を検出」を押し直してください
- iframe 内のフォーム、Shadow DOM 内の項目は検出できません
- ページ側の JavaScript が入力値を検証・書き換える場合、入力後に値が一致せず失敗として表示されることがあります（その場合は理由が表示されます）
- ファイル入力（type=file）、パスワード欄への入力は対象外です（パスワード欄は type として検出されますが、業務上の転記用途を想定していません）
- 日付は西暦の `YYYY/M/D`、`YYYY年M月D日`、`YYYYMMDD` 等に対応します。和暦には対応しません
- テンプレートはホスト名単位で保存されます。同じサイトでもフォームの項目構成が変わると適用できない場合があります

## ファイル構成

| ファイル | 役割 |
|---|---|
| `manifest.json` | MV3 マニフェスト（side_panel、最小権限） |
| `background.js` | アイコンクリックでサイドパネルを開く設定 |
| `sidepanel.html/css/js` | サイドパネル UI |
| `lib.js` | 純粋ロジック（表解析、正規化、自動マッチ、日付変換、真偽値判定）。Node でも読み込み可能 |
| `page.js` | ページ側ロジック（項目検出と入力）。executeScript で対象ページへ投入される |
| `icons/` | アイコン 16/32/48/128 |
| `tests/` | 検証用フォーム、単体テスト、E2E テスト |

## ご要望・不具合報告

- フォーム: https://www.azally.jp/feedback.html
- または、このリポジトリの Issue でも受け付けています。
