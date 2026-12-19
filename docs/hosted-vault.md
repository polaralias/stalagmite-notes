# Stalagmite hosted vault

## Run one local container

Create the five directories below before starting Compose. Make them writable by the image's Node user, UID 1000 on Linux. Existing Compose deployments also need the Deleted directory before recreating the container.

```text
local-vault/
  notes/
  data/
  source/
  state/
  deleted/
```

Copy [`.env.example`](../.env.example) to `.env` to configure the vault. For a loopback-only vault, `ADMIN_USERNAME` and `ADMIN_PASSWORD` both default to `admin`. The default password must be changed before accessing the vault.

For a public vault, set a strong `ADMIN_PASSWORD` of at least 12 characters before the first start, even if you plan to use Google sign-in. Keep a copy of the password for recovery and restrict access to `.env`. These settings apply when the account store is first created. Editing `ADMIN_PASSWORD` later does not change the stored password.

```sh
docker compose up -d --build
```

Open `http://127.0.0.1:8765` for a local vault. Compose publishes a loopback port by default. For a hosted vault, set `APP_ORIGIN` to its public HTTPS origin and configure the reverse proxy to preserve the hostname in the HTTP `Host` header. `VAULT_NOTES`, `VAULT_DATA`, `VAULT_SOURCE`, `VAULT_STATE`, and `VAULT_DELETED` select the host paths. Direct Node deployments can set `DELETED_DIR`, which defaults to `./local-vault/deleted`.

### Google sign-in

Create a Google OAuth client of type **Web application**. Register the vault's exact `APP_ORIGIN` followed by `/auth/google/callback` as an authorized redirect URI, for example `https://vault.example.org/auth/google/callback` or `http://127.0.0.1:8765/auth/google/callback` for the default local vault. Set the Google client credentials and the allowlist in `.env`, then apply the changes with `docker compose up -d`.

| Setting | Value |
| --- | --- |
| `ADMIN_GOOGLE_EMAILS` | Comma-separated Google email addresses that receive administrator access. Each address signs in to its own account. |
| `ADMIN_GOOGLE_EMAIL` | Legacy option that links the password recovery account to a single Google email. Leave this blank for a separate password recovery account. |
| `MCP_OAUTH_GOOGLE_CLIENT_ID` and `MCP_OAUTH_GOOGLE_CLIENT_SECRET` | The vault's Google Web application OAuth client credentials. These names match the other MCP services. |

Google sign-in requires a verified address managed by Gmail or Google Workspace. The vault binds the address to the Google account's stable subject ID. A Google user can sign in only if an administrator created a vault account for that email or the email is on `ADMIN_GOOGLE_EMAILS`.

#### Invite a regular member

Sign in as an administrator and open **Account → Create account**. Enter a username and the person's exact Google email address. They can then use **Sign in with Google**. Keep their address out of `ADMIN_GOOGLE_EMAILS` for regular membership. Invitations take effect immediately.

#### Manage Google administrators

Set `ADMIN_GOOGLE_EMAILS=owner@example.com,backup-owner@example.com` in `.env` and run `docker compose up -d`. Each allowlisted address has its own account, created on first sign-in if needed. An existing member gains administrator access through their verified Google identity.

While the allowlist is configured, it controls administrator access. Keep at least one address on the list when using this mode. Removing an address from the list and applying the change removes that address's administrator access, including from existing sessions and API tokens. Any account already created for that address remains a regular member. In legacy Google mode, with only `ADMIN_GOOGLE_EMAIL` configured, the **Administrator** checkbox controls the role for invited accounts.

#### Separate and use the recovery account

For a new deployment, leave `ADMIN_GOOGLE_EMAIL` blank. To separate an existing recovery account that has already signed in with Google, add its current Google address to `ADMIN_GOOGLE_EMAILS`, clear `ADMIN_GOOGLE_EMAIL`, and run `docker compose up -d`. The Google account keeps its ID, records, sharing, saved views, and active Google sessions. The original username and password move to a separate recovery account. Existing password sessions and manually issued API tokens for the original account are revoked.

Password sign-in is disabled in Google mode. To use the recovery account, work from the Docker host.

1. Save the current Google settings securely. Clear `ADMIN_GOOGLE_EMAILS`, `ADMIN_GOOGLE_EMAIL`, `MCP_OAUTH_GOOGLE_CLIENT_ID`, and `MCP_OAUTH_GOOGLE_CLIENT_SECRET` in `.env`.
2. Run `docker compose up -d`. Sign in with the recovery username and its stored password.
3. Sign out when finished. Restore the saved Google settings and run `docker compose up -d` again.

## Record and account access

| Surface | Storage and access |
| --- | --- |
| Notes | Ordinary Markdown under the Notes mount. Notes start private. The owner controls sharing. Recipients can edit, change tags and priority, restore revisions, and move the same note. **Share with all** includes all accounts in the vault, including accounts added later. |
| Data | Editable Markdown records under the Data mount. An uploaded extraction is linked to its Source and starts private to the uploader. |
| Source | Original bytes under the Source mount. App and API access is read-only after filing. Source and Data links keep their own permissions. An image explicitly embedded by a user with access to that Source can be viewed through the shared note. That access covers the embedded image only. |
| Folders | Physical directories in Notes. A user sees folders they created and the folders and ancestors of notes they can access. Create a folder from the sidebar or while drafting a note. Any signed-in user can create a folder under a visible parent and delete a visible folder that is empty across the whole vault. |
| Saved views | Private to the account and available on its other devices. A tag on a shared note participates in the recipient's own views. |
| State and recovery | Accounts, private saved views, catalogue, and Automerge storage live under State. Recovery journals live under `.workspace-recovery` in Notes and Data so guarded writes can use same-filesystem operations. |
| Deleted | Owners can restore notes in Deleted for 30 days. The application permanently retains archived files under the Deleted mount. |

App administrators can create accounts. Their role grants account administration and does not grant visibility into other accounts' private records. Host and container administrators can read all mounted files. Stop the container before copying the mounts as a single backup. Revoking sharing removes server access and the online view. A previously downloaded copy or an offline device may still hold earlier content.

### Deleted files and server recovery

Deleting an owned note moves its Markdown file to `local-vault/deleted/recent/<note-id>/<filename>.md`. The note disappears from the library and search, and its owner can find it under **Deleted**. After 30 days the running vault moves the file to `local-vault/deleted/archive/<note-id>/<filename>.md` and removes the entry from **Deleted**. If that move fails, the entry stays available and the vault retries. Archived files have no automatic purge.

Keep the Deleted mount, including its recovery journal, together with Notes, Data, Source, and State in backups. To restore an archived note, stop the active vault before running the recovery command against its mounts. The UUID is the directory name under `deleted/archive/`. Recovery preserves the note ID, links, sharing and history and refuses to overwrite an occupied filename.

```sh
docker compose stop vault
docker compose run --rm vault node /app/hosted.mjs --recover-archived <note-id>
docker compose up -d vault
```

For a direct Node deployment use `node hosted.mjs --recover-archived <note-id>` with the same environment and mounts while its server is stopped.

## Browser, HTTP API, and MCP

The hosted browser stores Automerge documents by account and submits snapshots through an authenticated, record-scoped HTTP endpoint. The server merges histories and projects the result to disk. The legacy loopback demo still exercises the stock Pushwork comparison; hosted operation disables that unrestricted relay.

| Setting | Value |
| --- | --- |
| `MCP_ENABLED` | Set to `true` to expose `/mcp`. |
| `MCP_OAUTH_DCR_ENABLED` | Set to `true` with `MCP_ENABLED=true` to publish OAuth discovery and allow dynamic client registration. No predefined client secret is needed. |
| `MCP_OAUTH_CLIENT_ID` and `MCP_OAUTH_CLIENT_SECRET` | The client ID and secret for the vault's own OAuth issuer. The ID defaults to `workspace-mcp`, and the secret must have at least 32 characters. |
| `MCP_OAUTH_REDIRECT_URI` | The exact redirect URI of the API or MCP client. It defaults to the ChatGPT connector callback. |

Browser sessions use opaque, HTTP-only cookies. Manually issued API tokens are displayed once, and issuing a new token replaces the previous one. For vault OAuth, API and MCP clients use authorization code with PKCE. Request `vault:use` with `APP_ORIGIN` plus `/mcp` as the resource. In Google mode, the vault-issued bearer token also works with the authenticated HTTP API. The MCP authorization-code flow requests offline access and shows explicit consent. Each successful refresh rotates the refresh token and extends the underlying grant. Active connections can continue refreshing without a fixed end date. The refresh token and grant expire after one year without a refresh. Access tokens last one hour.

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
| `POST /api/records/{id}/rename` | Rename an owned note file with `{from, name}`. Both filenames include `.md`. |
| `POST /api/records/{id}/delete`, `GET /api/deleted`, `POST /api/records/{id}/restore-deleted` | Move owned notes into Deleted, list recent deletions, or restore a recent deletion |
| `GET /api/records/{id}/review`, `POST /api/records/{id}/review` | Read shared review status or explicitly start or renew a review with optional `linkedNoteIds` |
| `POST /api/sources`, `GET /api/records/{id}/download`, `POST /api/records/{id}/extract` | Upload an original, download accessible content, or retry extraction |
| `GET /api/records/{id}/images`, `GET /api/records/{id}/images/{index}`, `POST /api/records/{id}/images/{index}/ocr` | List a Source's images, serve an image, or save OCR as separately linked Data. A note viewer can request an embedded image with `?note=<note-id>`. |
| `GET /api/records/{id}/export/docx`, `GET /api/records/{id}/export/pdf` | Download the rendered note with readable vault images |
| `GET /api/folders`, `POST /api/folders`, `DELETE /api/folders` | List, create, or remove an empty Notes folder |
| `GET /api/views`, `POST /api/views`, `DELETE /api/views` | List, save, or remove the caller's views |

Cookie-authenticated writes require the configured request origin. Remote API clients can use an account bearer token. The API and MCP share the same record handlers, authorisation, limits, and idempotency rules. Set `MCP_ENABLED=true` to expose Streamable HTTP at `/mcp`. It stays in the same process and container.

The library search bar and MCP `search_notes` call the same search handler. The response contains ranked `results` with record IDs, titles, links and scores, plus `total` before pagination. Search covers titles, folder paths, descriptions, projects, tags and Markdown bodies. Source searches cover filenames. All query terms must match, and the last word can be a prefix from two characters onward. Only records visible to the caller contribute to the ranking. Offline, the library uses the same ranking over its available records and cached text.

When OAuth is enabled, the vault advertises discovery on the MCP authentication challenge and serves the resource and authorization-server metadata. For ChatGPT, add the vault's HTTPS `/mcp` URL, select OAuth, and use dynamic registration. Registration accepts the standard ChatGPT callback and the exact `MCP_OAUTH_REDIRECT_URI` if configured. Registration creates a client, and the user still signs in and consents before the client gets vault access. In password mode, OAuth tokens are scoped to MCP. [ChatGPT MCP authentication](https://developers.openai.com/plugins/build/auth)

## Intake

Upload from **Source**, or drop a finished file into the root of the mounted Source directory. Host-added files belong to the initial admin account. Use a temporary extension during a long copy and rename into place when finished. The queue persists in the catalogue and an extraction creates one linked Data record. Source shows completion or failure and lets the owner retry failed jobs.

Plain text and Markdown are decoded directly. HTML is converted with Turndown. Apache Tika extracts document text from formats including Word, PowerPoint, spreadsheets, OpenDocument, RTF, email, and EPUB. Poppler reads text-based PDFs. Tesseract handles image OCR and scans image-only PDFs after page rasterisation. The image bundles English. Source uploads are capped at 32 MiB, extracted Data at 2 MiB, and image-only PDFs at 20 pages. A PDF with a text layer uses that layer. [Apache Tika CLI](https://tika.apache.org/3.3.3/gettingstarted.html) · [Tesseract input formats](https://github.com/tesseract-ocr/tessdoc/blob/main/InputFormats.md)

DOCX intake validates the package and makes a temporary repair when a recognised embedded image lacks a MIME declaration. The original stays byte-for-byte intact. The Source displays its extracted Markdown and images. Markdown uses standard links such as `![Image 1](/api/records/<source-id>/images/1)`. Embedded DOCX images are available for OCR on demand. Standalone image uploads queue OCR automatically. The **Extract text** action or MCP `extract_source_image_text` creates Data titled **Image 1 from …**, with the Source record and image index in its metadata. Use `list_source_images` to look up the index. Repeated extraction returns the existing Data.

### Sharing, printing and review

On an installed PWA that supports system share targets, **Share to Stalagmite** previews incoming content. Text and URLs open as a draft. Files are uploaded to Source after confirmation. **Share or export** opens the native share sheet when supported and offers copy or download fallbacks. **Print** uses the system print dialog. The Docker image includes Pandoc for Word export and WeasyPrint for PDF export. Install those executables on the server's PATH for direct Node deployment.

Review tracking starts with **Mark reviewed**. The note stores the reviewer's name, timestamp and revision baselines. An edit or unavailable monitored note flags **Needs review**. The status shows which monitored notes changed, the most recent recorded editor where available, and which were unchanged. MCP `get_note_review` reads the status. Call `mark_note_as_reviewed` only when the user explicitly asks to mark a note as reviewed. Supplying `linkedNoteIds` sets the visible dependencies. Omitting it keeps the existing selection.
