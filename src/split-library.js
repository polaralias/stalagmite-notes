import prototype from './split-shell.html?raw';
import { installSplitTheme } from './split-theme.js';
import './split-library.css';

// Bind the approved Split shell to the live workspace controls. Its standalone
// script and browser-local demo data are never mounted here.
export function mountSplitLibrary(container, { hosted = false } = {}) {
  const markup = new DOMParser().parseFromString(prototype, 'text/html');
  const old = container.querySelector('.folio');
  const find = selector => old.querySelector(selector);
  const shell = markup.querySelector('#app');
  shell.className = 'folio split-shell';
  const parking = document.createElement('div');
  parking.hidden = true;

  const move = (selector, target, root = shell) => {
    const node = find(selector);
    root.querySelector(target).replaceWith(node);
    return node;
  };

  const header = markup.querySelector('.bar');
  if (hosted) header.querySelector('.local-label').textContent = 'Vault workspace';
  const account = find('[data-account]');
  account.className = 'b';
  account.setAttribute('aria-haspopup', 'dialog');
  header.querySelector('.theme').before(account);
  move('[data-views]', '#tabs').className = 'seg';
  move('input[type=search]', '#search');
  const sort = move('[data-sort]', '#sort');
  sort.append(sort.querySelector('[value=name]'));
  move('[data-result-count]', '#count');
  const list = move('[data-document-list]', '#items');
  list.id = 'items';

  const navigation = shell.querySelector('#nav');
  const creation = document.createElement('div');
  creation.className = 'sec split-create';
  creation.append(find('[data-open-capture]'), find('.index-actions'), find('[data-index-status]'));
  for (const [selector, label] of [['[data-open-capture]', 'New note'], ['[data-add-data]', 'New data entry'], ['[data-upload-source]', 'Add source']]) {
    const button = creation.querySelector(selector);
    button.classList.add('b', 'primary');
    button.textContent = '+ ' + label;
    if (selector === '[data-open-capture]') button.setAttribute('aria-label', label);
  }
  const views = find('[data-saved-view-links]').closest('section');
  views.className = 'sec library-section saved-views';
  const all = document.createElement('button');
  all.type = 'button';
  all.className = 'row';
  all.innerHTML = '<span>All notes</span><small data-split-note-count></small>';
  all.dataset.splitAllNotes = '';
  views.querySelector('h2').after(all);
  const folders = document.createElement('section');
  folders.className = 'sec library-section folders';
  const addFolder = find('[data-new-folder]');
  addFolder.textContent = '+ New folder';
  addFolder.className = 'b add-folder';
  folders.append(find('.folder-heading'), find('[data-folders]'), addFolder);
  const dates = document.createElement('section');
  dates.dataset.splitDates = '';
  dates.className = 'sec';
  navigation.append(creation, views, find('[data-note-filters]'), folders, dates);

  const reader = find('.folio-reader');
  const active = shell.querySelector('#ed');
  const record = shell.querySelector('#record');
  record.dataset.notePanel = '';
  record.hidden = true;
  const opening = document.createElement('p');
  opening.dataset.splitOpening = '';
  opening.setAttribute('role', 'status');
  record.before(opening);
  find('[data-note-panel]').removeAttribute('data-note-panel');
  const heading = find('[data-title]');
  record.querySelector('#ti').before(heading);
  heading.classList.add('sr');
  const path = record.querySelector('#path');
  path.replaceWith(find('[data-location]'));
  const fields = find('[data-capture-fields]');
  record.querySelector('.hd').after(fields);
  move('[data-empty]', '#blank').className = 'sr';
  find('[data-empty]')?.remove();
  const descriptions = ['[data-history]', '[data-move]', '[data-share]', '[data-restore-file]'];
  const previousActions = record.querySelector('#actions');
  const actions = markup.createElement('section');
  actions.id = 'actions';
  actions.className = 'split-record-actions';
  actions.innerHTML = '<h3>Actions</h3><div></div>';
  actions.lastElementChild.append(...descriptions.map(selector => find(selector)),
    previousActions.querySelector('[data-action=export]'));
  parking.append(find('[data-properties]'));
  previousActions.remove();
  record.querySelector('#mr').append(find('[data-file-input]'));
  record.querySelector('.hd').append(find('[data-close-draft]'), find('[data-create]'));
  const outline = move('[data-phone-outline]', '#outline');
  outline.className = 'more outline';
  outline.classList.add('split-outline');
  outline.querySelector('summary').className = 'b';
  const toolbar = move('.editor-toolbar', '#tb');
  const templateToolbar = markup.createElement('template');
  templateToolbar.innerHTML = '<button class="b" data-format="bold" aria-label="Bold"><b>B</b></button>' +
    '<button class="b" data-format="italic" aria-label="Italic"><i>I</i></button>' +
    '<button class="b" data-format="h1">H1</button><button class="b" data-format="heading">H2</button>' +
    '<button class="b" data-format="list">List</button><button class="b" data-format="task">Checklist</button>' +
    '<button class="b" data-format="quote">Quote</button><button class="b" data-format="code">Code</button>' +
    '<button class="b" data-format="table">Table</button><button class="b" data-format="undo">Undo</button><button class="b" data-format="redo">Redo</button>';
  toolbar.replaceChildren(templateToolbar.content);
  toolbar.className = 'editor-toolbar tb';
  const footer = record.querySelector('.ft');
  const detailsButton = document.createElement('button');
  detailsButton.className = 'b split-details-button';
  detailsButton.type = 'button';
  detailsButton.setAttribute('aria-haspopup', 'dialog');
  detailsButton.setAttribute('aria-controls', 'details');
  detailsButton.textContent = 'Details';
  detailsButton.hidden = true;
  footer.querySelector('.sp').before(detailsButton);
  const detailsSheet = markup.querySelector('#details');
  detailsSheet.className = 'split-record-details';
  detailsSheet.setAttribute('aria-labelledby', 'details-title');
  detailsSheet.querySelector('#details-title').textContent = 'Record details';
  detailsSheet.querySelector('#close-details').addEventListener('click', () => detailsSheet.close());
  detailsButton.addEventListener('click', () => {
    detailsSheet.showModal();
    detailsSheet.scrollTop = 0;
  });
  detailsSheet.addEventListener('close', () => { detailsSheet.scrollTop = 0; });
  detailsSheet.addEventListener('click', event => {
    if (event.target === detailsSheet) detailsSheet.close();
    if (event.target.closest('#links button, #links a, #actions button, #outline a, [data-file-input], [data-stage-source]')) {
      detailsSheet.close();
    }
  }, true);
  const formatMenu = document.createElement('details');
  formatMenu.className = 'more split-format-menu';
  formatMenu.innerHTML = '<summary class="b" aria-label="More formatting">More</summary><div></div>';
  formatMenu.addEventListener('click', event => {
    if (event.target.closest('[data-format]')) formatMenu.open = false;
  });
  formatMenu.querySelector('summary').addEventListener('pointerdown', event => event.preventDefault());
  shell.addEventListener('pointerdown', event => {
    if (formatMenu.open && !formatMenu.contains(event.target)) formatMenu.open = false;
  });
  toolbar.append(formatMenu);

  const moved = [];
  function mobilePosition(node, target, before = false) {
    const anchor = document.createComment('');
    node.before(anchor);
    moved.push(mobile => {
      if (!mobile) anchor.after(node);
      else if (before) target.before(node);
      else target.append(node);
    });
  }
  const detailsContent = detailsSheet.querySelector('#details-content');
  const metadata = record.querySelector('#metadata');
  const propertiesHeading = markup.createElement('h3');
  propertiesHeading.textContent = 'Properties';
  propertiesHeading.dataset.splitPropertiesHeading = '';
  metadata.querySelector('#mr').before(propertiesHeading);
  detailsContent.append(metadata);
  mobilePosition(record.querySelector('[data-location]'), detailsContent);
  mobilePosition(record.querySelector('#links'), detailsContent);
  mobilePosition(outline, detailsContent);
  mobilePosition(record.querySelector('#wc'), detailsContent);
  mobilePosition(toolbar, footer, true);
  for (const key of ['h1', 'task', 'quote', 'code', 'table', 'redo']) {
    mobilePosition(toolbar.querySelector('[data-format=' + key + ']'), formatMenu.lastElementChild);
  }
  move('[data-editor]', '#rich').id = 'rich';
  move('[data-markdown]', '#md').id = 'md';
  record.querySelector('.sc').append(find('[data-record-body]'), find('[data-sources]'));
  record.querySelector('.ft [data-mode=md]').dataset.splitMarkdown = '';
  record.querySelector('.ft [data-mode=rich]').dataset.splitVisual = '';
  record.querySelector('#st').replaceWith(find('[data-save-status]'));
  record.querySelector('.ft').append(find('[data-connection]'));
  record.querySelector('#links').append(find('.note-source-jump'));
  active.querySelector('#library-back').dataset.back = '';
  active.querySelector('#library-open').dataset.splitOpen = '';

  // Keep the common controller's compatibility controls available off-screen.
  parking.append(...['[data-menu]', '[data-mobile-new]', '.phone-navigation', '[data-focus]',
    '[data-edit-note]', '.reader-actions [data-mode]', '[data-outline]', '[data-index-title]', '[data-date]']
    .map(selector => find(selector)));
  active.replaceWith(reader);
  reader.className = 'folio-reader';
  reader.id = 'ed';
  reader.replaceChildren(...active.childNodes);
  reader.dataset.mode = 'rich';
  shell.append(parking);
  old.replaceWith(header, shell, markup.querySelector('#library-sheet'), detailsSheet);
  document.documentElement.dataset.workspaceUi = 'split';
  document.body.classList.add('live-split');
  installSplitTheme(header.querySelector('#theme'));

  const library = shell.querySelector('#lib');
  const sheet = container.querySelector('#library-sheet');
  const burger = shell.querySelector('[data-split-open]');
  const compact = matchMedia('(max-width: 820px)');
  function returnLibrary() {
    if (library.parentElement === sheet) shell.prepend(library);
    burger.setAttribute('aria-expanded', 'false');
  }
  function closeDrawer() {
    if (sheet.open) sheet.close();
    returnLibrary();
  }
  burger.addEventListener('click', () => {
    if (sheet.open) return;
    sheet.append(library);
    sheet.showModal();
    burger.setAttribute('aria-expanded', 'true');
    sheet.querySelector('h2').focus();
  });
  sheet.addEventListener('close', () => { if (!sheet.open) returnLibrary(); });
  sheet.addEventListener('click', event => {
    const bounds = sheet.getBoundingClientRect();
    if (event.target === sheet && (event.clientX < bounds.left || event.clientX > bounds.right ||
      event.clientY < bounds.top || event.clientY > bounds.bottom)) closeDrawer();
  });
  const viewport = window.visualViewport;
  function updateHeight() {
    const reduced = compact.matches && viewport?.scale === 1 && viewport.height < window.innerHeight - 80;
    if (reduced) document.body.style.setProperty('--split-visible-height', viewport.height + 'px');
    else document.body.style.removeProperty('--split-visible-height');
  }
  function arrangeRecord() {
    for (const place of moved) place(compact.matches);
    detailsContent.append(actions);
    formatMenu.open = false;
    if (!compact.matches) {
      closeDrawer();
      detailsSheet.close();
    }
    updateHeight();
  }
  compact.addEventListener('change', arrangeRecord);
  viewport?.addEventListener('resize', updateHeight);
  arrangeRecord();
  return {
    get drawerOpen() { return sheet.open; },
    showDetails(visible) { detailsButton.hidden = !visible; },
    navigate(open) {
      closeDrawer();
      detailsSheet.close();
      formatMenu.open = false;
      shell.dataset.m = open ? 'ed' : 'lib';
    }
  };
}
