# 家計簿Webアプリ v2.6.84 Stable

Excel家計簿をベースにした、iPhone・iPad・PC・Mac対応のレスポンシブPWAです。

公開版: [https://kazutake1.github.io/kakeibo-webapp/](https://kazutake1.github.io/kakeibo-webapp/)

## 共通開発・デザインルール（2026-12-16 ユーザー承認）

設計・開発・検証・監査・引き継ぎの着手時は、最新の [全アプリ共通ルール（GitHub原本）](https://github.com/Kazutake1/Insight/blob/main/docs/ai-memory/APP_DEVELOPMENT_RULES.md) を参照する。Appleの設計思想を取り入れ、簡潔で直感的な表示、即時の操作フィードバック、予測可能な操作、読みやすさ、アクセシビリティ、性能と安定性を重視する。

原本を複製せず、更新時は原本の最新内容を確認する。現在のユーザー指示と本アプリ固有の確定仕様・データ保護・公開保留を優先する。共通ルールの採用だけを理由に既存アプリを一斉改修せず、依存関係も追加しない。原本を確認できない場合は確認不能と明示する。Chat・Workおよび各担当AIも同じ基準を参照する。

## 主な機能

- 収入・税金・貯蓄・自己投資・固定費・サブスクリプション・変動費の月単位管理
- 支出カレンダー、収入推移、支出構成、変動費週間比較の表示
- 固定費とサブスクリプションは月別予算から自動計上（日別入力不要）
- 予算設定、計算式による金額入力、取引の追加・編集・削除
- 端末内保存と、ログイン時のSupabaseクラウド同期
- JSON形式のバックアップ書き出し・読み込み
- ライト／ダークモード、PWA、オフライン表示

## ファイル構成

| ファイル | 役割 |
| --- | --- |
| `index.html` | 画面構造と各CSS・JavaScriptの読み込み |
| `style-base.css` | 基礎レイアウトとレスポンシブ表示 |
| `style-components.css` | 共通部品、カレンダー、グラフ周辺 |
| `style-theme.css` | ライト／ダークテーマ |
| `style-pages.css` | 画面別の調整 |
| `app-data.js` | データ構造、正規化、端末内保存 |
| `app-sync.js` | ログインとSupabase同期 |
| `app-items.js` | 項目の追加・編集・削除と一覧 |
| `app-daily.js` | 日別入力、履歴、日付移動 |
| `app-charts.js` | グラフの集計と描画 |
| `app-ui.js` | 画面描画とユーザー操作 |
| `sw.js` | PWAキャッシュとオフライン処理 |
| `manifest.json`、`icon-*.png` | PWA設定とアイコン |
| `tests/` | Playwright回帰テスト |
| `scripts/sync-version.mjs` | バージョン番号の同期と検証 |
| `CHANGELOG.md` | バージョンごとの変更履歴 |

## データ保存と同期

- 家計簿データはブラウザの`localStorage`へ`kakeibo-v1`として保存されます。
- ログイン中はSupabaseの本人専用データと同期します。
- 一度同期した端末の家計簿は、ログアウト後も端末に残り、別アカウントとは同期しません。別アカウントを使う場合は、別のブラウザまたはブラウザプロファイルを利用してください。
- 以前の端末データを空のクラウドに初めて送る場合は、送信先を確認します。取り消した場合はクラウドに送られず、端末のデータもそのままです。
- 認証情報は有効期限前に自動更新し、一時的な通信エラーでもログイン状態を保持します。
- ログインフォームは端末のパスワード管理機能による自動入力に対応します。
- クラウド同期では世代番号を確認し、古いデータによる無確認の上書きを防ぎます。
- 家計簿の実データはGitHubリポジトリへ保存しません。
- JSONバックアップは `家計簿_YY-MM-DD_HHmm.json` の名前で書き出します。復元する前に、確認画面で取引件数・最新日を比較し、必要なら今のデータを書き出せます。

## 開発環境

- Node.js 20
- npm
- Playwright（Chromium・WebKit）
- Python 3（ローカルテスト用Webサーバー）

```bash
npm ci
npx playwright install chromium webkit
npm test
```

GitHub Actionsでは、JavaScriptの構文、バージョン同期、ファイル構成、Chromium・WebKitでのUI回帰を確認します。

## バージョン管理

バージョン番号の基準は`package.json`です。次のリリースへ更新するときは、変更履歴を`CHANGELOG.md`へ追加してから実行します。

```bash
npm run version:set -- 2.6.71
npm run version:check
```

`index.html`、`sw.js`、`package-lock.json`、READMEの表示バージョンが同期され、`CHANGELOG.md`に同じバージョンの見出しがあることも検証されます。

## 公開手順

1. GitHubの`main`を基準に作業ブランチを作成する。
2. 指定箇所だけを変更し、`CHANGELOG.md`へ履歴を追加する。
3. バージョン同期と回帰テストを実行する。
4. Pull RequestのGitHub Actions成功後に`main`へ統合する。
5. GitHub Pagesへの反映と公開版のアセットを確認する。

## 変更履歴

全バージョンの変更内容は[CHANGELOG.md](CHANGELOG.md)を参照してください。
