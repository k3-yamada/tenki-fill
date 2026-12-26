# かんたん転記入力 TenkiFill

- Chromeウェブストア（無料公開中）: https://chromewebstore.google.com/detail/cjpjbkiegnkmjajbcddbkapmgienpikn
- ご要望・不具合報告: https://www.azally.jp/feedback.html

Excel / Googleスプレッドシートからコピーした表（TSV）やCSVを貼り付け、開いている業務Webフォームへ1行分を一括入力する Chrome 拡張機能（Manifest V3）です。

スプレッドシートと業務システムの間で起きる「転記コピペ」を、項目の対応付け（マッピング）付きで1クリック化します。React / React Hook Form / Vue 3 で制御された標準の HTML フォーム要素（input / textarea / select / checkbox / radio）や、日付・日時・年月・時刻欄、素の contenteditable 要素への入力に対応します。

## 特徴

- 表の貼り付け → 先頭行をヘッダーとして解析し、行を選んで入力（セル途中の引用符もそのまま値として保持）
- 初回向けの「サンプル表で試す」ボタンで、業務フォーム向けのサンプルをすぐ読み込める
- フォーム項目の自動検出（input 各種、textarea、select、checkbox、radio、素の contenteditable）
  - 読み取り専用・無効（`fieldset disabled` 内を含む）・非表示・`contenteditable="false"` の要素は除外
  - ラベルは label 要素（入力要素・選択肢文字を除去）、aria-label、placeholder、近傍テキスト（「必須」「任意」等のバッジのみは除外）、name、id から推定
  - `fieldset` の無いラジオボタンもグループ外側のテキストから項目名を推定
- ヘッダーと項目の自動マッチ（全角半角・記号の表記ゆれを正規化し、完全一致→部分一致）
  - `No.` のような短い ASCII 語は部分一致の誤マッチを防止
  - マッピングは手動で変更可能（「入力しない」設定も保持）
- 入力は native value setter（テキスト系・select）または `click()`（checkbox / radio）を使い、input / change / blur イベントを発火するため、標準 HTML 要素を React / React Hook Form / Vue 3 で制御するフォームの状態管理と連動します
- 日付・日時・年月・時刻の自動変換（西暦4桁のみ：`2026/11/29`、`2026年11月29日` → `2026-11-29`、`2026/11/29 9:05` → `2026-11-29T09:05`、`2026年11月` → `2026-11`、`9時5分` → `09:05`）
- 数値は 3 桁区切りカンマ・通貨記号・末尾の「円」に対応（`1,5` のような 3 桁区切りでないカンマは誤入力防止のため失敗）
- select は完全一致 → 前方一致 → 部分一致の順で照合し、候補を 1 件に絞れない場合は失敗として候補を表示
- checkbox は「はい / yes / true / 1 / ○」等で判定
- 空のセルは全種別とも既定で「変更なし（スキップ）」に統一。チェックボックス「空のセルは既存の値を消去する」をオンにすると消去できます
- 文字数上限（`maxlength`）を事前検査し、入力後は短い待機後に値を再確認してページ側の遅延書き換え・消去も失敗として検知
- 入力結果を項目ごとに成功 / スキップ / 失敗で表示し、失敗時は理由と「次に直すこと」を表示
- テンプレート保存・削除:
  - サイト（ホスト名＋パス）ごとに対応付け（「入力しない」設定を含む）を保存し、検出時および新しい表の貼り付け時に自動適用します（v0.1.2 のホスト名単位データも読み込み可能）
  - 「この対応をテンプレート保存」ボタンを押したとき、または利用者が対応付けを手動変更した状態で「この行を入力」を実行したときに自動保存されます
  - サイドパネルの「テンプレートを削除」ボタン、または拡張機能のアンインストールで削除できます
- データは外部へ一切送信しません。処理はすべてブラウザ内で完結し、テンプレートの保存もこのブラウザ内（`chrome.storage.local`）のみです
- 権限は `activeTab`、`scripting`、`storage`、`sidePanel` のみ。`host_permissions` や `tabs` 権限は要求しません（入力はユーザーがアイコンを押したタブに対してのみ行います）

## インストール方法（デベロッパーモード）

1. このフォルダを手元に用意します
2. Chrome で `chrome://extensions` を開きます
3. 右上の「デベロッパーモード」をオンにします
4. 「パッケージ化されていない拡張機能を読み込む」を押し、このフォルダ（`manifest.json` のある場所）を選択します
5. 入力したいタブでツールバーの TenkiFill アイコンをクリックするとサイドパネルが開き、そのタブへのアクセス権が付与されます（別タブへ移った場合は、そのタブでアイコンを押し直してください）

## 使い方

1. 入力先の業務フォームをタブで開いておき、TenkiFill のアイコンを押してサイドパネルを開きます
2. Excel / スプレッドシートで転記したい範囲（ヘッダー行を含む）をコピーし、サイドパネルのテキストエリアに貼り付けます
3. 入力する行を選択します
4. 「フォームの項目を検出」を押します。表の列とフォーム項目が自動で対応付きます（保存済みテンプレートがあれば優先適用されます）
5. 対応付けを確認し、違う項目はプルダウンで直します
6. 「この行を入力」を押します。項目ごとに成功 / スキップ / 失敗が表示されます
7. 続けて入力する場合は「次の行」で行を進めます

## ストア提出用 zip の作り方

```sh
./package.sh   # tenkifill.zip ができます (tests/ は含みません。必須ファイルやアイコン欠落時は失敗します)
```

手動の場合は、`manifest.json`、`background.js`、`lib.js`、`page.js`、`sidepanel.html`、`sidepanel.css`、`sidepanel.js`、`icons/icon16.png`、`icons/icon32.png`、`icons/icon48.png`、`icons/icon128.png` を zip 化してください（`manifest.json` が zip のルートに来るように）。

## テスト

```sh
npm install                     # 初回のみ（React 19 制御コンポーネント E2E テスト用）
npm test                        # 以下の単体・ブラウザ・サイドパネル E2E をすべて実行
```

個別実行:

```sh
node tests/lib.test.mjs         # lib.js の単体テスト (TSV/CSV解析、正規化、マッチ、日付、真偽値)
node tests/edge-lib.test.mjs    # lib.js の境界値・回帰テスト
node tests/update-0.1.2.test.mjs # サンプル表・理由コード分類・UIスモークテスト
node tests/e2e.mjs              # Chromium で拡張を読み込み、tests/test-form.html へ実際に入力する E2E
node tests/edge-page.mjs        # ラベル推定・対象外欄・空セル・変換等の実ブラウザ検証
node tests/sidepanel-e2e.mjs    # アイコンクリック→サイドパネル経由 E2E（テンプレート・タブ切替・React 19）
```

`tests/test-form.html` は text / email / tel / number / date / select / checkbox / radio / textarea / contenteditable を含む検証用フォームです。

## 制限事項

- 入力対象は、TenkiFill のアイコンを押したアクティブなタブのフォームです。別タブや別サイトへ移った場合は、対象のタブでアイコンを押し直してください。ページを再読み込みした場合は「フォームの項目を検出」を押し直してください
- iframe 内のフォーム、Shadow DOM 内の項目は検出できません
- React / Vue 対応は標準 HTML フォーム要素（`input`、`textarea`、`select`、`checkbox`、`radio`）を React / React Hook Form / Vue 3 で制御するフォームが対象です。`div` 等で作られたカスタムプルダウンや独自 UI コンポーネントは検出・入力できない場合があります
- `contenteditable` は素の `contenteditable` 要素が対象です。Lexical 等の独自の内部状態を持つリッチテキストエディタには入力できません
- ページ側の JavaScript が入力値を検証・書き換える場合、入力後に値が一致せず失敗として表示されることがあります（その場合は理由が表示されます）
- ファイル入力（type=file）、パスワード欄への業務転記、読み取り専用・無効・非表示の欄は対象外です
- 日付・日時・年月は西暦4桁のみに対応します（2桁年や和暦には対応しません）
- テンプレートはホスト名＋パス単位で保存されます。同じパスでもフォームの項目構成が変わると適用できない場合があります

## ファイル構成

| ファイル | 役割 |
|---|---|
| `manifest.json` | MV3 マニフェスト（side_panel、最小4権限） |
| `background.js` | アイコンクリック時に `activeTab` 権限付きでサイドパネルを開く設定 |
| `sidepanel.html/css/js` | サイドパネル UI |
| `lib.js` | 純粋ロジック（表解析、正規化、自動マッチ、テンプレート優先適用、日付/日時/年月/時刻/真偽値/数値変換）。Node でも読み込み可能 |
| `page.js` | ページ側ロジック（項目検出と入力）。executeScript で対象ページへ投入される |
| `icons/` | アイコン 16/32/48/128 PNG と生成スクリプト |
| `tests/` | 検証用フォーム、単体テスト、E2E テスト |

## ご要望・不具合報告

- フォーム: https://www.azally.jp/feedback.html
- または、このリポジトリの Issue でも受け付けています。
