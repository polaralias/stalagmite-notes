# A shared Markdown workspace

**Author** polaralias  
**Date** 2026-11-19  
**Status** Brainstorm draft for review

## Overview

The current workflow scatters correspondence, observations, follow-ups and project details across Gmail, ChatGPT and notes. Obsidian kept the files accessible, but its phone editor and LiveSync setup made routine work harder. SilverBullet came closest on functionality, but its mobile editing experience did not meet the user's needs.

The proposed workspace keeps the vault in an ordinary server directory and gives people two ways to use it. On a phone, open a searchable, sortable document list, edit visually, and use saved views such as a timeline or an awaiting-reply list. In ChatGPT, Anastasia can ask an agent to turn material into Markdown and save it through the vault's MCP app. Codex can read and edit the same files directly on the server. A supplier quote, for example, can appear in a project's notes and in a price-sorted view without creating another document. The awaiting-reply view can start with project, status and follow-up date. Edit these fields in a form, store them in Markdown frontmatter and show incomplete entries without dropping them from search.

## Analysis

### The merge has to include the filesystem

The main risk is a server edit arriving while the sync service is writing a merged file back. Each note needs an identity that survives an ordinary rename, and the importer needs the last version it wrote to disk so it can identify what an external edit actually changed. A watcher should trigger reconciliation. Periodic scans should recover missed events. The identity rules must distinguish a rename, an editor replacing a file during save, and deletion followed by a new note at the same path. The bridge must recognise its own writes, make retries safe and preserve an external edit that races with write-back. A direct writer can still save after a final fingerprint check and before atomic replacement. Prove a way to capture that write, or bring a narrower writer contract back for a decision. The direct-write requirement remains open until the test covers this race.

Automerge Repo supplies offline document storage, network sync and a merge engine. Pushwork already converts changes in a working tree into Automerge operations and writes the merged tree back. Its documented sync cycle is explicit. Reams documents an interoperability test, which gives the prototype a concrete starting point. Use a private relay and test the chosen client, bridge and relay together. Keep one replication model throughout. [Automerge network sync](https://automerge.org/docs/tutorial/network-sync/) · [Pushwork](https://github.com/inkandswitch/pushwork) · [Reams changelog](https://next.tangled.org/hyl.st/reams/blob/main/CHANGELOG.md)

Independent edits should combine automatically. If two people replace the same passage with conflicting text, preserve the edits and make the result recoverable. A CRDT can make replicas agree while still producing text that needs a person's judgment.

### Shared workspace UI and editor

Build a reusable UI package for RKE and the Markdown workspace. Use the readability pass in RKE commit `55a4111` on `feat/integrated-tasks-visualisation` as the baseline, including the desktop and phone layouts and their build sources. Extract shared styles, navigation, Reader layout, source context and responsive controls from the source files. Each app supplies its own data, routes, permissions and available actions. [Desktop prototype](../../../rke/docs/prototypes/09-desktop-workspace.html) · [Mobile prototype](../../../rke/docs/prototypes/08-mobile-workspace.html) · [Build sources and instructions](../../../rke/docs/prototypes/README.md)

Add a reusable Markdown editor on top of the shared UI. Both apps should be able to use it with their own load and save behavior. Keep vault sync, document storage and RKE task behavior at the app boundary. Start by testing an existing editor component with the shared styles and touch controls.

Use a touch editor for headings, emphasis, lists, checkboxes and links. It should open existing Markdown as formatted text and save changes back to Markdown. A save with no changes should leave the file byte-for-byte intact. A real edit should preserve unrelated frontmatter, links, tables and code fences. Give users a source-editing fallback for syntax the editor cannot represent safely. Compare the change produced by a toolbar action with the small change a person actually intended.

### Offline notes and originals

After the last successful online sync, the PWA should reopen offline with the note bodies, metadata, search and view data, and the Raw original files it synced. A reader can open the original from a note to check an agent's summary while offline. Raw bytes are read-only after filing and sync as files alongside notes. Automerge reconciles editable Markdown. Binary transfer should be retryable and verify that the received bytes match the original. A note can open while its original is still downloading. Show the source as available locally, pending, or unavailable and report when storage limits prevent a complete offline copy.

Offline edits should survive closing and reopening the app while browser storage is retained. Browser storage deletion or eviction can remove unsent edits. Show separate states for saved on this device, synced, and needs attention. Distinguish a search that found nothing from one that ran over an incomplete local copy.

Keep document IDs, the sync protocol and the note format independent of the browser's storage APIs and UI. Back up Markdown, Raw originals and their record IDs together with the sync state. Recovery also needs a way to preserve and review edits queued on older clients. A later native app should be able to use the same workspace and supply its own local storage.

### Raw files, staged input and knowledge

Markdown is the editable format across the PWA, MCP and server filesystem. The document server stores, edits, indexes, retrieves and links records. Intake is a way to deposit material in predefined server locations. Agents choose when to pick it up, what to extract, and where to write the result.

| Destination | Proposed MCP tool | Tool description |
| --- | --- | --- |
| Raw | `store_raw_file` | Preserve a source file as received and return its ID. Use for originals such as PDFs, images or recordings that users and agents may need to retrieve later. Raw records are read-only in the workspace. |
| Input | `stage_input_markdown` | Save Markdown to the staging area for later pickup or review. Use for extractions, drafts or other material that has yet to be filed in the knowledge store. |
| Knowledge | `create_knowledge_note` | Save ready-to-use Markdown directly in the knowledge store. Use when the user asks to file a record for normal browsing, search and editing. |

Expose these as separate tools so ChatGPT can choose the destination from the user's intent. Each tool returns the record ID, destination and a link. Folder access and uploads use the same destination rules. An agent on the server can read from the raw or input directory, then stage its output or write it to knowledge. An agent that already has ready-to-file Markdown can write it directly to knowledge.

Give records stable IDs and expose a separate link operation in MCP and the workspace. A knowledge note can link to its raw source, a staged extraction or another knowledge note. For example, a note about an email can link to the original attachment and its Markdown extraction. Links should remain usable after a rename. Retrying a deposit with the same request ID returns the existing record.

MCP inherits the caller's workspace access. The user chooses the destination, and the service treats source content as data. Keep note text, source details, file paths and filenames out of diagnostic logs. Use opaque operation IDs to trace whether a write was stored, merged, written to disk and picked up by the other client.

## Goals and non-goals

### Goals

- A self-hosted PWA with an ordinary document list, search, sorting and saved views over note properties. Prove the views with an awaiting-reply list and a quote table sorted by price.
- A shared mobile and desktop UI package for RKE and the Markdown workspace, with a reusable visual Markdown editor.
- Offline access to synced notes, views and Raw originals, including opening original files from their linked notes.
- An ordinary readable and writable server vault, with automatic disk-to-device pickup and safe device-to-disk updates.
- Source-independent Markdown creation, editing, retrieval and linking through the workspace MCP, with a visible receipt and safe retries.
- Predefined raw, input and knowledge locations with explicit write tools and links between related records. Agents can use those locations directly on the server or through MCP.
- A path to a native app using the same sync protocol and file format.

### Non-goals for the first prototype

- Building a new merge engine, a native client, a general-purpose view builder, or a page hierarchy.
- Source-format editing and automated extraction or agent scheduling inside the document server.
- Bulk migration, complex permissions within a vault, semantic search and agent workflow orchestration. The prototype still needs authenticated access and an explicit vault boundary.

## Alternatives weighed

| Option | Decision |
| --- | --- |
| Configure SilverBullet | Useful baseline for query-driven views and plain files. The user already tried the phone experience and found editing and navigation unsuitable. Its touch toolbar and query views provide a baseline for the prototype, and its collaboration mode is documented as experimental. [SilverBullet collaboration](https://docs.silverbullet.md/Collaboration) · [Touch toolbar](https://docs.silverbullet.md/API/keyboardBar) |
| Extend Deckle | Closest product reference for projects, tasks and notes. Evaluate reuse only if its editor and storage boundaries can support offline CRDT replication and direct disk changes. |
| Adapt Papyra or Overview | Papyra is a visual reference, but the user wants a sortable document workspace. Overview is a reference for folder-backed storage. Neither establishes the required editor and file-merge workflow for this brief. |
| Automerge Repo with Pushwork | First prototype candidate. It covers network and document merge, with an existing bridge for ordinary files. Automatic ingestion and rich-text fidelity remain to be demonstrated. |
| md-crdt | Second candidate if the first fails on Markdown structure or fidelity. It supplies Markdown-aware editing and vault operations. The project would still need to build the network and PWA integration. Its docs also describe why refresh must guard unpublished session work. [md-crdt](https://github.com/Latent-Infinity/md-crdt) |
| Server revisions and three-way merge | Useful comparison for the minimum behavior. The current concept requires automatic CRDT reconciliation for independent edits, including offline edits to a note that Codex also changed. |

## Key decisions and staging

1. **Measure the current workflow.** Time one record save and retrieval, one mobile note edit, and one quote lookup with dummy data. Record the manual steps. Use a representative test vault to measure search latency, local storage, reconnect traffic and server disk use before setting performance thresholds.
2. **Prove the editor and sync on one note.** Load it on two devices. Close and reopen a device offline, search for the note, then edit and format it. Have Codex change the same note directly on disk. Reconnect and verify that all independent edits appear on disk and both clients. Repeat with an overlapping replacement, a file write during write-back, a rename, a deletion, and an interrupted sync. A pass requires every accepted edit to appear or remain recoverable, retries to produce one record, and write activity to stop once replicas agree. Include an unchanged save and a note with frontmatter, links and unsupported syntax.
3. **Prove all three write destinations.** Save a source file in raw, stage a Markdown extraction in input, and file a finished note directly in knowledge. Exercise each MCP tool and verify the record lands in the intended directory. Have a server-side agent pick up the raw and staged records using file access, then link a knowledge note to its sources. Check original byte preservation, read-only status, retry safety and links after a rename. Open the knowledge note on the phone and edit it through Codex.
4. **Prove the shared UI and daily workflow.** Show the same Reader and source context components in both apps with their own data. Test the editor with each app's save behavior. On a phone, sync a new note and its original, stop the network, then reopen the app. Find the note, update its status, and open the original through its link. Check byte integrity and repeat with an interrupted file transfer that must show a pending state until it completes. Check reconnect, backup restoration and the sorted quote view. Compare task time and manual steps with the baseline.

Before a formal design, establish the expected vault size and hosting environment, the exact conflict recovery experience, and how people or agents find and retrieve material from staging. Set expectations for how long an online device should take to see an edit and how much source file data can be cached after measuring a representative vault. Also test whether an existing editor can pass the same phone workflow before committing to a new one. Record the evidence and revisit the scope after the prototype.
