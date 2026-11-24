# Hosted vault

## Run one local container

Create the four directories below before starting Compose. Make them writable by the image's Node user, UID 1000 on Linux. Put a strong password of at least 12 characters in `local-vault/admin-password.txt` and restrict access to that file. Set `ADMIN_USERNAME` to choose the initial account name. The default is `admin`. The bootstrap password is read only when the account store is first created.

```text
local-vault/
  admin-password.txt
  notes/
  data/
  source/
  state/
```

```sh
docker compose up -d --build
```

Open `http://127.0.0.1:8765` and sign in. Under **Account**, administrators can create ordinary accounts and additional administrators. User passwords are stored as Argon2id hashes. Browser sessions use opaque, HTTP-only cookies. API tokens are displayed once on creation. Issuing a new API token for an account replaces its previous token.

`VAULT_NOTES`, `VAULT_DATA`, `VAULT_SOURCE`, `VAULT_STATE`, and `VAULT_ADMIN_SECRET` select host paths. Compose publishes one loopback port by default. For hosted operation set `APP_ORIGIN` to the public HTTPS origin, for example `https://vault.example.org`. Configure the external reverse proxy to preserve that Host header and forward requests to the container. This repository supplies the vault and its HTTP endpoints.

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
| `GET /api/users`, `POST /api/users`, `POST /api/token` | List vault members, create an account as an administrator, issue a token in a browser session |
| `GET /api/records`, `POST /api/records`, `GET /api/records/{id}` | List accessible records, create a Note or Data record, or read Markdown and its revision |
| `PATCH /api/records/{id}` | Apply Markdown from a revision returned by the read operation |
| `GET /api/records/{id}/history`, `POST /api/records/{id}/history` | List revisions or restore a revision as a new edit |
| `POST /api/records/{id}/move`, `PUT /api/records/{id}/share`, `POST /api/records/{id}/link` | Move, set sharing, or link records |
| `POST /api/sources`, `GET /api/records/{id}/download`, `POST /api/records/{id}/extract` | Upload an original, download accessible content, or retry extraction |
| `GET /api/folders`, `POST /api/folders`, `DELETE /api/folders` | List, create, or remove an empty Notes folder |
| `GET /api/views`, `POST /api/views`, `DELETE /api/views` | List, save, or remove the caller's views |

Cookie-authenticated writes require the configured request origin. Remote API clients can use an account bearer token. The API and MCP share the same record handlers, authorisation, limits, and idempotency rules. Set `MCP_ENABLED=true` to expose Streamable HTTP at `/mcp`. It stays in the same process and container.

For an OAuth-capable MCP client, also configure `MCP_OAUTH_CLIENT_ID` and `MCP_OAUTH_CLIENT_SECRET` before starting the service. Use a random secret of at least 32 characters. Register the same ID and secret with the client. The default registered callback is ChatGPT's connector callback. Set `MCP_OAUTH_REDIRECT_URI` for a different single callback. The server publishes protected-resource and authorisation-server discovery, requires PKCE, and issues resource-scoped OAuth access tokens. See [ChatGPT MCP authentication](https://developers.openai.com/plugins/build/auth).

## Intake

Upload from **Source**, or drop a finished file into the root of the mounted Source directory. Host-added files belong to the initial admin account. Use a temporary extension during a long copy and rename into place when finished. The queue persists in the catalogue and an extraction creates one linked Data record. Source shows completion or failure and lets the owner retry failed jobs.

Plain text and Markdown are decoded directly. HTML is converted with Turndown. Apache Tika extracts document text from formats including Word, PowerPoint, spreadsheets, OpenDocument, RTF, email, and EPUB. Poppler reads text-based PDFs. Tesseract handles image OCR and scans image-only PDFs after page rasterisation. The image bundles English. Source uploads are capped at 32 MiB, extracted Data at 2 MiB, and image-only PDFs at 20 pages. A PDF with a text layer uses that layer. [Apache Tika CLI](https://tika.apache.org/3.3.3/gettingstarted.html) · [Tesseract input formats](https://github.com/tesseract-ocr/tessdoc/blob/main/InputFormats.md)
