# Security and privacy

- Store Notion tokens only in Apps Script Script Properties, never in code, issues, screenshots, or commits.
- Script editors can read Script Properties. Restrict access to your Apps Script project.
- Every user must use their own credentials, Notion connection, database and dedicated calendar.
- `.clasp.json`, `.clasprc.json`, `.env*`, credentials, node_modules and reports are ignored by Git.
- A private repository is not a secret manager. Rotate an exposed credential even if you delete its commit later.
- Sync logs may contain page/event IDs. Do not post raw logs publicly without removing identifying details.
- There is no telemetry or third-party sync server. Requests go to Notion and Google APIs.
- Calendar OAuth scope is broad, but the implementation requires a dedicated calendar created by setup. Review scopes before authorizing.
- Report a suspected issue without including credentials or user data. Use a minimal synthetic reproduction.
