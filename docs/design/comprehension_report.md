## What this proposes

A self-hosted Markdown workspace keeps editable records in an ordinary server directory. A phone web app can browse, search, sort and edit notes offline, ChatGPT can deposit and link records through MCP, and Codex can edit the same notes directly on disk. Raw originals, staged Markdown and filed knowledge have distinct destinations. The first prototype tests whether Automerge Repo and a file bridge can reconcile phone and server edits, including edits that arrive during write-back, while preserving Markdown outside the user's change. Direct filesystem writing remains an open requirement until the prototype demonstrates how the bridge preserves an edit made during that race.

## How the existing system works, per this document

Correspondence, observations, follow-ups and project details are currently spread across Gmail, ChatGPT and notes. Obsidian kept the files accessible, but the phone editor and LiveSync setup made everyday work harder. SilverBullet came closest to the desired features and still fell short for mobile editing and navigation. The brief proposes timing a record save and retrieval, a phone edit and a quote lookup to establish a measurable baseline.

## Findings

**Major · Raw files, staged input and knowledge, and Goals and non-goals**  
The brief describes MCP inheriting workspace access, authenticating access to the vault, and allowing direct server access to the same locations. A new reader cannot tell whether filesystem users are trusted operators with independent permissions or callers subject to the same workspace rules as MCP. This matters for the proposed raw read-only test. The text should say whether that guarantee covers filesystem writes and identify what enforces it at each entry point.

**Major · The merge has to include the filesystem, and Key decisions and staging, step 2**  
The prototype passes when every accepted edit appears or remains recoverable. The brief distinguishes device saves from synced saves, but leaves the acceptance point for direct writes and the minimum evidence of recovery unclear. Two reviewers could disagree about whether bytes present only in internal sync history qualify as recoverable. Define which edits the test counts and what a person must be able to retrieve, especially for the write-back race and overlapping replacements.

**Major · Raw files, staged input and knowledge**  
Each deposit returns a link, and a separate operation links one record to another. The reader cannot tell whether the receipt link is the same stable reference stored in a Markdown note or whether it points to a workspace screen or another destination. Explain what each link lets a person or agent open, where a cross-record link lives, and which link types the rename test covers.

**Nit · Overview**  
Anastasia appears once without an introduction. Identify her role in the example or refer to the person using ChatGPT consistently with the rest of the brief.

**Nit · Alternatives weighed**  
Deckle, Papyra and Overview have short descriptions of their relevance but no identifying links. Link each reference so a new team member can locate the intended product or project.

**Nit · Editing and offline use are part of the same test, and Key decisions and staging, step 4**  
The offline behavior explains that opening an original requires its bytes to have been cached. The daily workflow asks the reader to reopen offline and repeat the local actions, including following a source link, without saying whether the test intentionally warms the cache. Name the cached case and the expected outcome when the original has never been cached.
