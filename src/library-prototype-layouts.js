const slot = name => `<div data-slot="${name}"></div>`;
const icon = name => `<i class="ph ph-${name}" aria-hidden="true"></i>`;
const button = (command, label, glyph) => `<button type="button" class="work-button" data-command="${command}"
  ${command === 'library' ? 'aria-haspopup="dialog"' : ''}>${icon(glyph)}${label}</button>`;
const stamp = (label, glyph) => `<span class="work-mark">${icon(glyph)}<strong>${label}</strong></span>`;

const prose = () => slot('editor') + slot('source') + slot('recordBody');
const heading = () => slot('title') + slot('date');
const context = () => slot('outline') + slot('sources');

export const prototypeLayouts = {
  folders: {
    label: 'Folders',
    shell: `
      <header class="folders-header">
        ${stamp('Workspace', 'folder')}
        ${button('browse', 'Folders', 'folder')}
        ${slot('views')}
        <div class="work-header-end">${slot('account')}${slot('capture')}${slot('chooser')}</div>
      </header>
      <main class="folders-home" aria-label="Folder browser">
        <section class="folder-board">
          ${slot('folderHeading')}${slot('folders')}${slot('saved')}
        </section>
        ${slot('index')}
      </main>
      ${slot('reader')}
    `,
    reader: `
      <header class="work-record-bar">${button('browse', 'Back to folders', 'folder')}${slot('path')}${slot('actions')}</header>
      ${slot('status')}${slot('panel')}${slot('empty')}
    `,
    note: `
      <article class="folder-note">
        <header>${heading()}</header>
        ${slot('inlineOutline')}${slot('sourceJump')}${slot('draftFields')}${slot('toolbar')}${prose()}
      </article>
      <aside class="folder-note-context" aria-label="Note context">${context()}</aside>
    `
  },
  timeline: {
    label: 'Timeline',
    shell: `
      <header class="timeline-header">
        ${stamp('Timeline', 'list-bullets')}
        ${button('library', 'Collections', 'folder')}
        <div class="work-header-end">${slot('account')}${slot('capture')}${slot('chooser')}</div>
      </header>
      <div class="timeline-feed">${slot('index')}</div>
      ${slot('reader')}
    `,
    reader: `
      <header class="timeline-note-bar">
        ${button('browse', 'Timeline', 'list-bullets')}${slot('path')}${slot('status')}${slot('actions')}
      </header>
      ${slot('panel')}${slot('empty')}
    `,
    note: `
      <article class="timeline-paper">
        <header>${slot('date')}${slot('title')}</header>
        ${slot('draftFields')}${slot('toolbar')}${prose()}
        <footer class="timeline-footnotes">${slot('inlineOutline')}${slot('sourceJump')}${slot('sources')}</footer>
      </article>
    `
  },
  workbench: {
    label: 'Workbench',
    shell: `
      <header class="bench-header">
        ${stamp('Workbench', 'file-text')}
        ${button('library', 'Open note', 'folder')}
        <div class="work-header-end">${slot('account')}${slot('capture')}${slot('chooser')}</div>
      </header>
      ${slot('reader')}
      <footer class="bench-status">${slot('path')}${slot('status')}${slot('connection')}</footer>
    `,
    reader: `
      ${slot('panel')}${slot('empty')}
    `,
    note: `
      <header class="bench-document-header">
        <div>${heading()}</div>${slot('actions')}
      </header>
      ${slot('draftFields')}
      <div class="bench-panes">
        <section class="bench-source" aria-label="Markdown source">
          <h2>Markdown source</h2>${slot('source')}
        </section>
        <article class="bench-render">
          <h2 class="bench-preview-heading">Live preview</h2>
          ${slot('toolbar')}${slot('editor')}${slot('recordBody')}
        </article>
      </div>
      <footer class="bench-note-context">${slot('inlineOutline')}${slot('sourceJump')}${slot('sources')}</footer>
    `
  },
  catalogue: {
    label: 'Catalogue',
    shell: `
      <header class="catalogue-header">
        ${stamp('Catalogue', 'stack')}
        <div class="work-header-end">${slot('account')}${slot('capture')}${slot('chooser')}</div>
      </header>
      <main class="catalogue-home" aria-label="Note catalogue">
        <div class="catalogue-tabs">${slot('views')}${button('library', 'Folders', 'folder')}</div>
        ${slot('index')}
      </main>
      ${slot('reader')}
    `,
    reader: `
      <header class="catalogue-sheet-bar">${button('browse', 'Close note', 'x')}${slot('path')}${slot('status')}</header>
      ${slot('panel')}${slot('empty')}
    `,
    note: `
      <article class="catalogue-document">
        ${heading()}${slot('actions')}${slot('draftFields')}${slot('toolbar')}
        ${slot('inlineOutline')}${slot('sourceJump')}${prose()}
        ${slot('sources')}
      </article>
    `
  },
  reader: {
    label: 'Reader',
    shell: `
      <header class="book-header">
        ${button('library', 'Library', 'book-open')}
        ${slot('path')}
        <div class="work-header-end">${slot('account')}${slot('capture')}${slot('chooser')}</div>
      </header>
      ${slot('reader')}
      <footer class="book-controls">${slot('actions')}${slot('status')}</footer>
    `,
    reader: `
      ${slot('panel')}${slot('empty')}
    `,
    note: `
      <article class="book-page">
        <header>${heading()}</header>
        ${slot('inlineOutline')}${slot('sourceJump')}${slot('draftFields')}${slot('toolbar')}${prose()}
      </article>
      <aside class="book-margin" aria-label="Note context">${context()}</aside>
    `
  }
};
