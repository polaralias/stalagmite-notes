# Stalagmite

Stalagmite is a self-hosted notebook for turning source files into searchable notes. Edit in a visual editor or Markdown on desktop and mobile. Notes live as ordinary Markdown files in a vault you control.

## What you can do

- Write in Visual or Markdown mode, organise notes in folders, and search by relevance with BM25. Pin notes, set priorities and tags, and save filtered views.
- Upload an original as a **Source**. The vault extracts text or uses OCR for images and scanned PDFs, then saves the result as editable **Data**. File Data as a **Note** and keep its link to the original.
- Reopen previously loaded notes and cached originals offline. Note edits save locally and sync when you reconnect. **History** shows revisions, including property changes, and can restore Markdown and YAML properties.
- Keep notes private or share them with other vault accounts. Optional Google sign-in, an authenticated HTTP API, and a Model Context Protocol (MCP) endpoint are available. The library and the MCP search tool share the same ranking and access rules.

## Run with Docker

Install Docker with Compose. From the `stalagmite-notes` repository root, create `local-vault/notes`, `local-vault/data`, `local-vault/source`, and `local-vault/state`. On Linux, make those directories writable by UID 1000. Then start the vault.

```sh
docker compose up -d --build
```

Open [the local vault](http://127.0.0.1:8765). For a fresh local install, sign in as `admin` with the password `admin`. The app requires a password change before you can open the vault. For a configured deployment, copy [`.env.example`](.env.example) to `.env` and set `ADMIN_PASSWORD` before the first start. The defaults bind the vault to loopback and store data under `local-vault/`. [Google sign-in, administrator allowlist, account recovery, API, and MCP](docs/hosted-vault.md)

## Work with a vault

1. Choose **New note** to write directly, or select **Sources → Add source** to import a file. Open its extracted Data, select **File as note**, and choose a folder.
2. Open **Details → Properties** to edit note metadata. Selections save immediately and text fields save when you leave them. **History** lists property changes and folder moves. Restoring a revision restores the Markdown and YAML. Use the folder picker to move the note.
3. Open a note and any linked originals online before going offline. Drafts stay on your device until they can save. Uploading, filing new records, and moving folders require a connection to your vault.

The Docker image includes English OCR. Uploads are limited to 32 MiB, extracted text to 2 MiB, and image-only PDFs to 20 pages. Check extraction against the original when layout or scan quality matters. [Intake formats and limits](docs/hosted-vault.md#intake)

## Develop locally

Use Node.js 24 or later and install Google Chrome for the browser tests.

```sh
npm ci
npm run dev
npm test
```

The development server binds to loopback and prints the URL for a disposable sample vault. `npm run dev:spike` runs the historical Pushwork comparison. See the [design and acceptance notes](feature-spec.md), [development experiments](docs/development.md), and [standalone Split prototype](prototypes/split/README.md) for earlier work.

## Current release status

Designed for one privately operated vault per server process. Browser and API workflows have automated coverage, including a simulated Google OAuth flow. Real Google sign-in, physical-phone offline editing, and backup restore on the intended host remain pilot checks.

Keep `.env`, vault mounts, backups, and generated test artefacts outside Git. See [Contributing](CONTRIBUTING.md#releases) for CI and the tagged release process.

Stalagmite is licensed under [Apache 2.0](LICENSE). See [NOTICE](NOTICE) for attribution. The bundled Workspace UI archive carries its own licence and font notices.
