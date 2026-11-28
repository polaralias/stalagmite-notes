import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { change, from } from '@automerge/automerge';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { chromium, devices } from 'playwright';
import { original, rkeRecord } from '../fixtures.mjs';
import { startServer } from '../server.mjs';
import { applyMarkdownEdit } from '../src/markdown-edit.js';

const fixture = '# One record\n\nPhone paragraph.\n\nServer paragraph.\n';

test('running preview serves assets added by a later build', async t => {
  const server = await startServer(await setup());
  t.after(() => server.close());
  const name = 'preview-check-' + randomBytes(8).toString('hex') + '.js';
  const path = new URL('../dist/assets/' + name, import.meta.url);
  await writeFile(path, 'export {};', { flag: 'wx' });
  t.after(() => unlink(path));
  const href = '/assets/' + name;
  const response = await fetch(server.origin + href);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'export {};');
  assert.ok((await (await fetch(server.origin + '/offline-assets.json')).json()).includes(href));
});

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'markdown-workspace-build-'));
  return { workspaceRoot: root, relayDirectory: join(root, 'relay'), token: randomBytes(32).toString('hex'), rkeRecord: rkeRecord() };
}

async function eventually(check) {
  const deadline = Date.now() + 12_000;
  do {
    if (await check()) return;
    await delay(60);
  } while (Date.now() < deadline);
  throw new Error('Workspace did not reach expected state');
}

async function mcpClient(server, token) {
  const client = new Client({ name: 'first-slice-test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', server.origin), {
    requestInit: { headers: { Authorization: 'Bearer ' + token } }
  }));
  return client;
}

async function call(client, name, args) {
  const result = await client.callTool({ name, arguments: args });
  assert.ok(!result.isError, JSON.stringify(result.content));
  return result.structuredContent;
}

test('line-anchored edits preserve Unicode and unrelated Markdown literally', () => {
  const before = '# 🌱 Record\r\n\r\n**Keep** 🐈 here.\r\n\r\n| A | B |\r\n';
  const after = before.replace('🐈 here.', '🧭 over there.').replace('| A | B |', '| A | C |');
  const result = change(from({ content: before }), doc => applyMarkdownEdit(doc, before, after));
  assert.equal(result.content, after);
});

test('MCP Raw → Input → Knowledge, stable rename, offline phone edit and original', { timeout: 75_000 }, async t => {
  const options = await setup();
  const server = await startServer(options);
  t.after(() => server.close());
  assert.equal((await fetch(server.origin + '/mcp', { method: 'POST' })).status, 401);
  const client = await mcpClient(server, options.token);
  t.after(() => client.close());
  assert.ok((await client.listTools()).tools.some(tool => tool.name === 'stage_input_markdown'));
  const raw = await call(client, 'store_raw_file', {
    requestId: 'raw-1', name: 'My original.png', dataBase64: original.toString('base64')
  });
  const input = await call(client, 'stage_input_markdown', {
    requestId: 'input-1', title: 'Extraction', markdown: '# Extraction\n\nOriginal referenced.\n', sourceIds: [raw.id]
  });
  const args = { requestId: 'know-1', title: 'One record', markdown: fixture, sourceIds: [raw.id, input.id] };
  const [note, same] = await Promise.all([
    call(client, 'create_knowledge_note', args), call(client, 'create_knowledge_note', args)
  ]);
  assert.equal(same.id, note.id);
  assert.equal((await client.callTool({ name: 'create_knowledge_note', arguments: { ...args, markdown: fixture + 'changed' } })).isError, true);
  assert.deepEqual((await call(client, 'list_records', { kind: 'knowledge' })).records.map(record => record.id), [note.id]);
  assert.equal((await call(client, 'read_markdown', { recordId: input.id })).markdown, '# Extraction\n\nOriginal referenced.\n');
  assert.equal((await call(client, 'link_records', { fromId: note.id, toId: input.id })).links.length, 2);
  assert.deepEqual(Buffer.from(await (await fetch(server.origin + raw.href)).arrayBuffer()), original);

  const initial = join(server.vault.directories.knowledge, note.id + '.md');
  const renamed = join(server.vault.directories.knowledge, 'record-renamed.md');
  await rename(initial, renamed);
  await server.vault.scan();
  assert.equal(server.vault.get(note.id).url, note.url);
  assert.equal(server.vault.get(note.id).href, note.href);

  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const context = await browser.newContext(devices['Pixel 7']);
  let page = await context.newPage();
  await page.goto(server.origin + note.href);
  await page.waitForFunction(() => document.querySelector('[data-raw-status]')?.textContent === 'Original available offline' && navigator.serviceWorker.controller);
  await page.close();
  await context.setOffline(true);
  page = await context.newPage();
  await page.goto(server.origin + note.href);
  const visual = page.getByRole('textbox', { name: 'Visual Markdown editor' });
  await visual.waitFor();
  assert.equal(await visual.getAttribute('contenteditable'), 'true');
  assert.equal(await page.getByRole('button', { name: 'Edit', exact: true }).count(), 0);
  await page.getByRole('button', { name: 'Details', exact: true }).tap();
  await page.getByRole('dialog', { name: 'Record details' })
    .getByRole('link', { name: 'Sources', exact: true }).tap();
  await page.getByRole('button', { name: 'Open original' }).tap();
  assert.deepEqual(Buffer.from(await page.getByRole('img', { name: 'My original.png' }).evaluate(async image => {
    await image.decode();
    return [...new Uint8Array(await (await fetch(image.src)).arrayBuffer())];
  })), original);
  await visual.getByText('Phone paragraph.', { exact: true }).tap();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+End');
  assert.equal(await page.evaluate(() => getSelection().toString()), 'Phone paragraph.');
  await page.getByRole('button', { name: 'Bold', exact: true }).tap();
  assert.equal(await visual.locator('strong').textContent({ timeout: 3_000 }), 'Phone paragraph.');
  await page.getByRole('button', { name: 'Undo', exact: true }).tap();
  assert.equal(await visual.locator('strong').count(), 0);
  await page.getByText('More', { exact: true }).tap();
  await page.getByRole('button', { name: 'Redo', exact: true }).tap();
  assert.equal(await visual.locator('strong').textContent({ timeout: 3_000 }), 'Phone paragraph.');
  await page.waitForFunction(() => document.querySelector('[data-save-status]').textContent === 'Saved on this device');
  await page.getByRole('textbox', { name: 'Name', exact: true }).tap();
  const disk = await readFile(renamed, 'utf8');
  await writeFile(renamed, disk.replace('Server paragraph.', 'Server edited directly.'));
  await server.vault.scan();
  await context.setOffline(false);
  await eventually(async () => {
    const text = await readFile(renamed, 'utf8');
    return text.includes('**Phone paragraph.**') && text.includes('Server edited directly.');
  });
  await page.waitForFunction(() => document.querySelector('[data-markdown]').value.includes('Server edited directly.'));
  await page.getByText('Written to vault', { exact: true }).waitFor({ timeout: 12_000 });
});

test('guarded write-back retains a late atomic save through interrupted publication and server restart', { timeout: 50_000 }, async t => {
  const options = await setup();
  let race = false;
  let server = await startServer({
    ...options, pollMs: 0, bridgeOptions: {
      async beforeDetach(path) {
        if (!race) return;
        const temporary = path + '.codex';
        await writeFile(temporary, (await readFile(path, 'utf8')).replace('Server paragraph.', 'Late Codex save.'));
        await rename(temporary, path);
      },
      afterDetach() {
        if (!race) return;
        race = false;
        throw new Error('simulated interruption immediately after displacement');
      }
    }
  });
  t.after(() => server.close());
  const note = await server.vault.deposit('knowledge', {
    requestId: 'race', title: 'One record', markdown: fixture
  });
  const path = join(server.vault.directories.knowledge, note.id + '.md');
  const handle = await server.vault.handle(note.id);
  handle.change(doc => applyMarkdownEdit(doc, fixture, fixture.replace('Phone paragraph.', 'Phone edit received.')));
  race = true;
  await assert.rejects(server.vault.scan(), /simulated interruption/);
  await server.close();
  server = await startServer({ ...options, pollMs: 0 });
  await server.vault.scan();
  assert.match(await readFile(path, 'utf8'), /Late Codex save/);
  assert.match(await readFile(path, 'utf8'), /Phone edit received/);
  const settings = await (await fetch(server.origin + '/workspace.json?id=' + note.id)).json();
  assert.equal(settings.note.url, note.url);
  const recovery = await fetch(server.origin + settings.recoveries[0].href);
  assert.match(await recovery.text(), /Late Codex save/);
});

test('guarded write-back leaves a file created in the publication gap alone', { timeout: 45_000 }, async t => {
  const options = await setup();
  let inGap;
  const server = await startServer({
    ...options, pollMs: 0, bridgeOptions: {
      async afterDetach(path) {
        if (!inGap) return;
        const bytes = inGap;
        inGap = undefined;
        await writeFile(path, bytes, { flag: 'wx' });
      }
    }
  });
  t.after(() => server.close());
  const note = await server.vault.deposit('knowledge', { requestId: 'gap', title: 'One record', markdown: fixture });
  const path = join(server.vault.directories.knowledge, note.id + '.md');
  const handle = await server.vault.handle(note.id);
  handle.change(doc => applyMarkdownEdit(doc, fixture, fixture.replace('Phone paragraph.', 'Phone edit received.')));
  inGap = (await readFile(path, 'utf8')).replace('Server paragraph.', 'Writer filled the gap.');
  await server.vault.scan();
  assert.match(await readFile(path, 'utf8'), /Writer filled the gap/);
  await server.vault.scan();
  const text = await readFile(path, 'utf8');
  assert.match(text, /Writer filled the gap/);
  assert.match(text, /Phone edit received/);
});

test('completed write-back gives the user the exact direct save that arrived after scanning', { timeout: 45_000 }, async t => {
  const options = await setup();
  let competingBytes;
  let intercept = false;
  const server = await startServer({
    ...options, pollMs: 0, bridgeOptions: {
      async beforeDetach(path) {
        if (!intercept) return;
        intercept = false;
        competingBytes = Buffer.from((await readFile(path, 'utf8')).replace('Server paragraph.', 'Exact late direct save.'));
        const staged = path + '.codex';
        await writeFile(staged, competingBytes);
        await rename(staged, path);
      }
    }
  });
  t.after(() => server.close());
  const note = await server.vault.deposit('knowledge', { requestId: 'late', title: 'One record', markdown: fixture });
  const path = join(server.vault.directories.knowledge, note.id + '.md');
  const handle = await server.vault.handle(note.id);
  handle.change(doc => applyMarkdownEdit(doc, fixture, fixture.replace('Phone paragraph.', 'Phone edit received.')));
  intercept = true;
  await server.vault.scan();
  assert.match(await readFile(path, 'utf8'), /Phone edit received/);
  const settings = await (await fetch(server.origin + '/workspace.json?id=' + note.id)).json();
  assert.deepEqual(Buffer.from(await (await fetch(server.origin + settings.recoveries[0].href)).arrayBuffer()), competingBytes);
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(server.origin + note.href);
  await page.getByRole('button', { name: 'Recover competing file save' }).click();
  const recovery = page.getByRole('dialog', { name: 'Review competing save' });
  await recovery.waitFor({ timeout: 5000 });
  await page.waitForFunction(() => document.querySelector('[data-recovery-status]').textContent !== 'Loading saved file',
    null, { timeout: 5000 });
  assert.equal(await recovery.locator('[data-recovery-status]').textContent(), '');
  await recovery.getByRole('link', { name: 'Download recovered Markdown' }).waitFor({ timeout: 5000 });
  assert.match(await recovery.locator('[data-current-version]').textContent(), /Phone edit received/);
  assert.match(await recovery.locator('[data-recovered-version]').textContent(), /Exact late direct save/);
});
