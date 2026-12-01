# セットアップ

## 1. ローカル環境とGoogle認証

Node.js 22以降とnpmを準備し、このリポジトリを取得します。

```sh
npm ci
npm test
npx clasp login
```

ブラウザで自分のGoogleアカウントを認証します。認証ファイルはGitに入れません。

https://script.google.com/home/usersettings でGoogle Apps Script APIをオンにします。許可したアプリがGASプロジェクトを管理できるようになる設定です。

```sh
npx clasp create --type standalone --title notion-google-calendar-sync --rootDir src
```

新規プロジェクト用です。既存プロジェクトに上書きしないでください。

clasp createがmanifestを初期設定へ書き換える場合があります。作成直後にGitの版へ戻します。

```sh
git restore --source=HEAD -- src/appsscript.json
npx clasp status
npx clasp push
```

manifestの上書き確認には、作成した新規プロジェクトであることを確認して応答してください。非対話環境では `npx clasp push --force` を使用できます。

`clasp status` で追跡対象が `src/appsscript.json` と `src/*.js` のみであることを確認。`.clasp.json` のrootDirは `src`。このローカル設定はGitから除外されています。

manifestにはCalendar v3の拡張サービスを指定しています。デフォルトCloudプロジェクトではこれにより対応APIも有効になります。サービス一覧にCalendarが出ない場合は、エディタ左の「サービス」→「＋」からGoogle Calendar API v3を追加します。標準Cloudプロジェクトを使う場合はCloud側でもCalendar APIを有効化してください。

## 2. 自分のNotion接続

1. https://www.notion.so/my-integrations を開く。
2. 対象DBがあるワークスペースで、新規の開発者向け接続を作成。
3. 名前を任意に付け、認証方式はAPIトークン（内部接続）を選択。
4. 読み取り・更新・挿入を許可。コメントやユーザー情報の権限は不要。
5. 対象DBの右上「…」→「詳細」→「接続」などから作成した接続を追加。UIによって「コネクトを追加」と表示されます。開発者ポータルのContent accessから対象DBを追加する方法もあります。
6. ConfigurationのAPIトークンをGAS Script Propertiesに保存。チャット・コード・GitHubには貼らない。

ワークスペースに接続が登録されただけではDBへアクセスできません。対象DB自体へのアクセス許可が必要です。接続作成にはワークスペース所有者の権限が必要な場合があります。

## 3. 自分のデータソースID

データソースIDはDBページURLやビューIDと異なります。2025-09-03版のNotion APIを使用しています。

[Retrieve a database](https://developers.notion.com/reference/retrieve-a-database) で対象のデータベースを取得し、`data_sources` 配列から使用するデータソースのIDを確認します。複数ある場合は項目構成を確認して選択してください。APIクライアントを使う場合も、トークンをURLへ埋め込んだりログへ残したりしないでください。

データソースIDを `NOTION_DATA_SOURCE_ID` として設定します。この公開版には既定の個人用IDはなく、未設定なら処理を停止します。

## 4. スクリプトプロパティ

GASの歯車「プロジェクトの設定」→「スクリプト プロパティ」で次を設定。

- `NOTION_TOKEN`: 自分のAPIトークン
- `NOTION_DATA_SOURCE_ID`: 自分のデータソースID
- `NOTION_TITLE_PROPERTY`: DBのタイトル型の項目名（既定 Name）
- `NOTION_DATE_PROPERTY`: DBの日付型の項目名（既定 Date）
- `TIME_ZONE`: 例 `Asia/Tokyo`。未設定はUTC
- `SYNC_ENABLED`: `false`
- 必要なら `SYNC_START_DATE`: `YYYY-MM-DD`。開始日は指定タイムゾーンの0時で判定。未設定は全期間

`NOTION_EVENT_ID_PROPERTY` は通常変更不要。既定 `GoogleEventID` のrich_text項目を追加します。既にその名前の別型の項目がある場合は停止するので、別名を設定してください。タイトル・日付・IDの3項目は異なる名前が必要です。

## 5. 初回検証と開始

GASエディタで順に実行します。

1. `diagnoseGoogleCalendar`: Googleの読み取り接続を確認。
2. `setupNewCalendar`: 専用の新規カレンダーを作成。IDを自動保存。同じプロジェクトでの再実行は追加作成しない。
3. `setupNotionLinkProperty`: 対応IDの項目だけを追加。既存の予定名や日付は変更しない。
4. `dryRun`: 実際のNotion/Calendarには書き込まず、件数・作成予定・競合・不正データを確認。GAS内部には検証記録を保存。
5. 問題を解消して `enableSync`: 直近1時間以内の同一設定での問題なしdry-runが必要。5分間隔のトリガーを作成。
6. すぐ実行するなら `syncNow`。終了後 `dryRun` で `equal` に収束しているか確認。

Googleの実行権限の確認はclaspログインとは別です。自分が作成したプロジェクトであることと権限内容を確認して許可してください。追加の権限を勝手に承認しないでください。

API上限で止まった場合、成功済みの対応付けは保持されます。初回は複数回に分かれることがあります。永続的エラーは原因を解消してから再開してください。

停止は `disableSync`。期間や項目名を変える場合は停止→設定変更→dry-run→enableSyncの順です。接続済みのDB・カレンダーを別のものへ安易に切り替えないでください。

## 6. 更新

```sh
git pull
npm ci
npm test
npx clasp push
```

コード変更のレビューと検証を先に行い、稼働中の実行がないタイミングで反映してください。リポジトリはコードを管理し、GASが自動実行を担当します。GitHub Actionsからの自動配置は設定していません。

## 公式資料

- https://developers.google.com/apps-script/guides/clasp
- https://developers.google.com/apps-script/guides/services/advanced
- https://developers.notion.com/guides/connections-and-tokens/internal-connections
- https://developers.notion.com/reference/query-a-data-source
