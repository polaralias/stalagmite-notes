import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { chromium, devices } from 'playwright';
import { startServer } from '../server.mjs';

const markdown = [
  '---', 'kind: reference', '---', '',
  '#  Original heading', '', 'A searchable orchard sentence.', '',
  'Second paragraph here.', '', '| A | B |', '| --- | --- |', '| Odd  spacing | 9 |', '',
  '[[Reference link]]', '', '- [ ] Check the measurement', '',
  '```text', 'leave  this untouched', '```', ''
].join('\n');

async function eventually(check) {
  const deadline = Date.now() + 10_000;
  do {
    try {
      if (await check()) return;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    await delay(75);
  } while (Date.now() < deadline);
  throw new Error('Expected persisted result did not arrive');
}

async function configured() {
  const root = await mkdtemp(join(tmpdir(), 'margin-pilot-'));
  return { workspaceRoot: root, relayDirectory: join(root, 'relay'), token: randomBytes(32).toString('hex') };
}

test('standalone library browses nested folders and search, edits multiple blocks, and captures Input', { timeout: 55_000 }, async t => {
  const options = await configured();
  const server = await startServer(options);
  t.after(() => server.close());
  const note = await server.vault.deposit('knowledge', {
    requestId: 'library-1', title: 'Garden plan', folder: 'Projects/Garden', markdown
  });
  await server.vault.deposit('knowledge', {
    requestId: 'library-2', title: 'Book list', folder: 'Reference', markdown: 'Read next month.\n'
  });
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
  context.setDefaultTimeout(8_000);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(server.origin + note.href + '&layout=original');
  await page.getByRole('heading', { name: 'Garden plan', exact: true }).waitFor();
  await page.getByRole('button', { name: /^Garden 1$/ }).click();
  assert.equal(await page.locator('.record-row').count(), 1);
  await page.getByRole('searchbox', { name: 'Search notes' }).fill('orchard');
  await page.waitForFunction(() => document.querySelector('.record-row')?.textContent.includes('Garden plan'));
  await page.getByRole('searchbox', { name: 'Search notes' }).fill('does not match');
  assert.equal(await page.locator('.record-row').count(), 0);
  await page.getByRole('searchbox', { name: 'Search notes' }).fill('');
  await page.getByRole('button', { name: 'Focus mode' }).click();
  assert.equal(await page.getByRole('searchbox', { name: 'Search notes' }).isVisible(), false);
  await page.getByRole('button', { name: 'Exit focus' }).click();
  const visual = page.getByRole('textbox', { name: 'Visual Markdown editor' });
  assert.equal(await visual.getAttribute('contenteditable'), 'true');
  await visual.getByText('Second paragraph here.', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.insertText(' Revised.');
  await page.getByText('Saved on this device', { exact: true }).waitFor();
  const expected = markdown.replace('Second paragraph here.', 'Second paragraph here. Revised.');
  const path = join(server.vault.directories.knowledge, 'Projects', 'Garden', note.id + '.md');
  await eventually(async () => (await readFile(path, 'utf8')) === expected + '\n<!-- workspace-id: ' + note.id + ' -->\n');
  await page.getByRole('button', { name: 'Markdown', exact: true }).click();
  assert.equal(await page.getByRole('textbox', { name: 'Full Markdown source' }).inputValue(), expected);
  await page.getByRole('button', { name: 'Visual', exact: true }).click();
  const checkbox = visual.getByRole('checkbox').first();
  await checkbox.check();
  await page.getByRole('button', { name: /^Reference 1$/ }).click();
  await eventually(async () => (await readFile(path, 'utf8')).includes('- [x] Check the measurement'));
  await page.getByRole('button', { name: 'New note', exact: true }).filter({ visible: true }).click();
  assert.equal(await page.getByRole('dialog').count(), 0);
  await page.getByRole('textbox', { name: 'Title' }).fill('Weekend idea');
  await page.getByLabel('Destination').selectOption('input');
  await visual.click();
  await page.keyboard.insertText('Check the second estimate.');
  await page.getByRole('button', { name: 'Create note' }).click();
  await page.getByRole('heading', { name: 'Weekend idea' }).waitFor();
  assert.equal(await page.locator('[data-record-body]').textContent(), 'Check the second estimate.');
  const [staged] = server.vault.list('input');
  await page.getByRole('button', { name: 'File as note', exact: true }).click();
  await page.getByRole('textbox', { name: 'Title' }).fill('Filed weekend idea');
  await page.getByRole('combobox', { name: 'Folder', exact: true }).selectOption('Projects/Garden');
  await page.getByRole('button', { name: 'Create note', exact: true }).click();
  await page.getByRole('heading', { name: 'Filed weekend idea', exact: true }).waitFor();
  assert.deepEqual(server.vault.list('knowledge').find(record => record.title === 'Filed weekend idea').links, [staged.id]);
  assert.deepEqual(errors, []);

  const mobile = await browser.newContext({ ...devices['Pixel 7'], colorScheme: 'dark' });
  const phone = await mobile.newPage();
  await phone.goto(server.origin + note.href + '&layout=original');
  await phone.getByRole('heading', { name: 'Garden plan', exact: true }).waitFor();
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await phone.getByRole('button', { name: 'Back to notes' }).tap();
  await phone.getByRole('button', { name: 'Open folders' }).tap();
  await phone.getByRole('button', { name: /^Reference 1$/ }).tap();
  await phone.getByRole('button', { name: /Book list/ }).tap();
  await phone.getByRole('heading', { name: 'Book list', exact: true }).waitFor();
});

test('the default Split workspace edits the vault, uses Dark and opens links and folders on phones', { timeout: 65_000 }, async t => {
  const server = await startServer(await configured());
  t.after(() => server.close());
  const input = await server.vault.deposit('input', {
    requestId: 'split-data', title: 'Studio estimate', markdown: 'An original estimate from the supplier.\n'
  });
  const note = await server.vault.deposit('knowledge', {
    requestId: 'split-note', title: 'Studio plan', folder: 'Projects/Studio',
    markdown: '## Plan\n\nKeep the body bytes.\n', sourceIds: [input.id]
  });
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ colorScheme: 'light', viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(8000);
  await page.goto(server.origin + note.href);
  const theme = page.getByRole('combobox', { name: 'Theme' });
  assert.equal(await theme.inputValue(), 'dark');
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  await theme.selectOption('system');
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  await theme.selectOption('light');
  await page.reload();
  assert.equal(await theme.inputValue(), 'light');

  const name = page.getByRole('textbox', { name: 'Name', exact: true });
  await name.fill('Updated studio plan');
  await name.press('Tab');
  await page.getByRole('button', { name: 'Details', exact: true }).click();
  const desktopDetails = page.getByRole('dialog', { name: 'Record details' });
  await desktopDetails.getByRole('heading', { name: 'Properties' }).waitFor();
  const handle = await server.vault.handle(note.id);
  await eventually(() => handle.doc().content.includes('title: Updated studio plan'));
  await desktopDetails.getByRole('button', { name: 'Pin', exact: true }).click();
  await eventually(() => handle.doc().content.includes('pinned: true'));
  await desktopDetails.getByRole('button', { name: 'P1', exact: true }).click();
  await eventually(() => handle.doc().content.includes('priority: High'));
  await desktopDetails.getByRole('textbox', { name: 'Add tag' }).fill('Build');
  await desktopDetails.getByRole('textbox', { name: 'Add tag' }).press('Enter');
  await eventually(() => /tags:\n\s+- build/.test(handle.doc().content));
  const description = desktopDetails.getByRole('textbox', { name: 'Description' });
  await description.fill('Autosaved description');
  await description.press('Tab');
  await eventually(() => {
    const value = handle.doc().content;
    return /^---\ntype: Note\ntitle: Updated studio plan\ndescription:/.test(value) &&
      value.includes('pinned: true') && value.includes('priority: High') && /tags:\n\s+- build/.test(value) &&
      value.endsWith('## Plan\n\nKeep the body bytes.\n');
  });
  await eventually(async () => {
    const entries = await server.vault.history(note.id, undefined, 0, 50);
    return ['Name updated', 'Pin updated', 'Priority updated', 'Tags updated', 'Description updated']
      .every(message => entries.some(entry => entry.message === message));
  });
  await desktopDetails.getByRole('button', { name: 'History', exact: true }).click();
  const history = page.getByRole('dialog', { name: 'Note history' });
  await history.getByRole('option', { name: /Description updated/ }).waitFor({ state: 'attached' });
  await history.getByRole('button', { name: 'Close', exact: true }).click();
  await page.locator('.note-filters summary').click();
  await page.getByRole('button', { name: 'Pinned only' }).click();
  assert.equal(await page.locator('.record-row').count(), 1);
  await page.getByRole('button', { name: 'Close item', exact: true }).click();
  assert.equal(await page.locator('[data-note-panel]').isVisible(), false);
  assert.equal(await page.locator('.record-row[aria-current]').count(), 0);

  await page.getByRole('button', { name: /^Studio 1$/ }).click();
  await page.getByRole('button', { name: 'New folder', exact: true }).click();
  const folder = page.getByRole('dialog', { name: 'New folder' });
  assert.equal(await folder.getByRole('combobox', { name: 'Parent folder' }).inputValue(), 'Projects/Studio');
  await folder.getByLabel('Name', { exact: true }).fill('Drafts');
  await folder.getByRole('button', { name: 'Create folder' }).click();
  await folder.waitFor({ state: 'hidden' });
  assert.ok((await server.vault.folders()).includes('Projects/Studio/Drafts'));

  const phone = await browser.newPage({ ...devices['Pixel 7'], viewport: { width: 320, height: 740 } });
  await phone.goto(server.origin);
  assert.equal(await phone.locator('[data-note-panel]').isVisible(), false);
  await phone.getByRole('button', { name: /Updated studio plan/ }).tap();
  const phoneEditor = phone.getByRole('textbox', { name: 'Visual Markdown editor' });
  const formatting = phone.getByRole('toolbar', { name: 'Markdown formatting' });
  await phoneEditor.getByText('Keep the body bytes.', { exact: true }).tap();
  assert.ok(await phoneEditor.evaluate(node => document.activeElement === node));
  assert.ok((await formatting.boundingBox()).y > (await phoneEditor.boundingBox()).y);
  assert.ok(await formatting.evaluate(node => node.scrollWidth <= node.clientWidth));
  await phone.keyboard.press('Home');
  await phone.keyboard.press('Shift+End');
  await formatting.getByRole('button', { name: 'Bold', exact: true }).tap();
  assert.equal(await phoneEditor.locator('strong').textContent(), 'Keep the body bytes.');
  await formatting.getByRole('button', { name: 'Undo', exact: true }).tap();
  await formatting.getByText('More', { exact: true }).tap();
  await formatting.getByRole('button', { name: 'Redo', exact: true }).waitFor();
  assert.equal(await phoneEditor.locator('strong').count(), 0);
  await phone.getByRole('button', { name: 'Open library panel' }).tap();
  const library = phone.getByRole('dialog', { name: 'Library' });
  await library.getByRole('button', { name: 'Close library panel' }).tap();
  const details = phone.getByRole('dialog', { name: 'Record details' });
  await phone.getByRole('button', { name: 'Details', exact: true }).tap();
  await details.getByRole('button', { name: 'Data entry · Studio estimate' }).tap();
  await details.waitFor({ state: 'hidden' });
  await phone.getByText('An original estimate from the supplier.', { exact: true }).waitFor();
  assert.equal(await phone.getByRole('button', { name: 'Visual', exact: true }).getAttribute('aria-pressed'), 'true');
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await phone.getByRole('button', { name: 'Details', exact: true }).tap();
  await details.getByRole('heading', { name: 'Actions' }).waitFor();
  assert.equal(await details.getByRole('button', { name: 'Actions', exact: true }).count(), 0);
  const body = details.locator('.dialog-body');
  const start = (await body.boundingBox()).y;
  await details.evaluate(node => { node.scrollTop = node.scrollHeight; });
  assert.ok((await body.boundingBox()).y < start);
  await details.getByRole('button', { name: 'File as note' }).tap();
  const draftFields = phone.locator('[data-capture-fields]');
  await draftFields.getByLabel('Title', { exact: true }).fill('Filed studio estimate');
  await draftFields.getByLabel('Description', { exact: true }).fill('Checked with supplier');
  await draftFields.getByLabel('Priority', { exact: true }).selectOption('High');
  await draftFields.getByLabel('Tags', { exact: true }).fill('quote, studio');
  await draftFields.getByLabel('Pin note', { exact: true }).check();
  await phone.getByRole('button', { name: 'Create note', exact: true }).tap();
  await phone.getByRole('heading', { name: 'Filed studio estimate', exact: true }).waitFor();
  const filedRecord = server.vault.list('knowledge').find(item => item.title === 'Filed studio estimate');
  assert.deepEqual(filedRecord.links, [input.id]);
  const filedMarkdown = (await server.vault.handle(filedRecord.id)).doc().content;
  assert.match(filedMarkdown, /description: Checked with supplier\npriority: High\ntags:\n\s+- quote\n\s+- studio\npinned: true/);

  await phone.getByRole('button', { name: 'Back to library' }).tap();
  await phone.getByRole('button', { name: /^Sources 0$/ }).tap();
  await phone.getByRole('button', { name: '+ Add source', exact: true }).tap();
  const upload = phone.getByRole('dialog', { name: 'Upload source' });
  await upload.locator('input[type=file]').setInputFiles({
    name: 'measurements.txt', mimeType: 'text/plain', buffer: Buffer.from('The studio is 3 metres wide.\n')
  });
  await upload.getByRole('button', { name: 'Upload source', exact: true }).tap();
  await phone.getByRole('button', { name: 'Details', exact: true }).tap();
  await details.getByRole('button', { name: 'Stage as Data' }).tap();
  await phone.getByRole('button', { name: 'Create note', exact: true }).tap();
  await phone.getByRole('heading', { name: 'measurements', exact: true }).waitFor();
  assert.deepEqual(server.vault.list('input').find(item => item.title === 'measurements')?.links,
    [server.vault.list('raw').find(item => item.title === 'measurements.txt')?.id]);
});

test('closed-vault restore preserves folder moves, Raw and Automerge history at stable record IDs', { timeout: 25_000 }, async t => {
  const options = await configured();
  let server = await startServer({ ...options, pollMs: 0 });
  t.after(() => server.close());
  const bytes = Buffer.from('Original estimate\n');
  const raw = await server.vault.deposit('raw', { requestId: 'original', name: 'Estimate.txt', bytes });
  const note = await server.vault.deposit('knowledge', {
    requestId: 'filed', title: 'Filed quote', folder: 'Projects/Old', markdown: 'Quote.\n', sourceIds: [raw.id]
  });
  const handle = await server.vault.handle(note.id);
  const initialHeads = handle.heads();
  handle.change(doc => { doc.content = 'Revised quote.\n'; });
  await server.vault.scan();
  const moved = join(server.vault.directories.knowledge, 'Reference', 'filed-quote.md');
  await mkdir(join(server.vault.directories.knowledge, 'Reference'));
  await rename(join(server.vault.directories.knowledge, 'Projects', 'Old', note.id + '.md'), moved);
  await server.vault.scan();
  assert.equal(server.vault.get(note.id).folder, 'Reference');
  await server.close();

  const backup = await configured();
  await cp(options.workspaceRoot, backup.workspaceRoot, { recursive: true });
  server = await startServer({ ...backup, pollMs: 0 });
  await server.vault.scan();
  assert.equal(server.vault.get(note.id).href, note.href);
  assert.equal(server.vault.get(note.id).url, note.url);
  assert.equal((await server.vault.handle(note.id)).view(initialHeads).doc().content, 'Quote.\n');
  assert.ok((await server.vault.history(note.id, undefined, 0, 50))
    .some(entry => entry.message === 'Folder moved to Reference'));
  assert.match(await readFile(join(server.vault.directories.knowledge, 'Reference', 'filed-quote.md'), 'utf8'), /Revised quote/);
  assert.deepEqual((await server.vault.bytes(raw.id)).bytes, bytes);
});

test('rebuilt prototypes browse and read through distinct screens and share one working editor', { timeout: 65_000 }, async t => {
  const server = await startServer(await configured());
  t.after(() => server.close());
  const raw = await server.vault.deposit('raw', {
    requestId: 'prototype-original', name: 'Estimate.txt', bytes: Buffer.from('Original estimate\n')
  });
  const note = await server.vault.deposit('knowledge', {
    requestId: 'prototype-note', title: 'Garden plan', folder: 'Projects/Garden', markdown, sourceIds: [raw.id]
  });
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
  page.setDefaultTimeout(8000);
  const url = server.origin + note.href + '&prototype=folders';
  const title = page.getByRole('heading', { name: 'Garden plan', exact: true });
  const layout = page.getByLabel('Prototype layout');
  const theme = page.getByLabel('Color theme');
  const visibleEditor = page.locator('.tiptap');
  const formatting = page.getByRole('toolbar', { name: 'Markdown formatting' });
  const edit = page.getByRole('button', { name: 'Edit', exact: true });
  const source = page.getByRole('textbox', { name: 'Full Markdown source' });

  await page.goto(url);
  await title.waitFor();
  assert.equal(await page.locator('body').getAttribute('data-prototype-theme'), 'dark');
  const layouts = ['folders', 'timeline', 'workbench', 'catalogue', 'reader'];
  for (const name of layouts) {
    await layout.selectOption(name);
    assert.equal(await page.locator('.folio').getAttribute('data-prototype'), name);
    assert.equal(await title.isVisible(), true);
    for (const color of ['light', 'dark']) {
      await theme.selectOption(color);
      assert.equal(await visibleEditor.evaluate(node => getComputedStyle(node).colorScheme), color);
    }
  }
  assert.equal(await page.getByRole('searchbox', { name: 'Search notes' }).isVisible(), false);
  await page.getByRole('button', { name: 'Library', exact: true }).click();
  await page.getByRole('dialog', { name: 'Library' }).getByRole('searchbox', { name: 'Search notes' }).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await formatting.isVisible(), false);
  assert.equal(await visibleEditor.getAttribute('contenteditable'), 'false');

  await layout.selectOption('workbench');
  await page.getByRole('button', { name: 'Markdown', exact: true }).click();
  assert.equal(await source.evaluate(node => node.readOnly), true);
  await page.getByRole('heading', { name: 'Live preview' }).waitFor();
  await edit.click();
  assert.equal(await source.evaluate(node => node.readOnly), false);
  const revised = markdown + '\nLayout switching preserves this edit.\n';
  await source.fill(revised);
  await visibleEditor.getByText('Layout switching preserves this edit.').waitFor();
  assert.equal(await visibleEditor.getAttribute('contenteditable'), 'false');
  await layout.selectOption('timeline');
  await page.locator('.timeline-feed .timeline-date-label').first().waitFor();
  assert.equal(await source.inputValue(), revised);
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'Visual', exact: true }).click();
  await visibleEditor.getByText('Layout switching preserves this edit.').waitFor();
  await eventually(async () => (await (await server.vault.handle(note.id)).doc()).content === revised);
  await page.getByText('More', { exact: true }).click();
  await page.getByRole('button', { name: 'Properties', exact: true }).click();
  await page.getByRole('dialog', { name: 'Note properties' }).waitFor();
  await page.keyboard.press('Escape');
  await layout.selectOption('catalogue');
  await page.getByRole('button', { name: 'Close note' }).click();
  const catalogue = page.getByRole('main', { name: 'Note catalogue' });
  await catalogue.getByRole('searchbox').fill('orchard');
  await catalogue.getByRole('button', { name: /Garden plan/ }).click();
  await title.waitFor();

  const phone = await browser.newPage({ ...devices['Pixel 7'], viewport: { width: 320, height: 680 } });
  phone.setDefaultTimeout(8000);
  await phone.goto(url);
  await phone.getByRole('heading', { name: 'Garden plan', exact: true }).waitFor();
  for (const name of layouts) {
    await phone.getByLabel('Prototype layout').selectOption(name);
    assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
    assert.equal(await phone.locator('.folio > header').evaluate(node => node.scrollWidth <= node.clientWidth), true);
    if (name === 'workbench' || name === 'reader') {
      const label = name === 'workbench' ? 'Open note' : 'Library';
      await phone.getByRole('button', { name: label, exact: true }).tap();
      const drawer = phone.getByRole('dialog', { name: 'Library' });
      await drawer.getByRole('searchbox', { name: 'Search notes' }).waitFor();
      await drawer.getByRole('button', { name: /Garden plan/ }).tap();
      await drawer.waitFor({ state: 'hidden' });
    }
  }
  await phone.getByRole('link', { name: 'Sources (1)', exact: true }).tap();
  assert.equal(await phone.getByRole('button', { name: 'Open original' }).evaluate(node => node === document.activeElement), true);
  await phone.getByLabel('Prototype layout').selectOption('folders');
  await phone.getByRole('button', { name: 'Back to folders', exact: true }).tap();
  await phone.getByRole('button', { name: 'Garden 1', exact: true }).tap();
  await phone.getByRole('button', { name: /Garden plan/ }).tap();
  await phone.getByRole('button', { name: 'Edit', exact: true }).tap();
  assert.equal(await phone.getByRole('toolbar', { name: 'Markdown formatting' })
    .evaluate(node => getComputedStyle(node).position), 'static');
  await phone.getByLabel('Prototype layout').selectOption('original');
  await phone.getByRole('heading', { name: 'Garden plan', exact: true }).waitFor();
  assert.equal(new URL(phone.url()).searchParams.has('prototype'), false);
});

test('note drafts, autosave, revision restore, themes, properties and in-app moves', { timeout: 75_000 }, async t => {
  const options = await configured();
  const server = await startServer(options);
  t.after(() => server.close());
  const root = server.vault.directories.knowledge;
  await mkdir(join(root, 'Projects', 'Empty'), { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(10_000);
  await page.goto(server.origin + '/?layout=original');
  const theme = page.getByRole('combobox', { name: 'Appearance' });
  for (const name of ['current', 'signal', 'studio']) {
    await theme.selectOption(name);
    assert.equal(await page.locator('body').getAttribute('class'), name);
  }
  await theme.selectOption('current');
  await page.reload();
  assert.equal(await theme.inputValue(), 'current');

  const visual = page.getByRole('textbox', { name: 'Visual Markdown editor' });
  await page.getByRole('button', { name: 'New note', exact: true }).click();
  await page.getByRole('textbox', { name: 'Title' }).fill('Supplier estimate');
  await page.getByRole('combobox', { name: 'Folder', exact: true }).selectOption('Projects/Empty');
  await visual.click();
  await page.keyboard.insertText('Initial text');
  await page.reload();
  await page.getByRole('button', { name: 'New note', exact: true }).click();
  assert.equal(await page.getByRole('textbox', { name: 'Title' }).inputValue(), 'Supplier estimate');
  assert.equal(await page.getByRole('combobox', { name: 'Folder', exact: true }).inputValue(), 'Projects/Empty');
  assert.equal(await visual.innerText(), 'Initial text');
  await page.getByRole('button', { name: 'Create note' }).click();
  await page.getByRole('heading', { name: 'Supplier estimate', exact: true }).waitFor();
  const [note] = server.vault.list('knowledge');
  const path = join(root, 'Projects', 'Empty', note.id + '.md');
  await server.vault.deposit('knowledge', {
    requestId: 'tag-only', title: 'Tagged follow-up',
    markdown: '---\nstatus: Awaiting reply\npriority: Low\ntags: [supplier]\n---\nWaiting.'
  });
  await server.vault.deposit('knowledge', {
    requestId: 'priority-only', title: 'Other quote',
    markdown: '---\nprice: 10\ncurrency: GBP\npriority: High\ntags: [other]\n---\nAnother estimate.'
  });
  await server.vault.deposit('knowledge', {
    requestId: 'unprioritized', title: 'Unprioritized supplier',
    markdown: '---\ntags: [supplier, materials, ' +
      Array.from({ length: 9 }, (_, index) => 'extra-' + index).join(', ') + ']\n---\nNo priority yet.'
  });
  await page.evaluate(() => localStorage.setItem('workspace-saved-note-views', JSON.stringify([
    { name: 'Existing view', tag: 'supplier', priority: '', preset: '' },
    { name: 'Quote shortlist', tags: [], priority: '', preset: 'quotes' },
    { name: 'My follow-ups', tags: [], priority: '', preset: 'awaiting' }
  ])));
  await page.getByRole('button', { name: 'Markdown', exact: true }).click();
  await page.getByRole('textbox', { name: 'Full Markdown source' }).fill('Autosaved text');
  await page.reload();
  await eventually(async () => (await readFile(path, 'utf8')).startsWith('Autosaved text'));

  await page.getByRole('button', { name: 'History', exact: true }).click();
  const history = page.getByRole('dialog', { name: 'Note history' });
  const revisions = history.getByRole('combobox', { name: 'Revision' });
  await revisions.selectOption({ index: (await revisions.locator('option').count()) - 1 });
  assert.equal(await history.locator('[data-revision-preview]').textContent(), 'Initial text');
  await history.getByRole('button', { name: 'Restore this version' }).click();
  await eventually(async () => (await readFile(path, 'utf8')).startsWith('Initial text'));

  await page.getByRole('button', { name: 'Properties', exact: true }).click();
  const fields = page.getByRole('dialog', { name: 'Note properties' });
  await fields.getByLabel('Project').fill('Studio');
  await fields.getByLabel('Status').fill('Awaiting reply');
  await fields.getByLabel('Follow-up date').fill('2026-12-03');
  await fields.getByLabel('Price').fill('123');
  await fields.getByLabel('Currency').fill('gbp');
  await fields.getByRole('combobox', { name: 'Priority', exact: true }).selectOption('High');
  await fields.getByRole('textbox', { name: 'Tags', exact: true }).fill('supplier, materials');
  await fields.getByRole('button', { name: 'Save properties' }).click();
  await page.getByRole('button', { name: /^Notes \d+$/ }).click();
  const openFilters = () => page.locator('.note-filters summary').click();
  const saved = page.getByRole('combobox', { name: 'Saved view', exact: true });
  const shortcuts = page.getByRole('region', { name: 'Saved views', exact: true });
  const quotesShortcut = shortcuts.getByRole('button', { name: 'Quote shortlist', exact: true });
  const awaitingShortcut = shortcuts.getByRole('button', { name: 'My follow-ups', exact: true });
  const rows = page.locator('.record-row');
  assert.equal(await saved.isVisible(), false);
  assert.equal(await awaitingShortcut.isVisible(), true);
  const iconPositions = await shortcuts.locator('.saved-view-row .ph').evaluateAll(icons =>
    icons.map(icon => icon.getBoundingClientRect().left));
  assert.equal(iconPositions.length, 3);
  assert.ok(iconPositions.every(position => position === iconPositions[0]), 'saved-view icons share the same left edge');
  await quotesShortcut.click();
  await openFilters();
  assert.equal(await saved.inputValue(), 'saved:1');
  assert.deepEqual(await saved.locator('option').allTextContents(), [
    'Choose a saved view', 'Existing view', 'Quote shortlist', 'My follow-ups'
  ]);
  assert.equal(await quotesShortcut.getAttribute('aria-pressed'), 'true');
  await page.getByRole('button', { name: /GBP.*123/ }).waitFor();
  assert.equal(await rows.getByText('Other quote').count(), 1);
  assert.equal(await rows.getByText('Tagged follow-up').count(), 0);
  assert.equal(await page.locator('[data-index-title]').textContent(), 'Notes');
  await saved.selectOption({ label: 'My follow-ups' });
  assert.equal(await awaitingShortcut.getAttribute('aria-pressed'), 'true');
  assert.equal(await quotesShortcut.getAttribute('aria-pressed'), 'false');
  await page.getByRole('button', { name: /2026-12-03/ }).waitFor();
  assert.equal(await rows.getByText('Tagged follow-up').count(), 1);
  assert.equal(await rows.getByText('Other quote').count(), 0);
  const clearFilters = page.getByRole('button', { name: 'Clear filters' });
  const addTag = page.getByRole('combobox', { name: 'Add tag', exact: true });
  const priority = page.getByRole('combobox', { name: 'Priority filter' });
  await saved.selectOption({ label: 'Existing view' });
  assert.equal(await rows.count(), 3);
  await clearFilters.click();
  await priority.selectOption('High');
  assert.equal(await rows.count(), 2);
  await addTag.selectOption('supplier');
  await addTag.selectOption('materials');
  await priority.selectOption({ label: 'Any priority' });
  assert.equal(await rows.count(), 2);
  await priority.selectOption({ label: 'No priority' });
  assert.equal(await rows.count(), 1);
  assert.equal(await rows.getByText('Unprioritized supplier', { exact: true }).count(), 1);
  await priority.selectOption('High');
  assert.equal(await rows.count(), 1);
  assert.equal(await rows.getByText('Supplier estimate', { exact: true }).count(), 1);
  await page.getByRole('textbox', { name: 'View name' }).fill('High priority suppliers');
  await page.getByRole('button', { name: 'Save view' }).click();
  await page.getByText('View saved on this device.').waitFor();
  const savedShortcut = shortcuts.getByRole('button', { name: 'High priority suppliers', exact: true });
  assert.equal(await savedShortcut.getAttribute('aria-pressed'), 'true');
  await page.getByRole('button', { name: /^Data \d+$/ }).click();
  assert.equal(await page.locator('.note-filters').isVisible(), false);
  await page.getByRole('button', { name: /^Source \d+$/ }).click();
  assert.equal(await page.locator('.note-filters').isVisible(), false);
  await savedShortcut.click();
  assert.equal(await page.locator('[data-index-title]').textContent(), 'Notes');
  assert.equal(await rows.count(), 1);
  await page.reload();
  await openFilters();
  await saved.selectOption({ label: 'High priority suppliers' });
  assert.equal(await rows.count(), 1);
  assert.equal(await rows.getByText('Supplier estimate', { exact: true }).count(), 1);
  assert.equal(await page.getByRole('group', { name: 'Selected tags' }).getByRole('button').count(), 2);
  await page.getByRole('button', { name: 'Remove saved view', exact: true }).click();
  assert.equal(await savedShortcut.count(), 0);
  await clearFilters.click();
  for (const tag of ['supplier', 'materials', ...Array.from({ length: 8 }, (_, index) => 'extra-' + index)]) {
    await addTag.selectOption(tag);
  }
  assert.equal(await addTag.isDisabled(), true);
  await page.getByRole('button', { name: 'Remove tag extra-0', exact: true }).click();
  assert.equal(await addTag.isEnabled(), true);
  await eventually(async () => /price: 123/.test((await server.vault.handle(note.id)).doc().content));

  await page.getByRole('button', { name: 'Move', exact: true }).click();
  const move = page.getByRole('dialog', { name: 'Move note' });
  await move.getByLabel('Folder').selectOption('');
  await move.getByRole('button', { name: 'Move', exact: true }).click();
  await page.getByText('Note moved', { exact: true }).waitFor();
  const rootFile = join(root, note.id + '.md');
  assert.match(await readFile(rootFile, 'utf8'), /Initial text/);
  await assert.rejects(readFile(path), { code: 'ENOENT' });
  assert.equal(server.vault.get(note.id).href, note.href);
  assert.equal(server.vault.get(note.id).url, note.url);

  await unlink(rootFile);
  await page.getByText('File missing from vault').waitFor();
  await page.context().setOffline(true);
  await page.getByRole('button', { name: 'Markdown', exact: true }).click();
  const source = page.getByRole('textbox', { name: 'Full Markdown source' });
  await source.fill((await source.inputValue()).replace('Initial text', 'Offline edit after deletion'));
  await page.getByRole('button', { name: /^Notes \d+$/ }).click();
  await page.getByText('Saved on this device').waitFor();
  await page.context().setOffline(false);
  await eventually(async () => (await server.vault.handle(note.id)).doc().content.includes('Offline edit after deletion'));
  await page.getByRole('button', { name: 'Restore file', exact: true }).click();
  await page.getByText('File restored to the vault', { exact: true }).waitFor();
  assert.match(await readFile(rootFile, 'utf8'), /Offline edit after deletion/);
});

test('interrupted and occupied moves retain the note and do not overwrite the destination', { timeout: 25_000 }, async t => {
  const options = await configured();
  let interrupt = true;
  let server = await startServer({ ...options, pollMs: 0, bridgeOptions: {
    afterDetach() { if (interrupt) throw new Error('Simulated interruption'); }
  } });
  t.after(() => server.close());
  const root = server.vault.directories.knowledge;
  const note = await server.vault.deposit('knowledge', { requestId: 'move', title: 'Note', markdown: 'Keep me.\n' });
  const from = join(root, note.id + '.md');
  const to = join(root, 'Target', note.id + '.md');
  await mkdir(join(root, 'Target'));
  const bytes = await readFile(from);
  await assert.rejects(server.vault.move(note.id, { from: '', folder: 'Target' }), /Simulated interruption/);
  await assert.rejects(readFile(from), { code: 'ENOENT' });
  await server.close();
  interrupt = false;
  server = await startServer({ ...options, pollMs: 0 });
  await server.vault.scan();
  assert.deepEqual(await readFile(from), bytes);
  await writeFile(to, 'Unrelated file.\n');
  await assert.rejects(server.vault.move(note.id, { from: '', folder: 'Target' }), /occupies/);
  assert.equal(await readFile(to, 'utf8'), 'Unrelated file.\n');
  assert.deepEqual(await readFile(from), bytes);
});
