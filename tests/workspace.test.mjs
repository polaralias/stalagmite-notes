import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { change, clone, from, getHeads, getHistory, merge, updateText, view } from '@automerge/automerge';
import { chromium, devices } from 'playwright';
import { startServer } from '../server.mjs';
import { original, pushwork, rkeRecord, seed, seedRaw } from '../fixtures.mjs';

const preload = fileURLToPath(new URL('./late-writer.cjs', import.meta.url));
const vaultPage = '/?app=vault';
const editor = '[aria-label="Markdown paragraph"]';

async function pilot(t, { mobile = true } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'markdown-workspace-test-'));
  const relayDirectory = join(root, 'relay');
  const record = rkeRecord();
  const server = await startServer({ relayDirectory, rawFile: await seedRaw(root), rkeRecord: record });
  t.after(() => server.close());
  const folder = await seed(root, server);
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const context = await browser.newContext(mobile ? devices['Pixel 7'] : { viewport: { width: 1440, height: 900 } });
  context.setDefaultTimeout(8_000);
  t.after(() => context.close());
  return { server, context, folder, file: join(folder, 'note.md'), record };
}

async function open(context, origin, route, diagnostics = []) {
  const page = await context.newPage();
  page.on('pageerror', error => diagnostics.push(error.stack || error.message));
  await page.goto(origin + route);
  try {
    await page.locator(editor).waitFor({ timeout: 12_000 });
  } catch (error) {
    throw new Error('Reader did not boot: ' + (await page.locator('#app').textContent()) + '\n' + diagnostics.join('\n'), { cause: error });
  }
  return page;
}

async function waitStatus(page, selector, expected) {
  await page.waitForFunction(({ selector, expected }) => {
    return document.querySelector(selector)?.textContent === expected;
  }, { selector, expected }, { timeout: 12_000 });
}

async function typeAtStart(page, value) {
  const body = page.locator(editor);
  await body.focus();
  await page.keyboard.press('Control+Home');
  await page.keyboard.insertText(value);
}

async function assertOfflineShell(page) {
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
}

test('Automerge retains both historical variants of an overlapping text replacement', t => {
  const base = from({ content: 'Awaiting reply.' });
  const phone = clone(base);
  const disk = clone(base);
  const editedPhone = change(phone, doc => updateText(doc, ['content'], 'Reply due Monday.'));
  const editedDisk = change(disk, doc => updateText(doc, ['content'], 'Reply due Friday.'));
  const merged = merge(clone(editedPhone), clone(editedDisk));
  assert.equal(merge(clone(editedDisk), clone(editedPhone)).content, merged.content);
  assert.equal(view(merged, getHeads(editedPhone)).content, 'Reply due Monday.');
  assert.equal(view(merged, getHeads(editedDisk)).content, 'Reply due Friday.');
  t.diagnostic('Overlapping replacements converged to ' + JSON.stringify(merged.content));
});

test('stock Pushwork and offline browser converge on independent Markdown edits; original opens after restart', { timeout: 90_000 }, async t => {
  const { server, context, folder, file } = await pilot(t);
  await context.route('**/originals/fixture.png', route => route.abort(), { times: 1 });
  let page = await open(context, server.origin, vaultPage);
  await assertOfflineShell(page);
  await waitStatus(page, '[data-raw-status]', 'Original pending transfer');
  await context.setOffline(true);
  await context.setOffline(false);
  await waitStatus(page, '[data-raw-status]', 'Original available offline');
  await page.close();
  await context.setOffline(true);
  page = await open(context, server.origin, vaultPage);
  await typeAtStart(page, 'Offline ');
  await page.getByRole('button', { name: 'Save', exact: true }).tap();
  await waitStatus(page, '[data-save-status]', 'Saved on this device');
  await page.close();
  page = await open(context, server.origin, vaultPage);
  assert.equal(await page.locator(editor).innerText(), 'Offline Browser paragraph.');
  await page.getByRole('button', { name: 'Open original' }).tap();
  const image = page.getByRole('img', { name: 'Raw source fixture' });
  const received = await image.evaluate(async node => {
    await node.decode();
    return Array.from(new Uint8Array(await (await fetch(node.src)).arrayBuffer()));
  });
  assert.deepEqual(Buffer.from(received), original);

  const base = await readFile(file, 'utf8');
  await writeFile(file, base.replace('Server paragraph.', 'Codex changed server paragraph.'));
  await pushwork(folder, server.relayUrl, ['sync']);
  await context.setOffline(false);
  await page.waitForFunction(() => document.querySelector('[data-after]').textContent.includes('Codex changed'));
  assert.equal(await page.locator(editor).innerText(), 'Offline Browser paragraph.');
  await pushwork(folder, server.relayUrl, ['sync']);
  assert.equal(await readFile(file, 'utf8'), base
    .replace('Browser paragraph.', 'Offline Browser paragraph.')
    .replace('Server paragraph.', 'Codex changed server paragraph.'));
});

test('same Reader uses RKE and vault save adapters; touch controls format and undo selected text', { timeout: 90_000 }, async t => {
  const { server, context, folder, file, record } = await pilot(t);
  for (const kind of ['rke', 'vault']) {
    const page = await open(context, server.origin, '/?app=' + kind);
    const body = page.locator(editor);
    const originalBlock = await body.innerText();
    const base = kind === 'rke' ? record.markdown : await readFile(file, 'utf8');
    const first = originalBlock.match(/^\S+/)[0];
    const paragraph = body.locator('p');
    await paragraph.tap();
    await page.keyboard.press('Control+Home');
    for (let index = 0; index < first.length; index++) await page.keyboard.press('Shift+ArrowRight');
    assert.equal(await page.evaluate(() => getSelection().toString()), first);
    await page.getByRole('button', { name: 'Bold', exact: true }).tap();
    assert.equal(await body.locator('strong').innerText(), first);
    await page.getByRole('button', { name: 'Undo', exact: true }).tap();
    assert.equal(await body.locator('strong').count(), 0);
    assert.equal(await body.innerText(), originalBlock);
    await body.focus();
    await page.keyboard.press('Control+Home');
    for (let index = 0; index < first.length; index++) await page.keyboard.press('Shift+ArrowRight');
    await page.getByRole('button', { name: 'Bold', exact: true }).tap();
    await page.getByRole('button', { name: 'Save', exact: true }).tap();
    await waitStatus(page, '[data-save-status]', 'Saved on this device');
    if (kind === 'vault') await pushwork(folder, server.relayUrl, ['sync']);
    const saved = kind === 'rke'
      ? await page.evaluate(() => localStorage.getItem('rke-reader-draft'))
      : await readFile(file, 'utf8');
    const start = base.indexOf(first, base.indexOf('\n\n', base.indexOf('# ')) + 2);
    assert.equal(saved, base.slice(0, start) + '**' + first + '**' + base.slice(start + first.length));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.close();
  }
});

test('forced late direct writer reproduces stock Pushwork write-back loss and checks history after a fresh sync process', { timeout: 90_000 }, async t => {
  const { server, context, folder, file } = await pilot(t, { mobile: false });
  const page = await open(context, server.origin, vaultPage);
  await typeAtStart(page, 'Race ');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await waitStatus(page, '[data-save-status]', 'Saved on this device');
  const handle = await server.noteHandle();
  await new Promise((resolve, reject) => {
    if (handle.doc().content.includes('Race Browser')) return resolve();
    const timeout = setTimeout(() => reject(new Error('Relay did not receive browser edit')), 8_000);
    handle.on('change', () => {
      if (handle.doc().content.includes('Race Browser')) {
        clearTimeout(timeout);
        resolve();
      }
    });
  });
  const result = await pushwork(folder, server.relayUrl, ['sync'], {
    preload, env: { SPIKE_RACE_FILE: file }
  });
  assert.match(result.stdout, /SPIKE_LATE_WRITE_COMPLETED/);
  await pushwork(folder, server.relayUrl, ['sync']);
  const disk = await readFile(file, 'utf8');
  assert.match(disk, /Race Browser paragraph/);
  assert.doesNotMatch(disk, /Late direct writer/);
  assert.equal(getHistory(handle.doc()).some(entry => entry.snapshot.content.includes('Late direct writer')), false);
  t.diagnostic('Expected failure reproduced: the direct write completed before write-back but was absent from the file and Automerge history after another CLI process synced.');
});

test('stock disk rename is tested against the VFS document URL', { timeout: 70_000 }, async t => {
  const { server, folder, file } = await pilot(t);
  const handle = await server.noteHandle();
  const originalUrl = handle.url;
  await rename(file, join(folder, 'renamed.md'));
  await pushwork(folder, server.relayUrl, ['sync']);
  const directory = (await server.directoryHandle()).doc();
  assert.equal(directory['note.md'], undefined);
  assert.ok(directory['renamed.md']);
  assert.notEqual(directory['renamed.md'], originalUrl);
  assert.match(await readFile(join(folder, 'renamed.md'), 'utf8'), /Server paragraph/);
  t.diagnostic('The stock disk rename created a new VFS file document URL.');
});
