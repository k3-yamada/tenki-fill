# Chromeウェブストア開発者登録と提出の手順（TenkiFill）

使うアカウント: AZALLYのGoogleアカウント（k-yamada@azally.jp）
登録料: 初回のみ 5ドル（クレジット/デビットカード）

## 1. 開発者登録
1. Chromeウェブストア デベロッパーダッシュボードを開く: https://chrome.google.com/webstore/devconsole
2. k-yamada@azally.jp でサインインする
3. 開発者規約に同意し、登録料5ドルを支払う
4. 連絡先メールアドレスを確認する（審査結果や警告はここへ届く）
5. trader / non-trader 宣言: TenkiFillは当面無料で、EU域内で有料販売しないため non-trader を選ぶ。後から有料化する場合は見直す

## 2. アイテム作成と提出
1. 「新しいアイテム」から tenkifill.zip をアップロードする
   - ファイル: ~/workspace/chrome-extensions/tenki-fill/tenkifill.zip
2. ストア掲載タブ: store-listing.md の「名前」「概要」「詳細説明」を貼り、カテゴリは「仕事効率化」、スクリーンショットに screenshot-1.png を設定する
3. プライバシータブ:
   - 単一目的: store-listing.md の文面
   - 権限の justification: store-listing.md の文面を各権限へ貼る
   - データ利用: 「ユーザーデータを収集・使用しない」に準ずる申告（データはブラウザ内のみ）
   - プライバシーポリシーURL: https://www.azally.jp/tenkifill/privacy-policy.html
4. 配布タブ: 公開、対象地域は全て、価格は無料
5. 「審査のために送信」する。審査は通常数日、長いと数週間

## 3. 審査後
- 結果はダッシュボードと連絡先メールへ届く
- 却下された場合は理由が明記されるので、その文面をそのまま Muse へ渡せば修正版を作る
- 公開されたら、掲載URLを Muse へ知らせる（実績として記録し、週次調査の判断材料にする）
