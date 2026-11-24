import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { openAccounts } from '../accounts.mjs';
import { documentExtractor } from '../intake.mjs';
import { openMcpOAuth } from '../mcp-oauth.mjs';
import { startServer } from '../server.mjs';

const password = 'local-fixture-password';
const secret = 'test-client-secret-at-least-32-characters';
const staff = { username: 'admin', password };

async function setup(t, { enabled = true, oauth = false } = {}) {
  const tmp = await mkdtemp(join(tmpdir(), 'hosted-vault-test-'));
  const root = join(tmp, 'state');
  const notes = join(tmp, 'notes');
  const data = join(tmp, 'data');
  const source = join(tmp, 'source');
  const accounts = await openAccounts(root, staff, false);
  const socket = createServer();
  await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve));
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const origin = 'http://127.0.0.1:' + port;
  const oidc = oauth && await openMcpOAuth({ origin, directory: root, accounts, clientId: 'vault-test', clientSecret: secret });
  const server = await startServer({
    workspaceRoot: root, relayDirectory: join(root, 'automerge'), port, pollMs: 80,
    hosted: { origin, accounts, mcpEnabled: enabled, oauth: oidc, extractor: documentExtractor(), intakeInterval: 60,
      paths: { knowledge: notes, input: data, raw: source, recovery: join(notes, '.workspace-recovery'),
        dataRecovery: join(data, '.workspace-recovery') } }
  });
  t.after(async () => { await server.close(); if (oidc) oidc.close(); });
  async function call(path, { method = 'GET', body, cookie, token, headers } = {}) {
    const response = await fetch(origin + path, { method, headers: { Origin: origin, ...(cookie && { Cookie: cookie }),
      ...(token && { Authorization: 'Bearer ' + token }), ...(body !== undefined && { 'Content-Type': 'application/json' }),
      ...headers }, ...(body !== undefined && { body: JSON.stringify(body) }) });
    return { status: response.status, headers: response.headers,
      body: /application\/json/.test(response.headers.get('content-type') ?? '') ? await response.json() : await response.arrayBuffer() };
  }
  async function login(username) {
    const response = await call('/api/login', { method: 'POST', body: { username, password } });
    assert.equal(response.status, 200);
    return response.headers.get('set-cookie').split(';')[0];
  }
  return { ...server, root, notes, data, source, call, login };
}

async function eventually(action) {
  for (let count = 0; count < 160; count++) {
    const result = await action();
    if (result) return result;
    await delay(100);
  }
  assert.fail('Expected state was not reached');
}

test('hosted accounts, editable shared notes, private views, API, MCP and extraction', { timeout: 55_000 }, async t => {
  const server = await setup(t);
  const { call, login } = server;
  const admin = await login('admin');
  assert.equal((await call('/workspace.json')).status, 401);
  assert.equal((await call('/mcp', { method: 'POST' })).status, 401);
  for (const [username, isAdmin] of [['alice', false], ['bob', true], ['claire', false]]) {
    assert.equal((await call('/api/users', { method: 'POST', cookie: admin, body: { username, password, admin: isAdmin } })).status, 201);
  }
  const [alice, bob, claire] = await Promise.all([login('alice'), login('bob'), login('claire')]);
  const denied = await call('/api/users', { method: 'POST', cookie: alice, body: { username: 'denied', password, admin: true } });
  assert.equal(denied.status, 403);
  assert.equal((await call('/api/users', { method: 'POST', cookie: bob, body: { username: 'delegate', password } })).status, 201);
  const accountFile = await readFile(join(server.root, 'accounts.json'), 'utf8');
  assert.ok(accountFile.includes('argon2id'));
  assert.ok(!accountFile.includes(password));

  await call('/api/folders', { method: 'POST', cookie: alice, body: { folder: 'Family' } });
  assert.deepEqual((await call('/api/folders', { cookie: bob })).body.folders, ['']);
  const note = (await call('/api/records', { method: 'POST', cookie: alice, body: {
    kind: 'knowledge', requestId: randomUUID(), title: 'Plans', markdown: '---\ntags: [kids]\n---\nFirst draft', folder: 'Family'
  } })).body;
  const path = '/api/records/' + note.id;
  assert.equal((await call(path, { cookie: bob })).status, 404);
  assert.equal((await call(path + '/snapshot', { cookie: admin })).status, 404);
  assert.equal((await call('/api/folders', { method: 'DELETE', cookie: alice, body: { folder: 'Family' } })).status, 400);
  await call(path + '/share', { method: 'PUT', cookie: alice, body: { everyone: true, userIds: [] } });
  assert.deepEqual((await call('/api/folders', { cookie: claire })).body.folders, ['', 'Family']);
  const shared = (await call(path, { cookie: bob })).body;
  assert.equal(shared.record.editable, true);
  assert.equal(shared.record.canShare, false);
  assert.match(shared.markdown, /kids/);
  assert.equal((await call(path, { method: 'PATCH', cookie: bob,
    body: { revision: shared.revision, markdown: shared.markdown + '\nCollaborator edit' } })).status, 200);
  assert.match((await call(path, { cookie: alice })).body.markdown, /Collaborator edit/);
  assert.equal((await call(path + '/share', { method: 'PUT', cookie: bob, body: { everyone: false, userIds: [] } })).status, 404);
  await call('/api/folders', { method: 'POST', cookie: bob, body: { folder: 'Moved' } });
  const moved = await call(path + '/move', { method: 'POST', cookie: bob, body: { from: 'Family', folder: 'Moved' } });
  assert.equal(moved.status, 200);
  assert.equal((await call(path, { cookie: alice })).body.record.folder, 'Moved');
  assert.equal((await call('/api/folders', { method: 'DELETE', cookie: claire, body: { folder: 'Moved' } })).status, 400);
  assert.equal((await call('/api/folders', { method: 'DELETE', cookie: alice, body: { folder: 'Family' } })).status, 200);

  const view = { name: 'Kids only', tags: ['kids'], priority: '', preset: '' };
  await call('/api/views', { method: 'POST', cookie: claire, body: { view } });
  assert.deepEqual((await call('/api/views', { cookie: await login('claire') })).body.views, [view]);
  assert.deepEqual((await call('/api/views', { cookie: alice })).body.views, []);
  const token = (await call('/api/token', { method: 'POST', cookie: bob })).body.token;
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(server.origin + '/mcp'),
    { requestInit: { headers: { Authorization: 'Bearer ' + token } } }));
  t.after(() => client.close());
  const read = await client.callTool({ name: 'read_markdown', arguments: { recordId: note.id } });
  assert.match(read.structuredContent.markdown, /Collaborator edit/);
  const changed = await client.callTool({ name: 'edit_note', arguments: { recordId: note.id,
    revision: read.structuredContent.revision, markdown: read.structuredContent.markdown + '\nMCP edit' } });
  assert.match(changed.structuredContent.markdown, /MCP edit/);
  await call(path + '/share', { method: 'PUT', cookie: alice, body: { everyone: false, userIds: [] } });
  assert.equal((await call(path + '/snapshot', { cookie: bob })).status, 404);
  assert.deepEqual((await call('/api/folders', { cookie: claire })).body.folders, ['']);

  const uploaded = await call('/api/sources', { method: 'POST', cookie: alice, body: {
    requestId: randomUUID(), name: 'receipt.html', dataBase64: Buffer.from('<h1>Invoice</h1><p>Amount due.</p>').toString('base64')
  } });
  assert.equal(uploaded.status, 201);
  const sourceId = uploaded.body.id;
  const dataRecord = await eventually(async () => {
    const response = await call('/workspace.json', { cookie: alice });
    const source = response.body.records.find(item => item.id === sourceId);
    return source?.intake.status === 'complete' && response.body.records.find(item => item.id === source.intake.dataId);
  });
  assert.equal(dataRecord.editable, true);
  assert.deepEqual(dataRecord.links, [sourceId]);
  const extracted = (await call('/api/records/' + dataRecord.id, { cookie: alice })).body;
  assert.match(extracted.markdown, /# Invoice/);
  assert.equal((await call('/api/records/' + dataRecord.id, { method: 'PATCH', cookie: alice,
    body: { revision: extracted.revision, markdown: extracted.markdown + '\nData edit' } })).status, 200);
  assert.equal((await call('/records/' + sourceId, { cookie: bob })).status, 404);
  const original = (await call('/records/' + sourceId, { cookie: alice })).body;
  assert.equal(Buffer.from(original).toString(), '<h1>Invoice</h1><p>Amount due.</p>');
  await writeFile(join(server.source, 'dropped.txt'), 'A file added on the host.', 'utf8');
  await eventually(async () => (await call('/workspace.json', { cookie: admin })).body.records
    .some(item => item.title === 'dropped.txt' && item.intake?.status === 'complete'));
});

test('hosted inline editor syncs private notes and pending changes across a reload', { timeout: 45_000 }, async t => {
  const server = await setup(t, { enabled: false });
  assert.equal((await server.call('/mcp', { method: 'POST' })).status, 404);
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  const syncResponses = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', async response => {
    const path = new URL(response.url()).pathname;
    if (path.endsWith('/snapshot') || path === '/workspace.json') {
      syncResponses.push([response.request().method(), path, response.status(),
        response.status() >= 400 ? (await response.text().catch(() => '')).slice(0, 180) : '']);
    }
  });
  await page.goto(server.origin);
  await page.getByLabel('Username').fill(staff.username);
  await page.getByLabel('Password').fill(staff.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const folderHeading = page.locator('.folder-heading');
  await folderHeading.getByRole('heading', { name: 'Folders', exact: true }).waitFor();
  assert.equal(await folderHeading.getByRole('button', { name: 'New folder', exact: true }).isVisible(), true);
  assert.equal(await page.getByRole('region', { name: 'Documents' }).getByRole('button', { name: 'New folder', exact: true }).count(), 0);
  assert.equal(await page.getByRole('region', { name: 'Saved views', exact: true }).count(), 0);
  await page.locator('.note-filters summary').click();
  assert.deepEqual(await page.getByRole('combobox', { name: 'Saved view' }).locator('option').allTextContents(), [
    'Choose a saved view'
  ]);
  await page.getByRole('button', { name: 'New note', exact: true }).click();
  await page.getByLabel('Title').fill('Hosted pilot');
  const editor = page.getByRole('textbox', { name: 'Visual Markdown editor' });
  await editor.click();
  await page.keyboard.insertText('Hosted draft.');
  const reader = page.getByRole('region', { name: 'Reader' });
  await reader.getByRole('button', { name: 'New folder', exact: true }).click();
  const folderDialog = page.getByRole('dialog', { name: 'New folder', exact: true });
  await folderDialog.getByLabel('Name', { exact: true }).fill('Created in draft');
  await folderDialog.getByRole('button', { name: 'Create folder', exact: true }).click();
  await folderDialog.waitFor({ state: 'hidden' });
  assert.equal(await reader.getByRole('combobox', { name: 'Folder', exact: true }).inputValue(), 'Created in draft');
  assert.equal(await page.getByLabel('Title').inputValue(), 'Hosted pilot');
  assert.equal(await editor.innerText(), 'Hosted draft.');
  await page.getByRole('button', { name: 'Create note', exact: true }).click();
  await page.getByRole('heading', { name: 'Hosted pilot', exact: true }).waitFor();
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.reload();
  await editor.click();
  await page.keyboard.press('End');
  await page.keyboard.insertText(' Offline update.');
  await page.getByText('Saved on this device', { exact: true }).waitFor();
  let dropped = false;
  await page.route('**/snapshot', route => {
    if (!dropped && route.request().method() === 'POST') {
      dropped = true;
      return route.abort();
    }
    return route.continue();
  });
  await context.setOffline(false);
  await page.getByText('Written to vault', { exact: true }).waitFor({ timeout: 12_000 }).catch(async error => {
    const [record] = server.vault.list('knowledge');
    const published = record && (await server.vault.handle(record.id)).doc().content;
    throw new Error(JSON.stringify({ responses: syncResponses.slice(-16), errors, published,
      local: await editor.innerText(), online: await page.evaluate(() => navigator.onLine),
      status: await page.locator('[data-connection]').textContent() }), { cause: error });
  });
  assert.equal(dropped, true);
  const [note] = server.vault.list('knowledge');
  assert.match(await readFile(join(server.notes, 'Created in draft', note.id + '.md'), 'utf8'), /Offline update/);
  await page.getByRole('button', { name: 'Account', exact: true }).click();
  const account = page.getByRole('dialog', { name: 'Account', exact: true });
  await account.getByLabel('Username').fill('reader');
  await account.getByLabel('Initial password').fill(password);
  await account.getByRole('button', { name: 'Create account', exact: true }).click();
  await account.getByText('Account created.', { exact: true }).waitFor();
  await account.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  const sharing = page.getByRole('dialog', { name: 'Share note', exact: true });
  await sharing.getByRole('checkbox', { name: 'Share with all' }).check();
  await sharing.getByRole('button', { name: 'Save sharing', exact: true }).click();
  await sharing.waitFor({ state: 'hidden' });

  const collaborator = await browser.newPage();
  await collaborator.goto(server.origin + note.href);
  await collaborator.getByLabel('Username').fill('reader');
  await collaborator.getByLabel('Password').fill(password);
  await collaborator.getByRole('button', { name: 'Sign in', exact: true }).click();
  const sharedEditor = collaborator.getByRole('textbox', { name: 'Visual Markdown editor' });
  await sharedEditor.click();
  await collaborator.keyboard.press('End');
  await collaborator.keyboard.insertText(' Shared edit.');
  await collaborator.getByText('Written to vault', { exact: true }).waitFor();
  await editor.getByText(/Shared edit/).waitFor();
  await page.getByRole('button', { name: /^Data \d+$/ }).click();
  await page.getByRole('button', { name: 'New note', exact: true }).click();
  await page.getByRole('heading', { name: 'New note', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Close draft', exact: true }).click();
  await page.getByRole('heading', { name: 'Data', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Add data', exact: true }).click();
  await page.getByRole('heading', { name: 'Add data', exact: true }).waitFor();
  assert.deepEqual(errors, []);
});

test('MCP OAuth authorizes the signed-in account and binds access to MCP', { timeout: 45_000 }, async t => {
  const server = await setup(t, { oauth: true });
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const redirects = [];
  page.on('response', response => {
    const url = new URL(response.url());
    redirects.push(response.request().method() + ' ' + url.pathname.split('/').slice(0, 3).join('/') + ' ' + response.status());
  });
  page.on('console', message => { if (message.type() === 'error') redirects.push(message.text().slice(0, 180)); });
  await page.route(/^https:\/\/chatgpt\.com\/connector_platform_oauth_redirect/, route => route.fulfill({ body: 'Callback' }));
  const callback = 'https://chatgpt.com/connector_platform_oauth_redirect';
  const verifier = 'a'.repeat(43);
  const params = new URLSearchParams({
    client_id: 'vault-test', response_type: 'code', redirect_uri: callback, code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), scope: 'vault:use',
    resource: server.origin + '/mcp', state: 'test-state'
  });
  const discovery = await server.call('/.well-known/oauth-protected-resource/mcp');
  assert.equal(discovery.body.resource, server.origin + '/mcp');
  await page.goto(server.origin + '/oauth/authorize?' + params);
  await page.getByLabel('Username').fill(staff.username);
  await page.getByLabel('Password').fill(staff.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Allow', exact: true }).click({ timeout: 6000 }).catch(async error => {
    throw new Error('Consent page did not load: ' + JSON.stringify(redirects) + ' ' +
      (await page.locator('body').innerText()).slice(0, 300), { cause: error });
  });
  await page.waitForURL(url => url.origin + url.pathname === callback, { timeout: 6000 }).catch(async error => {
    throw new Error('OAuth callback did not load: ' + JSON.stringify(redirects) + ' ' +
      (await page.locator('body').innerText()).slice(0, 350), { cause: error });
  });
  const code = new URL(page.url()).searchParams.get('code');
  assert.ok(code);
  const request = await fetch(server.origin + '/oauth/token', { method: 'POST', body: new URLSearchParams({
    client_id: 'vault-test', client_secret: secret, redirect_uri: callback, grant_type: 'authorization_code', code,
    code_verifier: verifier, resource: server.origin + '/mcp'
  }) });
  const result = await request.json();
  assert.equal(request.status, 200, result.error_description);
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(server.origin + '/mcp'),
    { requestInit: { headers: { Authorization: 'Bearer ' + result.access_token } } }));
  t.after(() => client.close());
  assert.ok((await client.listTools()).tools.some(tool => tool.name === 'edit_note'));
  assert.equal((await server.call('/api/session', { token: result.access_token })).status, 401);
});
