import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rename } from 'node:fs/promises';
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
    if (await check()) return;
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
  const visual = page.getByRole('textbox', { name: 'Visual Markdown editor' });
  await visual.getByText('Second paragraph here.', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.insertText(' Revised.');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const expected = markdown.replace('Second paragraph here.', 'Second paragraph here. Revised.');
  const path = join(server.vault.directories.knowledge, 'Projects', 'Garden', note.id + '.md');
  await eventually(async () => (await readFile(path, 'utf8')) === expected + '\n<!-- workspace-id: ' + note.id + ' -->\n');
  await page.getByRole('button', { name: 'Markdown', exact: true }).click();
  assert.equal(await page.getByRole('textbox', { name: 'Full Markdown source' }).inputValue(), expected);
  await page.getByRole('button', { name: 'Visual', exact: true }).click();
  const checkbox = visual.getByRole('checkbox').first();
  await checkbox.check();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await eventually(async () => (await readFile(path, 'utf8')).includes('- [x] Check the measurement'));
  await page.getByRole('button', { name: 'New note', exact: true }).filter({ visible: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: 'Title' }).fill('Weekend idea');
  await dialog.getByLabel('Destination').selectOption('input');
  await dialog.getByRole('textbox', { name: 'Markdown' }).fill('Check the second estimate.');
  await dialog.getByRole('button', { name: 'Create note' }).click();
  await page.getByRole('heading', { name: 'Weekend idea' }).waitFor();
  assert.equal(await page.locator('[data-record-body]').textContent(), 'Check the second estimate.');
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
