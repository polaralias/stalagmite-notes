# Split prototype

This is a standalone polish pass on the supplied Split design. It uses the workspace's Markdown editor and frontmatter helpers. The sample vault follows the prototype's Notes, Data, and Sources workflow.

Run `node prototypes/split/build.mjs` from the repository root to generate `local-docs/Notes app - Split polished.html`. Open that file in a browser. The HTML includes the styles and editor and can run offline.

Notes, folders, views, and up to twelve previous Markdown versions per record are stored in the browser. Attached originals are stored in IndexedDB. Text and Markdown originals can be staged as Data. Other files can be downloaded and linked to a manual Data entry. Vault sync and competing-file recovery belong to the live vault. Account sharing and automatic extraction belong to the hosted setup.

On a phone, open an item from the library. The back arrow returns to the library, and the menu button opens it as a panel over the current item.

Use the close button to clear the reading pane, or click the selected row again on desktop. Linked items open in Visual mode. The Notes library keeps Saved views, Filters, and Folders separate. Pinned, Priority, and Tags are grouped inside Filters.

Note exports use YAML frontmatter with an OKF-style `type`, `title` (shown as **Name**), and `description`. Priority and tags are top-level fields, and tags use a YAML list. Existing local notes are updated when opened in the new prototype. Markdown bodies and unrelated frontmatter fields are preserved.

Pin icons are [pin](https://pictogrammers.com/library/mdi/icon/pin/) and [pin-outline](https://pictogrammers.com/library/mdi/icon/pin-outline/) from Pictogrammers Material Design Icons, [licensed under Apache 2.0](https://pictogrammers.com/docs/general/license/).
