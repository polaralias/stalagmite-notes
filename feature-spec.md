# Markdown workspace feature contract

Author: polaralias  
Baseline: [Concept brief](docs/design/concepts_brief.md) and [review decisions](docs/design/consolidated_review_report.md#decisions-after-review)

## Acceptance

| Scenario | Expected behavior |
| --- | --- |
| Edit a note offline while Codex edits its file | Automerge merges independent operations from their shared base. After reconnect, both edits reach the phone and the working file. A save that races with file replacement also remains recoverable after restart. The latter tests the filesystem bridge. |
| Replace overlapping text or edit a deleted note | Preserve enough history to retrieve the competing text through the workspace. A merged string can still require a person's judgment. Automatic detection and presentation of these cases remain to be proved. |
| Read a linked original offline | The file sync layer delivers unchanged Raw bytes and verifies integrity. The link opens after an offline restart. Pending transfer, unavailable file, and available locally are distinct states. |
| Use the workspace on a phone | Read and format Markdown, undo a formatting action, follow a source link, and return to the same note. Unchanged or unsupported syntax outside the edit survives. |
| Use a standalone workspace | The folder sidebar, document list, full-note editor and source panel run without an RKE checkout. RKE commit `55a4111` is a visual reference. |
| Move a note between real folders | The note appears in the new folder and existing links keep resolving to the same record. Preserve its workspace ID marker when moving it on disk. |
| Verify a competing save | Compare current and recovered Markdown, and download the recovered bytes without replacing the note. |

## Access and addressing

Use the existing Raw, Input and Knowledge boundaries. MCP has a separate destination-specific tool for each. It authenticates callers and enforces the permissions of the workspace. Trusted local operators and Codex use filesystem permissions. The vault stores Raw files read-only after filing, Input as staged Markdown, and Knowledge as editable Markdown. An agent may file prepared Markdown directly into Knowledge. A stable record ID links the note to its original or related records through a rename. The phone syncs Knowledge and linked Raw originals. Input discovery starts through MCP and the server folder.

The spike uses synthetic files and a loopback-only relay. Production relay and Raw authorization, offline storage limits, and backup policy remain design decisions. It exercises the behavior boundaries before a full application build.

## Decision after the spike

Automerge remains the merge engine. Both branches must enter its history before it can reconcile them. Stock Pushwork lost a late direct file write in the forced race and reassigned the document URL on a filesystem rename. The product still requires direct file access. [Stock experiment](docs/development.md#what-the-stock-experiment-established)

The first slice journals the publication, displaces the exact file under its current path, and creates the destination only if it is still absent. The displaced bytes remain retrievable if they differ from those seen during scanning. Disk imports use line-anchored edits against the last projected Automerge revision. A persisted record ID marker ties filesystem renames to the same workspace link and document. [First-slice behavior](docs/development.md#first-slice-behavior)

## Shared UI boundary

The live Reader uses the Workspace UI package extracted in resources commit `70ef346`. The [earlier Reader shell](packages/workspace-ui/package.json) supports the legacy comparison. The full-note editor and library still live in this app.

| Owner | Contract for the next slice |
| --- | --- |
| Workspace UI | Shared typography, responsive pane layout, navigation and list controls, source panel, and selection controls. The caller supplies labels, items, state and actions. |
| Markdown editor | A reusable visual editor and Markdown source mode, including the formatting controls. The caller supplies Markdown and receives the edited Markdown and dirty state. Both blank and existing notes use the same editor and preserve untouched Markdown. |
| Markdown workspace | Owns folder discovery, Raw/Input/Knowledge policy, note IDs, routes, permissions, save and move requests, sync and recovery. |

Extract the editor and the controls used by the create and move journeys as part of building those journeys. Keep the interface small and verify that a fixture can mount and edit a note independently of this app's server and data model. A later app can supply its own data and persistence.

## Create and move notes

| Journey | Expected behavior |
| --- | --- |
| Open New note | Open a blank note in the main editor pane, also on mobile. Show a title field, the full visual editor and source mode, a destination picker, and Save and Cancel. Preselect the open Knowledge folder, or Input when creating from the Input inbox. Proposed default from All notes is the Knowledge root. |
| Pick a destination | Select Input, the Knowledge root or an existing nested Knowledge folder. Show the full path so identically named folders can be distinguished. Include eligible empty directories found on disk. Refresh the choices if a folder disappeared and keep the draft intact. |
| Save the note | Use the same destination-specific operation as MCP. Stay in the editor if a save fails. Retry an unchanged submission safely. After creation, show the new record and its folder and use its stable link. Keep the creation draft on the device until an online submission succeeds. Autosave existing notes during editing and before navigation. |
| Move a filed note | A Knowledge note has a Move action that opens the same folder chooser. Change the actual file location within Knowledge. Keep the filename, note ID, Automerge history, source links and existing URLs. The new folder appears in the sidebar and on a second client after refresh. Use an online move for the pilot. |
| Handle a race or conflicting destination | Refuse a stale or occupied destination without overwriting another file. Coordinate the move with guarded write-back and preserve a racing direct edit. After interruption and restart, reconcile the intent to one authoritative path and keep any competing bytes available for recovery. |

Input remains a staging destination. Filing a staged record into Knowledge is a separate workflow from moving a filed note. Raw originals remain read-only.

## Note and Source workflows

| Journey | Expected behaviour |
| --- | --- |
| Find and file a note | All shows notes in every folder. Notes root shows unfiled notes and accepts drops. Dragging to a folder uses the same guarded move as the folder picker. |
| Rename or delete an owned note | Rename changes the Markdown filename and retains the ID and title. Confirmed deletion moves the file to the Deleted mount. After 30 days the vault moves it into the archive, with indefinite retention and host recovery. |
| Use mobile Details and Sources | The app keeps controls within safe-area insets, aligns folder expanders with their rows, and keeps original-file actions compact. Quote details explain the currency used with price. |
| Receive or share content | A supported installed PWA opens shared text and URLs as a draft and saves shared files to Source after confirmation. A note can be shared through the native chooser, printed, or exported as Word or PDF with its images. |
| Work with document images | DOCX intake keeps the original and produces Markdown with image references. A missing media content type can be repaired in a temporary copy. Standalone images queue OCR. Embedded images use per-image OCR through the UI, API and MCP, with a separate Data record linked to the Source and image. |
| Monitor related notes | Explicitly marking a note reviewed starts shared review tracking. The reviewer, timestamp and monitored notes are visible to collaborators. Later revision changes show which monitored notes changed and which stayed current. |

See [the hosted vault guide](docs/hosted-vault.md) for storage paths, the API and MCP contracts, and server recovery.

## Private pilot and finalisation

The current preview is a loopback demo with disposable data. The private pilot is a persistent, authenticated vault on the intended host. Use a small set of synthetic notes, a physical Android phone, one direct filesystem writer and one MCP caller.

1. Review the changes to this contract in a focused EGM review. The review should pressure-test the package boundary, lost responses and disappearing folders, a move racing a Codex save, and the browser, file and MCP access boundaries. The earlier review still supplies the sync and storage findings.
2. Verify full-editor creation, selection of a nested or empty folder, cancel and retry, move into a folder and back to root, stable links and unchanged bytes after a move, and recovery after a forced move interruption. Test the shared editor independently of the vault.
3. Verify authorization on the intended host for the browser, WebSocket relay, Raw file downloads and ChatGPT MCP. Repeat the direct-write race and backup restore on that host before using real data.
4. Measure cold startup and repeat the create, format, move and offline reopen journeys on a physical Android phone. The current simulated mobile cold load is the performance baseline. Use the pilot to decide when the daily workspace is ready for real notes.
