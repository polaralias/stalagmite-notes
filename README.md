# Markdown workspace

The [feature contract](feature-spec.md) covers the Raw, Input and Knowledge boundaries and offline access. The workspace uses Automerge and a guarded filesystem bridge. It runs independently of RKE. The earlier stock Pushwork and Reader comparisons remain as regression baselines.

## Run

For the authenticated server, single-container deployment, opt-in MCP, and automatic Source intake, see [Hosted vault](docs/hosted-vault.md).

From this directory, run `npm ci`, then `npm test`. The tests use Node.js 24 or newer and installed Google Chrome. Run `npm run dev` to open a loopback demo with synthetic records. It prints the workspace URL, disposable directory, and local MCP endpoint and bearer-token file. Use `npm run dev:spike` for the earlier comparison demo.

For a persistent **local test vault**, run `npm run dev -- --vault C:/path/to/test-vault --port 8765`. This mode starts with an empty workspace. Use the same port after restarting to keep the browser's offline copy connected to the same origin. Keep the bearer-token file private. The server only listens on loopback in both modes.

## First-slice behavior

| Surface | Implemented behavior |
| --- | --- |
| MCP and records | Use `store_raw_file`, `stage_input_markdown` and `create_knowledge_note` to deposit to their matching locations. Each write accepts a request ID and returns a stable record link. Repeat a matching request to reuse the receipt. Use `list_records`, `read_markdown` and `link_records` for discovery and linking. Raw accepts base64 for the small-file pilot, with a 4 MiB limit. |
| Direct filesystem editing | The server scans Knowledge for direct file saves and new Markdown. A note's trailing workspace ID marker keeps its record and Automerge document identities through an ordinary rename. Keep the marker intact when moving the note. Copying it onto another file makes the ID ambiguous and pauses projection of that ID. |
| Offline PWA | Open a Knowledge link online to sync its note and linked Raw originals. Reopen the same link offline to edit the note and inspect the original. The test compares the byte content with Raw and proves that a disjoint server edit merges after reconnection. The workspace offers full-note visual editing and a Markdown source mode. |
| Recovery | Before publishing a merged version, the bridge journals its intended write and renames the existing file into recovery storage. It creates the destination using an exclusive hard link. If a writer recreated the path in the gap, the next scan reconciles that version. A file that changed between scan and displacement remains available through a recovery link. An interrupted transaction restores a missing file without replacing an existing one. |
| UI reference | RKE commit `55a4111` informed the initial Reader layout. The legacy comparison now uses a standalone fixture and a browser draft adapter. Margin persists through Automerge and the bridge. |

## Standalone workspace

- Choose **Studio**, **Current**, or **Signal** under **Appearance**. The app remembers the choice on the device. On a phone, open the folder menu to reach Appearance.
- Type directly in an open note, or choose **Markdown** to edit its source. Edits save after a short pause and before in-app navigation. A draft stays in browser storage during reload or browser exit until the edit can finish saving. The visual toolbar offers Undo and Redo. **History** previews earlier Automerge revisions and restores a chosen version as a new edit. **Written to vault** indicates that the bridge reports projecting the displayed revision to disk.
- The pinned Workspace UI package lives in [vendor](vendor/) so installation works from this checkout alone. The earlier workspace-ui package still supports the legacy comparisons. Folders in Knowledge correspond to real nested directories.
- **New note** opens the full editor for **Notes** or **Data**. Notes use a picker of existing vault folders, including empty folders. Unfiled drafts persist locally. Creating a file and moving it require the server. **File as note** opens a Data record in the full editor and links the new note to the staged record. **Move** keeps the file name, record link, and history.
- Search matches titles, folder paths and available note text. **Properties** edits YAML frontmatter, including tags and priority. On **Notes**, open **Filters** to require up to ten tags and independently choose any priority, no priority, or a specific priority. Save the combination on this device and reopen it from **Filters** or **Saved views** in the left panel. Offline filters use available note bodies and flag incomplete coverage.
- The editor supports Markdown headings, lists, checklists, emphasis, block quotes, code and tables. For visual edits it keeps unchanged top-level Markdown blocks byte-for-byte. Unsupported constructs appear as preserved source blocks. Switch to Markdown to edit those directly.
- **Recover competing file save** opens the current and recovered versions side by side and lets the reader download the retained bytes. **Restore file** recreates a missing disk file from the existing note and history. Linked **Source** originals are cached when a person opens a note. **Data** records are read from the server.
- The local restore test stops the server, copies the vault as a unit, then verifies the moved note, Raw bytes, stable IDs and historic Automerge revision in a different directory. Shut down the server and finish any interrupted publication before copying. Include Knowledge, Input, Raw, the catalogue, recovery records and Automerge storage. Treat the bearer-token file as a credential if it is included in a backup.

The design takes visual cues from [Papyra](https://papyra.app/), folder-based navigation from [SilverBullet](https://silverbullet.md/features), source and project context from [Deckle](https://github.com/authorTom/deckle), and quick capture from [Memos](https://usememos.com/). No RKE checkout is needed to start or test the workspace.

This slice uses one server process per vault, a local filesystem with atomic same-volume rename and hard links, and one trusted local user. The test covers server restart after interruption, including recovery of the exact late bytes. Power-loss durability, production remote authentication and retention limits for recovery files remain open. Raw is read-only through MCP and the UI, and retrieval verifies its digest. Operating-system access for local writers needs to follow the vault's permissions.

## Stock Pushwork baseline

The test configuration uses Pushwork 2.2.3, the VFS shape and Pushwork's legacy WebSocket mode with a loopback-only Automerge Repo relay. The application and relay use the Repo version pinned by Pushwork, `2.6.0-subduction.43`. The browser bundle uses the package's web initializer to avoid mixing incompatible generated WASM classes under Vite. All versions are pinned in the lockfile.

### What the stock experiment established

| Check | Evidence |
| --- | --- |
| Offline note and original | A Chromium phone emulation reloads the cached shell and opens the note from IndexedDB. The original comes from a Raw file over HTTP. An interrupted transfer retries after reconnect, verifies SHA-256, and caches the result. The offline restart test opens the original and compares its bytes with the source. |
| Routine sync | The phone saves a text change in IndexedDB while disconnected. The test edits the same Markdown file on disk in a different paragraph and runs stock Pushwork. After reconnect and a second sync pass, both edits appear on disk and on the phone. |
| Overlapping edits | Automerge converges on a single string. The resulting text can combine contradictory replacements. Both original branch heads can still reconstruct their exact versions when both edits entered Automerge history. |
| Direct-write race | A test hook publishes a Codex-style temp-file replacement immediately before stock Pushwork writes the downloaded version. The direct edit disappears from the working file and Automerge history. Another CLI sync process does not recover it. The test passes when it reproduces that failure. |
| Rename identity | A plain filesystem rename preserves bytes and replaces the VFS file document URL. Workspace links need their own record identity or a tested way to preserve document identity through moves. |
| Shared UI and editor | Both legacy routes render the same local [Reader UI package](packages/workspace-ui/index.js), based on RKE `55a4111`. The fixture route saves a local draft. The legacy vault route writes through Automerge and Pushwork. In mobile emulation both select text, tap Bold, undo, save and preserve the bytes outside the change. |

### Build decision from the stock experiment

Keep Automerge as the merge engine. Treat stock Pushwork's direct write-back as unsafe when an uncoordinated writer can save during replacement. The design needs either a bridge that can capture that version durably or a shared write contract while the bridge publishes files. Choose against a repeatable race test on the eventual server filesystem. A watcher can trigger sync and an application-level ID can stabilize links.

The stock experiment used a one-paragraph editor and an isolated browser draft for the RKE comparison. Margin's later standalone editor is described above. Physical phone keyboard and selection behavior, production authorization, and Raw storage policy still need deployment testing.

The installed Pushwork release also carries moderate npm audit findings through its file-matching dependencies. The experiment uses a loopback relay and synthetic files.
