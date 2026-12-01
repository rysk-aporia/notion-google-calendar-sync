# Notion ↔ Google Calendar Sync

Google Apps Script（GAS）で動く双方向同期ツールです。Notionの予定名・日付と、専用Googleカレンダーの予定を5分ごとに同期します。claspでコードを管理・配置できます。

各利用者が自分のNotion・Googleアカウントでセットアップします。このリポジトリにアカウント情報、トークン、実際の予定、稼働中プロジェクトのIDは含まれません。外部の共通サーバーや収集先はありません。

## 同期するもの

- タイトルと日付を双方向同期。終日・複数日・時刻指定に対応。
- 日付がある予定が対象。開始日フィルターは任意、既定では過去も含む。
- ステータス・本文・メモ・タグは変更しない。完了も保持。
- 削除同期なし。削除・アーカイブ・日付除去を相手側へ反映しない。
- 両側が別内容に変わった場合は競合として保留し、勝手に上書きしない。
- IDによる対応付け、排他ロック、ETag、作成失敗時の記録で重複を防止。
- ページネーション、API制限の待機と再試行、実行上限、dry-run。

## はじめ方

詳しくは **[セットアップ手順](docs/setup.md)** を参照してください。

1. このリポジトリをForkまたはcloneし、`npm ci` → `npm test`。
2. `npx clasp login` で自分のGoogleアカウントを認証。
3. Apps Script APIを有効にして、新規GASプロジェクトを作成。
4. 自分のNotionデータソースID・APIトークン・DB項目名をGASのScript Propertiesへ設定。
5. `setupNewCalendar` → `setupNotionLinkProperty` → `dryRun`。
6. 件数と保留項目を確認してから `enableSync`。初回をすぐ実行する場合は `syncNow`。

**GitHubのコードを更新しただけではGASへ反映されません。** テスト後に `npx clasp push` で配置します。

## 設定

GASの「プロジェクトの設定」→「スクリプト プロパティ」へ保存します。

| 設定名 | 内容・既定値 |
|---|---|
| `NOTION_TOKEN` | 自分のNotion内部接続のAPIトークン（必須） |
| `NOTION_DATA_SOURCE_ID` | 自分のNotionデータソースID（必須） |
| `NOTION_TITLE_PROPERTY` | タイトル型の項目名。既定 `Name` |
| `NOTION_DATE_PROPERTY` | 日付型の項目名。既定 `Date` |
| `NOTION_EVENT_ID_PROPERTY` | 対応IDのテキスト項目名。既定 `GoogleEventID` |
| `TIME_ZONE` | IANAタイムゾーン。既定 `Etc/UTC`。日本なら `Asia/Tokyo` |
| `SYNC_START_DATE` | 任意の開始日 `YYYY-MM-DD`。未設定は制限なし |
| `CALENDAR_NAME` | 新規カレンダー名。既定 `Notion Calendar Sync` |
| `SYNC_ENABLED` | 初期値は `false`。開始・停止用の関数で管理 |

カレンダーIDは新規作成時に自動保存します。メインカレンダーは受け付けません。利用者間でAPIトークン・カレンダー・GASプロジェクトを共有する必要はありません。

## 制約

- 定期予定、特殊イベントは保留。シリーズと個別例外の同期は未対応。
- 終了時刻なしは1時間、開始と終了が同じ締切は1分枠としてCalendarに表示。タイトルだけの編集ではNotion元の終了表現を保持。
- オフセットなしの時刻は保留。タイムゾーン設定は開始日フィルターの境界と新規カレンダーに使用。
- 対応済み予定のどちらかが開始日フィルターより前になった場合は、そのペアの更新を保留する。
- Notionには条件付き更新がないため、更新直前の再取得と実際の書き込みの間の競合窓は残る。
- 全件読み取り後に書き込む。1実行4分・450 HTTPリクエストの上限で停止し、成功分を保持して次回に続行する。全件取得自体が上限を超える規模は未対応。
- Google・Notionの利用枠と実行時間に依存する。常時稼働や無料枠内の運用を保証しない。

[復旧と運用](docs/operations.md) · [セキュリティ](SECURITY.md) · [MIT License](LICENSE)

## Credits

Created by [rysk-aporia](https://github.com/rysk-aporia) with implementation assistance from Codex (OpenAI). Codex is an AI coding assistant.
