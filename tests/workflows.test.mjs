import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { chromium, devices } from 'playwright';
import yazl from 'yazl';
import { inspectDocx } from '../docx-package.mjs';
import { original } from '../fixtures.mjs';
import { startIntake } from '../intake.mjs';
import { startServer } from '../server.mjs';
import { DELETED_RETENTION_MS } from '../vault.mjs';
import { workspaceApi } from '../workspace-api.mjs';

async function setup(t, bridgeOptions) {
  const root = await mkdtemp(join(tmpdir(), 'stalagmite-workflow-'));
  const server = await startServer({ workspaceRoot: root, relayDirectory: join(root, 'relay'),
    token: randomUUID(), bridgeOptions, pollMs: 0 });
  t.after(() => server.close());
  return { ...server, root };
}

async function eventually(action) {
  for (let remaining = 100; remaining > 0; remaining--) {
    const value = await action();
    if (value) return value;
    await delay(100);
  }
  assert.fail('Expected state was not reached');
}

test('deletion, expiry, collision and server recovery move the Markdown file and preserve identity', async t => {
  let now = Date.parse('2026-12-10T12:00:00Z');
  const { root, vault } = await setup(t, { now: () => now });
  await vault.createFolder('Work', 'owner');
  const note = await vault.deposit('knowledge', {
    requestId: 'retain-note', title: 'Keep my history', folder: 'Work', markdown: 'Retained content.'
  }, 'owner');
  const id = note.id;
  const display = await vault.renameNote(id, { from: note.fileName, name: 'Renamed file.md' }, 'owner');
  assert.equal(display.title, note.title);
  const notePath = join(vault.directories.knowledge, 'Work', display.fileName);
  const retainedPath = join(root, 'deleted', 'recent', id, display.fileName);
  const archivePath = join(root, 'deleted', 'archive', id, display.fileName);
  const bytes = await readFile(notePath);
  await vault.share(id, { everyone: true, userIds: [] }, 'owner');
  await assert.rejects(vault.deleteNote(id, 'collaborator'), /Record not found/);
  await vault.deleteNote(id, 'owner');
  assert.deepEqual(await readFile(retainedPath), bytes);
  await assert.rejects(readFile(notePath), { code: 'ENOENT' });
  assert.equal(vault.list('knowledge', 'collaborator').length, 0);
  assert.equal(vault.deletedNotes('collaborator').length, 0);
  assert.equal(vault.deletedNotes('owner')[0].id, id);
  assert.equal((await vault.restoreDeleted(id, 'owner')).url, note.url);
  assert.deepEqual(await readFile(notePath), bytes);
  await vault.deleteNote(id, 'owner');
  now += DELETED_RETENTION_MS - 1;
  await vault.scan();
  assert.equal(vault.deletedNotes('owner').length, 1);
  now++;
  await mkdir(dirname(archivePath), { recursive: true });
  await writeFile(archivePath, 'Occupied');
  await assert.rejects(vault.scan(), /occupies/);
  assert.equal(vault.deletedNotes('owner').length, 1);
  assert.deepEqual(await readFile(retainedPath), bytes);
  assert.equal(await readFile(archivePath, 'utf8'), 'Occupied');
  await unlink(archivePath);
  await vault.scan();
  assert.equal(vault.deletedNotes('owner').length, 0);
  await assert.rejects(vault.restoreDeleted(id, 'owner'), /Record not found/);
  assert.deepEqual(await readFile(archivePath), bytes);
  assert.equal((await vault.recoverArchived(id)).id, id);
  assert.deepEqual(await readFile(notePath), bytes);
  assert.equal((await vault.handle(id, 'collaborator')).doc().content, 'Retained content.');
});

test('an interrupted deletion restores the active note on restart and can be retried', async t => {
  const root = await mkdtemp(join(tmpdir(), 'stalagmite-delete-restart-'));
  const options = { workspaceRoot: root, relayDirectory: join(root, 'relay'), token: randomUUID(), pollMs: 0 };
  let server = await startServer({ ...options, bridgeOptions: { afterDetach() { throw new Error('Interrupted after detach'); } } });
  t.after(() => server?.close());
  const note = await server.vault.deposit('knowledge', {
    requestId: 'interrupted-delete', title: 'Interrupted note', markdown: 'Still here.'
  });
  const file = join(server.vault.directories.knowledge, note.fileName);
  const original = await readFile(file);
  await assert.rejects(server.vault.deleteNote(note.id), /Interrupted after detach/);
  await assert.rejects(readFile(file), { code: 'ENOENT' });
  await server.close();
  server = await startServer(options);
  await server.vault.scan();
  assert.equal(server.vault.get(note.id).url, note.url);
  assert.deepEqual(await readFile(file), original);
  await server.vault.deleteNote(note.id);
  assert.equal(server.vault.deletedNotes()[0].id, note.id);
});

async function docxFixture(text = 'Word text') {
  const zip = new yazl.ZipFile();
  const manifest = '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';
  zip.addBuffer(Buffer.from(manifest), '[Content_Types].xml');
  zip.addBuffer(Buffer.from('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:body><w:p><w:r><w:t>' + text + '</w:t></w:r></w:p></w:body></w:document>'), 'word/document.xml');
  zip.addBuffer(original, 'word/media/extensionless');
  zip.end();
  const chunks = [];
  for await (const chunk of zip.outputStream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

test('DOCX compatibility repair preserves the original and OCR creates separately linked Data', async t => {
  const { vault } = await setup(t);
  const bytes = await docxFixture();
  const repaired = await inspectDocx(bytes);
  assert.notDeepEqual(repaired.bytes, bytes);
  assert.deepEqual(repaired.images[0].bytes, original);
  assert.deepEqual((await inspectDocx(repaired.bytes)).bytes, repaired.bytes);
  await assert.rejects(inspectDocx(await docxFixture('Broken & XML')), /Invalid XML in the DOCX main document/);
  const owner = { id: 'uploader' };
  let imageOcr = 0;
  async function extractor({ bytes, extension, inspected }) {
    if (extension === '.docx') {
      assert.equal(inspected, true);
      assert.deepEqual(bytes, repaired.bytes);
      return 'Word text';
    }
    assert.equal(extension, '.png');
    imageOcr++;
    return 'Image text';
  }
  const intake = startIntake(vault, owner.id, extractor, { discoverFiles: false, interval: 50 });
  t.after(() => intake.close());
  const api = workspaceApi(vault, owner, { intake: true, extractor });
  const source = await api.upload({ requestId: 'repair-docx', name: 'Sample.docx', dataBase64: bytes.toString('base64') });
  const extracted = await eventually(() => {
    const latest = api.record(source.id);
    assert.notEqual(latest.intake.status, 'failed', latest.intake.error);
    return latest.intake.dataId;
  });
  assert.deepEqual((await api.bytes(source.id)).bytes, bytes);
  const [image] = api.images(source.id);
  const markdown = (await api.read(extracted)).markdown;
  assert.match(markdown, /Word text/);
  assert.ok(markdown.includes(`![Image 1](${image.path})`));
  assert.equal(imageOcr, 0);
  const [data, replay] = await Promise.all([api.extractImage(source.id, 1), api.extractImage(source.id, 1)]);
  assert.equal(data.id, replay.id);
  assert.equal(data.title, 'Image 1 from Sample.docx');
  assert.deepEqual(data.imageOrigin, { sourceId: source.id, image: 1 });
  assert.deepEqual(data.links, [source.id]);
  assert.equal((await api.read(extracted)).markdown, markdown);
  const plain = await api.upload({ requestId: 'plain-image', name: 'Standalone.png', dataBase64: original.toString('base64') });
  const automatic = await eventually(() => api.record(plain.id).intake.dataId);
  assert.equal((await api.read(automatic)).markdown, 'Image text');
  assert.equal(imageOcr, 2);
});

test('review attribution and embedded image serving follow shared note permissions', async t => {
  const { vault } = await setup(t);
  const owner = { id: 'owner', username: 'Owner' };
  const reviewer = { id: 'reviewer', username: 'Reviewer' };
  const accounts = { members: () => [owner, reviewer] };
  const api = workspaceApi(vault, owner, { accounts });
  const shared = workspaceApi(vault, reviewer, { accounts });
  const source = await api.upload({ requestId: 'private-image', name: 'Test.png', dataBase64: original.toString('base64') });
  const [image] = api.images(source.id);
  const main = await api.capture({ requestId: 'review-main', kind: 'knowledge', title: 'Main', markdown: `![Example](${image.path})` });
  const dependency = await api.capture({ requestId: 'dependency', kind: 'knowledge', title: 'Dependency', markdown: 'Original.' });
  const steady = await api.capture({ requestId: 'steady', kind: 'knowledge', title: 'Steady', markdown: 'Unchanged.' });
  for (const note of [main, dependency, steady]) await api.share(note.id, { everyone: true, userIds: [] });
  assert.equal((await shared.review(main.id)).enabled, false);
  await shared.markReviewed(main.id, { linkedNoteIds: [dependency.id, steady.id] });
  const current = await shared.read(dependency.id);
  await shared.edit(dependency.id, { revision: current.revision, markdown: 'Changed.' });
  const state = await api.review(main.id);
  assert.equal(state.reviewerName, reviewer.username);
  assert.equal(state.needsReview, true);
  assert.deepEqual(state.linked.map(item => [item.title, item.changed, item.changedBy]),
    [['Dependency', true, 'Reviewer'], ['Steady', false, undefined]]);
  await assert.rejects(shared.image(source.id, 1), /Record not found/);
  assert.deepEqual((await shared.image(source.id, 1, main.id)).bytes, original);
  await assert.rejects(shared.image(source.id, 1, steady.id), /Record not found/);
  const copied = await shared.read(steady.id);
  await shared.edit(steady.id, { revision: copied.revision, markdown: `![Could not grant](${image.path})` });
  await vault.scan();
  await assert.rejects(shared.image(source.id, 1, steady.id), /Record not found/);
  await api.share(main.id, { everyone: false, userIds: [] });
  await assert.rejects(shared.image(source.id, 1, main.id), /Record not found/);
});

test('mobile library honours safe-area insets, note actions, and incoming shared text', { timeout: 45_000 }, async t => {
  const { origin, vault } = await setup(t);
  const source = await workspaceApi(vault).upload({ requestId: 'fixture-png', name: 'Fixture.png', dataBase64: original.toString('base64') });
  const note = await vault.deposit('knowledge', { requestId: 'fixture-note', folder: 'Parent/Child', title: 'Fixture note',
    markdown: `## Heading\n\n![Fixture image](/api/records/${source.id}/images/1)\n` });
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ ...devices['Pixel 7'], viewport: { width: 390, height: 740 } });
  page.setDefaultTimeout(9_000);
  await page.goto(origin + note.href);
  await page.getByRole('img', { name: 'Fixture image', exact: true }).waitFor();
  const protocol = await page.context().newCDPSession(page);
  await protocol.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 28, right: 20, bottom: 24, left: 20 } });
  assert.ok(await page.locator('#record .ft').evaluate(node => node.getBoundingClientRect().bottom <= innerHeight - 24));
  await page.getByRole('button', { name: 'Details', exact: true }).tap();
  const details = page.getByRole('dialog', { name: 'Record details' });
  assert.ok((await details.boundingBox()).x >= 20);
  await details.getByRole('button', { name: 'Rename file', exact: true }).tap();
  const rename = page.getByRole('dialog', { name: 'Rename note file' });
  await rename.getByRole('textbox', { name: 'Markdown filename' }).fill('Fixture renamed.md');
  await rename.getByRole('button', { name: 'Rename file', exact: true }).tap();
  await rename.waitFor({ state: 'hidden' });
  assert.equal(vault.get(note.id).fileName, 'Fixture renamed.md');
  await page.getByRole('button', { name: 'Details', exact: true }).tap();
  await details.getByRole('button', { name: 'Delete', exact: true }).tap();
  const deletion = page.getByRole('dialog', { name: 'Delete note?' });
  await deletion.getByRole('button', { name: 'Cancel', exact: true }).tap();
  assert.equal(vault.get(note.id).fileName, 'Fixture renamed.md');
  await page.getByRole('button', { name: 'Details', exact: true }).tap();
  await details.getByRole('button', { name: 'Delete', exact: true }).tap();
  await deletion.getByRole('button', { name: 'Delete note', exact: true }).tap();
  await page.getByRole('button', { name: 'Deleted', exact: true }).tap();
  await page.getByRole('dialog', { name: 'Deleted notes' }).getByRole('button', { name: 'Restore' }).tap();
  await page.getByRole('img', { name: 'Fixture image', exact: true }).waitFor();
  assert.equal(vault.get(note.id).fileName, 'Fixture renamed.md');
  await page.evaluate(() => {
    window.print = () => {
      document.documentElement.dataset.printableNote = document.querySelector('.print-note h1')?.textContent;
      window.dispatchEvent(new Event('afterprint'));
    };
    Object.defineProperty(navigator, 'share', { configurable: true, value: async ({ text }) => {
      document.documentElement.dataset.sharedText = text;
    } });
  });
  await page.getByRole('button', { name: 'Details', exact: true }).tap();
  await details.getByRole('button', { name: 'Print', exact: true }).tap();
  await page.waitForFunction(() => document.documentElement.dataset.printableNote === 'Fixture note');
  await page.getByRole('button', { name: 'Details', exact: true }).tap();
  await details.getByRole('button', { name: 'Share or export' }).tap();
  const share = page.getByRole('dialog', { name: 'Share or export' });
  await share.getByRole('button', { name: 'Share note text' }).tap();
  assert.match(await page.locator('html').getAttribute('data-shared-text'), /## Heading/);
  await share.getByRole('button', { name: 'Close', exact: true }).tap();

  const desktop = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await desktop.goto(origin);
  await desktop.getByRole('heading', { name: 'Fixture note', exact: true }).waitFor();
  await desktop.getByRole('button', { name: /Fixture note/ }).hover();
  await desktop.mouse.down();
  const root = desktop.getByRole('button', { name: 'Notes root 0' });
  await root.hover();
  await root.hover();
  await desktop.waitForFunction(() => document.querySelector('.drop-target'));
  await desktop.mouse.up();
  await eventually(() => vault.get(note.id).folder === '');
  assert.equal(vault.get(note.id).fileName, 'Fixture renamed.md');

  await page.getByRole('button', { name: 'Details', exact: true }).tap();
  await details.getByRole('button', { name: 'Insert image', exact: true }).tap();
  const insert = page.getByRole('dialog', { name: 'Insert image' });
  await insert.getByLabel('Image file').setInputFiles({ name: 'Added.png', mimeType: 'image/png', buffer: original });
  await insert.getByRole('button', { name: 'Upload and insert' }).tap();
  await page.getByRole('img', { name: 'Added.png', exact: true }).waitFor();
  const edited = await serverRead();
  assert.match(edited, /!\[Added\.png\]\(\/api\/records\/[a-f0-9-]+\/images\/1\)/);

  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await Promise.all([page.waitForURL(/incoming-share=/), page.evaluate(() => {
    const form = document.createElement('form');
    form.method = 'POST';
    form.action = '/incoming-share';
    form.enctype = 'multipart/form-data';
    for (const [name, value] of [['title', 'Shared example'], ['text', 'Sent from another app.']]) {
      const field = document.createElement('input');
      field.name = name;
      field.value = value;
      form.append(field);
    }
    document.body.append(form);
    form.submit();
  })]);
  await page.getByRole('dialog', { name: 'Share to Stalagmite' }).getByRole('button', { name: 'Open draft' }).tap();
  assert.equal(await page.getByRole('textbox', { name: 'Title', exact: true }).inputValue(), 'Shared example');
  assert.equal(await page.getByRole('textbox', { name: 'Visual Markdown editor' }).innerText(), 'Sent from another app.');

  async function serverRead() {
    return eventually(async () => {
      const markdown = (await vault.handle(note.id)).doc().content;
      return markdown.includes('Added.png') && markdown;
    });
  }
});
