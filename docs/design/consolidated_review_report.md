# Consolidated review — A shared Markdown workspace

**Target** [Concept brief](concepts_brief.md), lines 1–82  
**Author of the brief** polaralias  
**Review date** 2026-11-19

## Recommendation

Keep Automerge Repo and stock Pushwork as the preferred combination. Build the workspace interface around the phone workflows, with RKE as a design reference. Before doing that, prove that the actual server filesystem, Pushwork version and browser peer can preserve a Codex edit even when it lands during sync write-back. The documentation establishes the parts of the system. The combination still needs an end-to-end test with this vault.

## Decisions after review

- **Sync Raw originals.** People need the original file alongside the note so they can check an agent's summary without a connection. Replace the review's optional-cache assumption in A3 and A5 with Raw byte sync. Use authenticated, retryable file transfer alongside the Markdown CRDT. Track whether each original is available locally, pending or unavailable. The acceptance test opens a synced original after an offline restart and verifies its byte integrity. Device storage limits and the binary transport still need to be specified.
- **Share the workspace UI with RKE.** Replace the review's standalone workspace direction in A6 with a UI package used by both apps. The baseline is RKE commit `55a4111` on `feat/integrated-tasks-visualisation`, which contains the later mobile and desktop prototypes, the contrast study and their build sources. Extract the common components and add a reusable Markdown editor on top. Each app supplies its own data and save behavior. Verify reuse by rendering the shared Reader in both apps and testing an edit through both save paths. [Desktop prototype](../../../rke/docs/prototypes/09-desktop-workspace.html) · [Mobile prototype](../../../rke/docs/prototypes/08-mobile-workspace.html)

The findings below record the original review. Carry these decisions into the feature-spec pass.

## Review coverage

| Stage | Result |
| --- | --- |
| 5 · Initial zoom-out | [Report](zoom_out_report.md) |
| 6 · Comprehension | [Report](comprehension_report.md). The reviewer reconstructed the proposal from the brief alone. |
| 7 · Critic | [Report](critic_report.md) |
| 8 · Intermediate zoom-out | [Report](intermediate_zoom_out_report.md) |
| 9 · Implementation readiness | No detailed implementation plan exists in the target. The brief includes staging notes. |

Stages 5, 7 and 8 used six approved source snapshots. The reviewers also drew on the [revision 07 prototype](../../../rke/docs/prototypes/07-workspace-contrast.html) and inspected the earlier UI work in local commit `2426ae1`. Revision 07 is in the working tree. The review left the code, prototype and concept brief as it found them.

## Reuse decisions to carry into the feature spec

| Reference | Reuse direction |
| --- | --- |
| [Automerge](https://automerge.org/docs/tutorial/network-sync/) | Adopt its CRDT, offline document storage and replication stack. Select the adapter against the chosen Pushwork backend. |
| [Pushwork](https://github.com/inkandswitch/pushwork) | Try the stock file bridge first. Preserve its model if it passes fixed-version interoperability and disk-race tests. Own scheduling, access policy and recovery where the bridge leaves them to the application. |
| [Reams](https://next.tangled.org/hyl.st/reams/blob/main/CHANGELOG.md) | Reuse its interoperability and Markdown-fidelity test ideas. Verify the specific backend and document shape it tested. |
| [SilverBullet collaboration](https://docs.silverbullet.md/Collaboration) and [keyboard bar](https://docs.silverbullet.md/API/keyboardBar) | Borrow the visible recovery of overlapping edits and contextual phone actions. The collaboration model is a comparative baseline. |
| [md-crdt](https://github.com/Latent-Infinity/md-crdt) | Borrow its fidelity cases for source preservation, frontmatter and structure. Reconsider the engine if measured failures require structured merge. |
| [RKE revision 07](../../../rke/docs/prototypes/07-workspace-contrast.html) | Borrow the Reader's content hierarchy, search and navigation, clear selection, focused reading and easy access to source evidence. Adapt the interactions to a phone and keep the toolbar close to the on-screen keyboard. |

## Findings and next actions

| ID | Priority | Design change | Evidence needed | Source findings |
| --- | --- | --- | --- | --- |
| A1 | Blocker | Specify the accepted direct-write behavior and the smallest change allowed if stock Pushwork cannot preserve it. Define which write counts as accepted, and how an exact losing version can be retrieved. | Pause the bridge after its last disk check, make a Codex-style save, release write-back, then restart. Verify both edits are present or exportable through a documented recovery path. Repeat with the intended atomic-save pattern. | Z1, C1, C4, Z8.1, comprehension: accepted and recoverable edits |
| A2 | Blocker | Make one documented sync stack the candidate. Pin the Automerge/Pushwork versions, backend, vault shape, text representation, browser adapter and private relay. | A minimal browser peer and stock Pushwork create, edit and rename the same fixture in both directions. Verify stable IDs, valid Markdown and denial of a peer with no vault access. | Z2, C2, C3, Z8.1 |
| A3 | Blocker before real data | Define the three write destinations and their access policies. Separate raw byte storage from the Markdown replication root. Define the reach of the server process, local agents, MCP callers and browser sessions independently. | Every tool deposits only in the intended destination. A denied caller cannot retrieve a raw file by ID or link. A response lost after persistence can be retried without creating another record, and a reused request ID with different material is rejected. | Z3, C3, Z8.2, comprehension: access and raw read-only |
| A4 | Major | Specify record identity, stable links and the write lifecycle. Decide which link is stored in Markdown, which opens a UI, and what happens to a late offline edit after a delete. Define the minimum human recovery experience. | Verify rename, file replacement, copy, delete/recreate, and delete versus edit. Check both PWA and MCP links after a rename. Retrieve or export conflicting contributions without inspecting internal CRDT history. | C4, Z8.2–3, comprehension: links and recoverability |
| A5 | Major | Define offline coverage and freshness. Document device persistence, service receipt, disk publication and visibility to another client. Specify what happens to missing local originals, and keep a path to restore sync state alongside the folder. | Reopen cold in airplane mode and verify previously synced notes, search, and saved views. Follow links to one cached and one uncached original. Restore an older backup with a client edit still queued and verify that edit remains available for review or replay. | Z3, C4, C6, Z8.3, comprehension: offline source links |
| A6 | Major | Separate the custom workspace interface from the editor component. Make the first journey a searchable, sortable note list, a focused editor, and a way to open related sources. Define project, status and follow-up date for the awaiting-reply view and numeric price/currency for quote sorting. | On a phone with the keyboard open, search, navigate, edit metadata, format a paragraph, undo and open the related source. Run the same Markdown corpus through a source-backed editor and any serialization-based candidate. Verify untouched frontmatter, links and unsupported content. | Z4, C5, C6, Z8.4 |
| A7 | Major | Give the feature spec a component/data-flow view, a short risk and operating limits section, and decisions listed separately for workspace, editor, sync and file bridge. | A reader can locate the authority for each write, tell what replicates, and read how the system responds if the bridge, relay or browser storage fails. Fill in pilot bounds from observed search, reconnect, vault size and storage data. | Z5, C6, C7, C8, comprehension: existing workflow |
| A8 | Major | Render imported Markdown as inert content across the browser and offline cache. Apply the same policy regardless of whether the source was a direct file edit, MCP or another device. | Open an imported note with active HTML and remote image references in the real PWA. Reading the note should execute no embedded content or initiate a request to a remote origin. | Z8.4 |

## Suggested order for the feature-spec pass

1. State the accepted workflows and boundaries. Include the last-synced offline copy, Raw/Input/Knowledge, ordinary filesystem access, MCP receipts and stable links.
2. Draw one path for each writer and show what state lives on the device, the relay and the server. Specify acceptance, publication and recovery outcomes.
3. Put two small technical tests ahead of editor work. First prove wire and file schema interoperability. Then force the direct-write race on the intended host. Use synthetic data until access and restore tests pass.
4. Draft the phone workflow with the RKE Reader as reference, then run an editor comparison and one real-phone task. Carry only the views needed to show why the app is useful.
5. Start from one private vault and host, two phones, one MCP caller and one direct Codex writer. Use Knowledge-only browser replication as the pilot assumption. Keep Raw outside the CRDT, make offline file availability explicit, and revisit Input replication if the phone workflow needs it.

The brief remains the review target. These proposals are ready for discussion before the feature-spec pass. No sync, editor or authorization guarantees were tested in a running system.
