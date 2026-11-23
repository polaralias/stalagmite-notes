# Stage 8 — Intermediate zoom-out review

Target: concepts_brief.md, lines 1–82. Reviewer: independent EGM zoom-out. Reviewed stages 5–7, all six approved sources and relevant RKE prototype and commit material.

| ID | Priority | Prior findings | Finding and proposed action |
| --- | --- | --- | --- |
| Z8.1 | Blocker | Z1–Z2, C1–C2 | Run the two-way interoperability and forced direct-write race as a headless gate before building the phone UI. Record the supported host, filesystem and writer behavior. Treat a protocol mismatch and a lost file write as different failures. |
| Z8.2 | Blocker | Z3, C3, comprehension | Use one access and replication matrix for browser, relay peer, MCP caller and filesystem identities. Pilot with knowledge-only replication, server/MCP staging and authenticated raw sources that a phone can cache explicitly. Specify receipt destinations, stable stored links and the outcomes of retries. |
| Z8.3 | Major | C4, C6, comprehension | Give all tests one set of observable states from device save to cross-device visibility. Require human retrieval of competing content. Check identity through ordinary file lifecycle changes, offline search coverage and restore with older queued edits. |
| Z8.4 | Major | Z4–Z5, C5, C7 | Build a custom phone workspace and trial an existing source-preserving editor. Borrow RKE's Reader layout and evidence, Reams's editing and interoperability tests, and SilverBullet's contextual controls and conflict presentation. Treat content from files, agents and peers as data in the browser. Render it without active HTML or automatic remote requests. |

Bound the feature spec to one private vault and host, two phones, one MCP caller, one direct Codex writer, two fixed views and one source-to-knowledge journey. Define user-visible behavior and recovery in the spec. Record exact technology pins and race instrumentation in the prototype evidence.
