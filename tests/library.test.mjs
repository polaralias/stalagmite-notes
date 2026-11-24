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
  await page.goto(server.origin + note.href);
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
  await phone.goto(server.origin + note.href);
  await phone.getByRole('heading', { name: 'Garden plan', exact: true }).waitFor();
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await phone.getByRole('button', { name: 'Back to notes' }).tap();
  await phone.getByRole('button', { name: 'Open folders' }).tap();
  await phone.getByRole('button', { name: /^Reference 1$/ }).tap();
  await phone.getByRole('button', { name: /Book list/ }).tap();
  await phone.getByRole('heading', { name: 'Book list', exact: true }).waitFor();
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
  assert.match(await readFile(join(server.vault.directories.knowledge, 'Reference', 'filed-quote.md'), 'utf8'), /Revised quote/);
  assert.deepEqual((await server.vault.bytes(raw.id)).bytes, bytes);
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
  await page.goto(server.origin);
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
