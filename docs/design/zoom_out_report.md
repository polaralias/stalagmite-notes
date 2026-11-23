# Stage 5 — Initial zoom-out review

Target: concepts_brief.md, lines 1–82. Reviewer: EGM zoom-out. Context: all six approved source snapshots, RKE revision 07, and RKE commit 2426ae1.

| ID | Priority | Brief lines | Finding and proposed action |
| --- | --- | --- | --- |
| Z1 | Blocker | 15–21, 53, 71, 78 | Move the headless write-back race test to the start. Force a direct file write between the bridge's final check and replacement on the intended filesystem. Test the actual Codex save pattern and recovery after restart. Keep stock Pushwork as the first candidate. If it loses a write, bring back the smallest required bridge change or writer contract. |
| Z2 | Major | 19, 71, 78 | Pin and prove an exact Pushwork version, backend, relay, file-document shape and browser adapter. Pushwork's Subduction and VFS defaults require interoperability evidence beyond the Automerge tutorial's WebSocket example. Reams provides a tested reference configuration. Verify that vault access applies at the peer boundary. |
| Z3 | Major | 31–45, 54–55, 79 | Define what replicates. Keep raw originals available via authenticated links and explicit caching. Decide whether the PWA needs staged Markdown. Limit the synced root to its intended contents to avoid copying raw binaries. |
| Z4 | Major | 23–27, 51–52, 68–72, 78–82 | State the custom mobile-first UI direction, with a source-preserving editor component where feasible. Borrow RKE's navigation, focused reading and source context, Reams's source-aware interaction, and SilverBullet's context-sensitive touch controls. Evaluate localized formatting before committing to an editor. |
| Z5 | Minor | 72, 80 | Revisit md-crdt only for demonstrated Markdown fidelity or structural merge failures. Its vault integration and host-supplied transport leave the direct writer race open. |
