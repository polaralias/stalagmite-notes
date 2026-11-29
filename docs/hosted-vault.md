# Stalagmite hosted vault

## Run one local container

Create the four directories below before starting Compose. Make them writable by the image's Node user, UID 1000 on Linux.

```text
local-vault/
  notes/
  data/
  source/
  state/
```

For a new local vault, Compose reads `ADMIN_USERNAME` and `ADMIN_PASSWORD` from the repository's `.env`. Both default to `admin`. When the initial password is `admin`, sign-in requires setting a password of at least 12 characters before accessing the vault. You can skip that setup screen by setting a strong `ADMIN_PASSWORD` in `.env` before starting a new vault. Public origins require a strong bootstrap password. Restrict access to `.env` and keep it out of version control.

Bootstrap settings apply when the account store is first created. Existing vaults use the password already stored for the account.

### Google sign-in

Create a Google OAuth client of type **Web application** and register the vault's exact `APP_ORIGIN` followed by `/auth/google/callback` as an authorized redirect URI. For the local Docker vault this is `http://127.0.0.1:8765/auth/google/callback`. For a hosted vault use its HTTPS origin. Add these settings to the vault's ignored `.env` and recreate the container.

| Setting | Value |
| --- | --- |
| `ADMIN_GOOGLE_EMAILS` | Comma-separated Google email addresses that receive administrator access. Each address signs in to its own account. |
| `ADMIN_GOOGLE_EMAIL` | Legacy option that links the password recovery account to a single Google email. Leave this blank for a separate password recovery account. |
| `MCP_OAUTH_GOOGLE_CLIENT_ID` and `MCP_OAUTH_GOOGLE_CLIENT_SECRET` | The vault's Google Web application OAuth client credentials. These names match the other MCP services. |
| `MCP_OAUTH_CLIENT_ID` and `MCP_OAUTH_CLIENT_SECRET` | The client ID and secret for clients connecting to the vault's own OAuth issuer. The ID defaults to `workspace-mcp`, and the secret must have at least 32 characters. Set both when connecting an API or MCP client over OAuth. |
| `MCP_OAUTH_REDIRECT_URI` | The exact registered redirect URI of the API or MCP client. It defaults to the ChatGPT connector callback. |
| `MCP_ENABLED` | Set to `true` to expose `/mcp`. |

With Google configured, the Notes and OAuth sign-in screens use Google. The email must be verified and managed by Gmail or Google Workspace. The vault binds successful sign-ins to the Google account's stable subject ID. An administrator can invite other users in **Account**.

When `ADMIN_GOOGLE_EMAILS` is set, listed addresses can sign in without an invitation. After changing the list, recreate the container. Removing an address removes its administrator access from existing sessions and API tokens. Its vault account remains available as a regular member. When the list is absent, the **Administrator** checkbox manages administrator access for invited accounts.

To separate a previously linked Google account from the password recovery account, put its existing Google address in `ADMIN_GOOGLE_EMAILS`, clear `ADMIN_GOOGLE_EMAIL`, and recreate the container. The Google account keeps its ID, records, sharing, saved views, and active Google sessions. The password and original username move to a separate recovery account. Any old password sessions or manually issued API tokens for the original account are revoked. To use the recovery account, temporarily clear the Google email and client settings and recreate the container in password mode.

The browser receives a vault session cookie. API and MCP clients use the vault's OAuth authorization-code flow with PKCE and bearer tokens. Request the `vault:use` scope with the vault's `APP_ORIGIN` plus `/mcp` as the resource. The same vault-issued token works for the authenticated HTTP API and MCP. Clients can request `offline_access` with consent and use the resulting refresh token to mint a fresh access token. Google credentials and tokens stay on the sign-in side of the exchange. Manually issued vault API tokens remain supported.

```sh
docker compose up -d --build
```

Open `http://127.0.0.1:8765` and sign in. Under **Account**, administrators can create ordinary accounts and additional administrators. User passwords are stored as Argon2id hashes. Browser sessions use opaque, HTTP-only cookies. API tokens are displayed once on creation. Issuing a new API token for an account replaces its previous token.

`VAULT_NOTES`, `VAULT_DATA`, `VAULT_SOURCE`, and `VAULT_STATE` select host paths. Compose publishes one loopback port by default. For hosted operation set `APP_ORIGIN` to the public HTTPS origin, for example `https://vault.example.org`. Configure the external reverse proxy to preserve that Host header and forward requests to the container. This repository supplies the vault and its HTTP endpoints.

## Record and account access

| Surface | Storage and access |
| --- | --- |
| Notes | Ordinary Markdown under the Notes mount. Notes start private. The owner controls sharing. Recipients can edit, change tags and priority, restore revisions, and move the same note. **Share with all** includes all accounts in the vault, including accounts added later. |
| Data | Editable Markdown records under the Data mount. An uploaded extraction is linked to its Source and starts private to the uploader. |
| Source | Original bytes under the Source mount. App and API access is read-only after filing. Linking a Source or Data record from a shared note keeps its own permissions. |
| Folders | Physical directories in Notes. A user sees folders they created and the folders and ancestors of notes they can access. Create a folder from the sidebar or while drafting a note. Any signed-in user can create a folder under a visible parent and delete a visible folder that is empty across the whole vault. |
| Saved views | Private to the account and available on its other devices. A tag on a shared note participates in the recipient's own views. |
| State and recovery | Accounts, private saved views, catalogue, and Automerge storage live under State. Recovery journals live under `.workspace-recovery` in Notes and Data so guarded writes can use same-filesystem operations. |

App administrators can create accounts. Their role grants account administration and does not grant visibility into other accounts' private records. Host and container administrators can read all mounted files. Stop the container before copying the mounts as a single backup. Revoking sharing removes server access and the online view. A previously downloaded copy or an offline device may still hold earlier content.

## Browser, HTTP API, and MCP

The hosted browser stores Automerge documents by account and submits snapshots through an authenticated, record-scoped HTTP endpoint. The server merges histories and projects the result to disk. The legacy loopback demo still exercises the stock Pushwork comparison; hosted operation disables that unrestricted relay.

| HTTP operation | Purpose |
| --- | --- |
| `POST /api/login`, `GET /api/session`, `POST /api/logout` | Browser session |
| `POST /api/password` | Set a new password from a first-run browser session |
| `GET /api/users`, `POST /api/users`, `POST /api/token` | List vault members, create an account as an administrator, issue a token in a browser session |
| `GET /api/records`, `POST /api/records`, `GET /api/records/{id}` | List accessible records, create a Note or Data record, or read Markdown and its revision |
| `GET /api/search?query=...` | Search visible notes by BM25 relevance. Optional `kind` (`knowledge`, `input`, or `raw`), `folder` (including descendants), `offset` and `limit` |
| `PATCH /api/records/{id}` | Apply Markdown from a revision returned by the read operation |
| `GET /api/records/{id}/history`, `POST /api/records/{id}/history` | List revisions or restore a revision as a new edit |
| `POST /api/records/{id}/move`, `PUT /api/records/{id}/share`, `POST /api/records/{id}/link` | Move, set sharing, or link records |
| `POST /api/sources`, `GET /api/records/{id}/download`, `POST /api/records/{id}/extract` | Upload an original, download accessible content, or retry extraction |
| `GET /api/folders`, `POST /api/folders`, `DELETE /api/folders` | List, create, or remove an empty Notes folder |
| `GET /api/views`, `POST /api/views`, `DELETE /api/views` | List, save, or remove the caller's views |

Cookie-authenticated writes require the configured request origin. Remote API clients can use an account bearer token. The API and MCP share the same record handlers, authorisation, limits, and idempotency rules. Set `MCP_ENABLED=true` to expose Streamable HTTP at `/mcp`. It stays in the same process and container.

The library search bar and MCP `search_notes` call the same search handler. The response contains ranked `results` with record IDs, titles, links and scores, plus `total` before pagination. Search covers titles, folder paths, descriptions, projects, tags and Markdown bodies. Source searches cover filenames. All query terms must match, and the last word can be a prefix from two characters onward. Only records visible to the caller contribute to the ranking. Offline, the library uses the same ranking over its available records and cached text.

The vault publishes protected-resource and authorization-server discovery. In password mode, the optional OAuth flow uses a vault password and its OAuth tokens are scoped to MCP. See [ChatGPT MCP authentication](https://developers.openai.com/plugins/build/auth).

## Intake

Upload from **Source**, or drop a finished file into the root of the mounted Source directory. Host-added files belong to the initial admin account. Use a temporary extension during a long copy and rename into place when finished. The queue persists in the catalogue and an extraction creates one linked Data record. Source shows completion or failure and lets the owner retry failed jobs.

Plain text and Markdown are decoded directly. HTML is converted with Turndown. Apache Tika extracts document text from formats including Word, PowerPoint, spreadsheets, OpenDocument, RTF, email, and EPUB. Poppler reads text-based PDFs. Tesseract handles image OCR and scans image-only PDFs after page rasterisation. The image bundles English. Source uploads are capped at 32 MiB, extracted Data at 2 MiB, and image-only PDFs at 20 pages. A PDF with a text layer uses that layer. [Apache Tika CLI](https://tika.apache.org/3.3.3/gettingstarted.html) · [Tesseract input formats](https://github.com/tesseract-ocr/tessdoc/blob/main/InputFormats.md)
