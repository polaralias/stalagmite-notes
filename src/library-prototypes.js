import '@fontsource-variable/dm-sans';
import '@fontsource-variable/newsreader';
import { prototypeLayouts } from './library-prototype-layouts.js';
import './library-prototypes.css';

const aliases = { desk: 'folders', notebook: 'timeline', index: 'workbench', reference: 'catalogue', focus: 'reader' };
const colors = ['system', 'light', 'dark'];
const options = Object.entries(prototypeLayouts)
  .map(([value, { label }]) => `<option value="${value}">${label}</option>`).join('');

export function mountLibraryPrototypes(container, requestedLayout) {
  const initialLayout = Object.hasOwn(aliases, requestedLayout) ? aliases[requestedLayout] : requestedLayout;
  if (!Object.hasOwn(prototypeLayouts, initialLayout)) return false;
  const app = container.querySelector('.folio');
  const find = selector => app.querySelector(selector);
  const slots = {};
  for (const [name, selector] of Object.entries({
    capture: '[data-open-capture]', account: '[data-account]', views: '[data-views]',
    folderHeading: '.folder-heading', folders: '[data-folders]', saved: '[aria-labelledby="saved-views-heading"]',
    index: '.folio-index', reader: '.folio-reader', path: '[data-location]', actions: '.reader-actions',
    connection: '[data-connection]', status: '[data-save-status]', panel: '[data-note-panel]',
    title: '[data-title]', date: '[data-date]', outline: '[data-outline]', inlineOutline: '[data-phone-outline]',
    sourceJump: '.note-source-jump', draftFields: '[data-capture-fields]', toolbar: '.editor-toolbar',
    editor: '[data-editor]', source: '[data-markdown]', recordBody: '[data-record-body]',
    sources: '[data-sources]', empty: '[data-empty]'
  })) slots[name] = find(selector);
  slots.panel.className = 'work-note-panel';
  const legacyHeader = find('.folio-mobilebar');
  const legacyNav = find('.phone-navigation');
  const focusButton = find('[data-focus]');
  const media = matchMedia('(prefers-color-scheme: dark)');

  document.body.classList.add('prototype-library');
  app.classList.remove('desktop-shell');

  const chooser = document.createElement('div');
  chooser.className = 'prototype-controls';
  chooser.innerHTML = `
    <label><span class="work-sr">Layout</span><select aria-label="Prototype layout">${options}
      <option value="original">Original UI</option>
    </select></label>
    <label><span class="work-sr">Theme</span><select aria-label="Color theme">
      <option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option>
    </select></label>
  `;
  slots.chooser = chooser;
  const [layout, theme] = chooser.querySelectorAll('select');

  const more = document.createElement('details');
  more.className = 'prototype-more';
  more.innerHTML = '<summary>More</summary><div role="group" aria-label="Note actions"></div>';
  const menu = more.lastElementChild;
  for (const name of ['history', 'properties', 'share', 'move', 'restore-file']) {
    menu.append(find(`[data-${name}]`));
  }
  slots.actions.append(more);
  menu.addEventListener('click', event => {
    if (!event.target.closest('button')) return;
    more.open = false;
    more.firstElementChild.focus();
  }, { capture: true });
  document.addEventListener('pointerdown', event => {
    if (!more.contains(event.target)) more.open = false;
  });
  more.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !more.open) return;
    more.open = false;
    more.firstElementChild.focus();
    event.stopPropagation();
  });

  const drawer = document.createElement('dialog');
  drawer.className = 'folio-dialog work-library-dialog';
  drawer.setAttribute('aria-labelledby', 'work-library-title');

  const parking = document.createElement('div');
  parking.hidden = true;
  parking.append(legacyHeader, legacyNav, focusButton);
  const browse = legacyNav.querySelector('[data-phone-library]');

  function fill(root, markup) {
    root.innerHTML = markup;
    const used = new Set();
    for (const placeholder of root.querySelectorAll('[data-slot]')) {
      const name = placeholder.dataset.slot;
      placeholder.replaceWith(slots[name]);
      used.add(name);
    }
    return used;
  }

  function setLayout(value) {
    if (drawer.open) drawer.close();
    const { shell, reader, note } = prototypeLayouts[value];
    app.dataset.prototype = value;
    // Keep the real controls, editor and draft fields connected to their existing listeners.
    for (const node of Object.values(slots)) parking.append(node);
    const used = new Set([
      ...fill(slots.panel, note), ...fill(slots.reader, reader), ...fill(app, shell)
    ]);
    const drawerSlots = ['views', 'folderHeading', 'folders', 'saved', 'index'].filter(name => !used.has(name));
    fill(drawer, `
      <header><h2 id="work-library-title" tabindex="-1">Library</h2>
        <form method="dialog"><button type="submit" class="quiet">Close</button></form>
      </header>
      <nav aria-label="Collections">${drawerSlots.filter(name => name !== 'index')
        .map(name => `<div data-slot="${name}"></div>`).join('')}</nav>
      ${drawerSlots.includes('index') ? '<div data-slot="index"></div>' : ''}
    `);
    app.append(drawer, parking);
    const footer = app.querySelector('.work-record-bar,.timeline-note-bar,.catalogue-sheet-bar,.bench-status,.book-controls');
    if (!used.has('connection') && footer) footer.append(slots.connection);
    app.classList.remove('focus-mode', 'show-menu');
    slots.reader.classList.remove('focus-mode');
    // Some layouts keep the note in view and open the library as a separate surface.
    if (value === 'workbench' || value === 'reader') app.classList.add('show-note');
  }

  app.addEventListener('click', event => {
    const command = event.target.closest('[data-command]')?.dataset.command;
    if (command === 'library') {
      if (!drawer.open) drawer.showModal();
      const target = matchMedia('(max-width: 700px)').matches ? 'h2' : 'input[type=search]';
      (drawer.querySelector(target) ?? drawer.querySelector('h2')).focus();
    } else if (command === 'browse') {
      browse.click();
    }
  });
  drawer.addEventListener('click', event => { if (event.target === drawer) drawer.close(); });

  function setTheme() {
    const dark = theme.value === 'dark' || (theme.value === 'system' && media.matches);
    document.body.dataset.prototypeTheme = dark ? 'dark' : 'light';
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#171d1f' : '#f6f7f5');
  }

  layout.value = initialLayout;
  const preference = localStorage.getItem('workspace-prototype-theme');
  theme.value = colors.includes(preference) ? preference : 'system';
  setLayout(initialLayout);
  setTheme();

  layout.addEventListener('change', () => {
    const url = new URL(location.href);
    if (layout.value === 'original') {
      url.searchParams.delete('prototype');
      url.searchParams.set('layout', 'original');
      location.assign(url);
      return;
    }
    url.searchParams.set('prototype', layout.value);
    history.replaceState(null, '', url);
    setLayout(layout.value);
    layout.focus({ preventScroll: true });
    app.dispatchEvent(new Event('prototypechange'));
  });
  theme.addEventListener('change', () => {
    localStorage.setItem('workspace-prototype-theme', theme.value);
    setTheme();
  });
  media.addEventListener('change', setTheme);

  return {
    navigate(openingNote) {
      if (drawer.open && (openingNote || !drawer.contains(slots.index))) drawer.close();
    }
  };
}
