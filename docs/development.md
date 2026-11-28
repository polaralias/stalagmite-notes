# Historical development notes

These experiments informed the current vault. For installation and everyday use, see the [README](../README.md).

## First-slice behavior

| Surface | Implemented behavior |
| --- | --- |
| MCP and records | Use `store_raw_file`, `stage_input_markdown` and `create_knowledge_note` to deposit to their matching locations. Each write accepts a request ID and returns a stable record link. Repeat a matching request to reuse the receipt. Use `list_records`, `read_markdown` and `link_records` for discovery and linking. Raw accepts base64 for the small-file pilot, with a 4 MiB limit. |
| Direct filesystem editing | The server scans Knowledge for direct file saves and new Markdown. A note's trailing workspace ID marker keeps its record and Automerge document identities through an ordinary rename. Keep the marker intact when moving the note. Copying it onto another file makes the ID ambiguous and pauses projection of that ID. |
| Offline PWA | Open a Knowledge link online to sync its note and linked Raw originals. Reopen the same link offline to edit the note and inspect the original. The test compares the byte content with Raw and proves that a disjoint server edit merges after reconnection. The workspace offers full-note visual editing and a Markdown source mode. |
| Recovery | Before publishing a merged version, the bridge journals its intended write and renames the existing file into recovery storage. It creates the destination using an exclusive hard link. If a writer recreated the path in the gap, the next scan reconciles that version. A file that changed between scan and displacement remains available through a recovery link. An interrupted transaction restores a missing file without replacing an existing one. |
| UI reference | RKE commit `55a4111` informed the initial Reader layout. The legacy comparison now uses a standalone fixture and a browser draft adapter. Margin persists through Automerge and the bridge. |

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
| Shared UI and editor | Both legacy routes render the same local [Reader UI package](../packages/workspace-ui/index.js), based on RKE `55a4111`. The fixture route saves a local draft. The legacy vault route writes through Automerge and Pushwork. In mobile emulation both select text, tap Bold, undo, save and preserve the bytes outside the change. |

### Build decision from the stock experiment

Keep Automerge as the merge engine. Treat stock Pushwork's direct write-back as unsafe when an uncoordinated writer can save during replacement. The design needs either a bridge that can capture that version durably or a shared write contract while the bridge publishes files. Choose against a repeatable race test on the eventual server filesystem. A watcher can trigger sync and an application-level ID can stabilize links.

The stock experiment used a one-paragraph editor and an isolated browser draft for the RKE comparison. Margin's later standalone editor is described above. Physical phone keyboard and selection behavior, production authorization, and Raw storage policy still need deployment testing.

The installed Pushwork release also carries moderate npm audit findings through its file-matching dependencies. The experiment uses a loopback relay and synthetic files.
