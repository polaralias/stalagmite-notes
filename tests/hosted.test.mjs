import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { createServer as createHttpServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { openAccounts } from '../accounts.mjs';
import { documentExtractor } from '../intake.mjs';
import { openMcpOAuth } from '../mcp-oauth.mjs';
import { openGoogleSignIn } from '../google-oauth.mjs';
import { startServer } from '../server.mjs';

const password = 'local-fixture-password';
const secret = 'test-client-secret-at-least-32-characters';
const staff = { username: 'admin', password };

test('Google allowlist separates recovery credentials and updates roles without changing personal account IDs', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'vault-google-admins-'));
  const ownerEmail = 'owner@gmail.com';
  const otherEmail = 'second@gmail.com';
  const owner = { email: ownerEmail, sub: 'owner-subject' };
  const cookie = ({ token }) => ({ headers: { cookie: 'vault_session=' + token } });
  const legacy = await openAccounts(directory, staff, false, { adminGoogleEmail: ownerEmail });
  const oldPasswordSession = await legacy.login(staff, 'test');
  const ownLogin = await legacy.loginWithGoogle(owner);
  const oldToken = await legacy.issueToken(ownLogin.user);
  assert.equal(ownLogin.user.id, legacy.bootstrapId);
  await legacy.writeViews(ownLogin.user, [{ name: 'Mine' }]);

  const accounts = await openAccounts(directory, staff, false, {
    adminGoogleEmails: ' OWNER@gmail.com, second@gmail.com '
  });
  const personal = accounts.authenticate(cookie(ownLogin), { googleOnly: true });
  assert.equal(personal.id, ownLogin.user.id);
  assert.equal(personal.googleEmail, ownerEmail);
  assert.equal(personal.username, 'owner');
  assert.equal(personal.admin, true);
  assert.deepEqual(accounts.views(personal), [{ name: 'Mine' }]);
  assert.notEqual(accounts.bootstrapId, personal.id);
  assert.equal(accounts.account(accounts.bootstrapId).username, 'admin');
  assert.equal(accounts.googlePrincipal(accounts.bootstrapId), undefined);
  assert.equal(accounts.authenticate(cookie(oldPasswordSession)), undefined);
  assert.equal(accounts.authenticate({ headers: { authorization: 'Bearer ' + oldToken.token } }), undefined);
  assert.equal(await accounts.loginWithGoogle({ ...owner, sub: 'imposter' }), undefined);
  assert.equal(await accounts.loginWithGoogle({ email: 'stranger@gmail.com', sub: 'stranger' }), undefined);
  const second = await accounts.loginWithGoogle({ email: otherEmail, sub: 'second-subject' });
  assert.equal(second.user.admin, true);
  assert.notEqual(second.user.id, personal.id);
  assert.notEqual(second.user.id, accounts.bootstrapId);
  assert.throws(() => accounts.create(personal, { username: 'reader', googleEmail: 'reader@gmail.com', admin: true }, true),
    /managed by ADMIN_GOOGLE_EMAILS/);
  await accounts.create(personal, { username: 'reader', googleEmail: 'reader@gmail.com' }, true);
  const reader = await accounts.loginWithGoogle({ email: 'reader@gmail.com', sub: 'reader-subject' });
  assert.equal(reader.user.admin, false);
  const apiToken = await accounts.issueToken(personal);

  const changed = await openAccounts(directory, staff, false, { adminGoogleEmails: otherEmail });
  assert.equal(changed.bootstrapId, accounts.bootstrapId);
  assert.equal(changed.authenticate(cookie(ownLogin), { googleOnly: true }).admin, false);
  assert.equal(changed.authenticate({ headers: { authorization: 'Bearer ' + apiToken.token } }).admin, false);
  assert.equal(changed.googleAccount(accounts.googlePrincipal(personal.id)).admin, false);
  assert.equal(changed.authenticate(cookie(second), { googleOnly: true }).admin, true);
  const recovery = await openAccounts(directory, staff, false);
  const recoveryLogin = await recovery.login(staff, 'test');
  assert.equal(recoveryLogin.user.id, accounts.bootstrapId);
  assert.equal(recoveryLogin.user.admin, true);
  assert.equal(await recovery.login({ ...staff, username: personal.username }, 'test'), undefined);
});

async function setup(t, { enabled = true, oauth = false, dcr = false, redirectUri, bootstrap = staff, google: upstream } = {}) {
  const tmp = await mkdtemp(join(tmpdir(), 'hosted-vault-test-'));
  const root = join(tmp, 'state');
  const notes = join(tmp, 'notes');
  const data = join(tmp, 'data');
  const source = join(tmp, 'source');
  const accounts = await openAccounts(root, bootstrap, false, { adminGoogleEmail: upstream?.email });
  const socket = createServer();
  await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve));
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const origin = 'http://127.0.0.1:' + port;
  const google = upstream && openGoogleSignIn({ origin, accounts, clientId: 'google-test', clientSecret: 'google-secret', ...upstream });
  const oidc = oauth && await openMcpOAuth({ origin, directory: root, accounts, google, dcr,
    clientId: 'vault-test', clientSecret: dcr ? undefined : secret, redirectUri });
  const server = await startServer({
    workspaceRoot: root, relayDirectory: join(root, 'automerge'), port, pollMs: 80,
    hosted: { origin, accounts, mcpEnabled: enabled, oauth: oidc, google, extractor: documentExtractor(), intakeInterval: 60,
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

async function oauthCallback(t) {
  const receiver = createHttpServer((request, response) => {
    if (new URL(request.url, 'http://127.0.0.1').pathname !== '/oauth/callback') {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }).end('Callback');
  });
  await new Promise(resolve => receiver.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => receiver.close(resolve)));
  return `http://127.0.0.1:${receiver.address().port}/oauth/callback`;
}

async function eventually(action) {
  for (let count = 0; count < 160; count++) {
    const result = await action();
    if (result) return result;
    await delay(100);
  }
  assert.fail('Expected state was not reached');
}

test('the default admin must set a new password before using the vault', { timeout: 45_000 }, async t => {
  const server = await setup(t, { bootstrap: { username: 'admin', password: 'admin' } });
  const firstLogin = await server.call('/api/login', { method: 'POST', body: { username: 'admin', password: 'admin' } });
  assert.equal(firstLogin.status, 200);
  assert.equal(firstLogin.body.mustChangePassword, true);
  const setupCookie = firstLogin.headers.get('set-cookie').split(';')[0];
  const restricted = { cookie: setupCookie };
  const blocked = await server.call('/workspace.json', restricted);
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.passwordChangeRequired, true);
  assert.equal((await server.call('/api/records', restricted)).status, 403);
  assert.equal((await server.call('/api/token', { ...restricted, method: 'POST' })).status, 403);
  assert.equal((await server.call('/api/password', { ...restricted, method: 'POST', body: { password: 'admin' } })).status, 400);

  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 740 }, colorScheme: 'light' });
  await page.goto(server.origin);
  await page.getByRole('heading', { name: 'Sign in' }).waitFor();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  await page.getByRole('combobox', { name: 'Theme' }).selectOption('light');
  await page.getByLabel('Username').fill('admin');
  await page.getByLabel('Password', { exact: true }).fill('admin');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('heading', { name: 'Set a new password' }).waitFor();
  await page.reload();
  assert.equal(await page.getByRole('combobox', { name: 'Theme' }).inputValue(), 'light');
  await page.getByLabel('New password', { exact: true }).fill(password);
  await page.getByLabel('Confirm new password', { exact: true }).fill(password + '-typo');
  await page.getByRole('button', { name: 'Save password' }).click();
  await page.getByText('The passwords do not match.').waitFor();
  await page.getByLabel('Confirm new password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Save password' }).click();
  await page.locator('.split-shell').waitFor();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
  assert.equal((await server.call('/api/session', restricted)).status, 401);
  assert.equal((await server.call('/api/login', { method: 'POST', body: { username: 'admin', password: 'admin' } })).status, 401);
  assert.ok(await server.login('admin'));
});

test('library, HTTP and MCP share permission-scoped BM25 results', { timeout: 45_000 }, async t => {
  const server = await setup(t);
  const { call, login } = server;
  const admin = await login('admin');
  await call('/api/users', { method: 'POST', cookie: admin, body: { username: 'reader', password } });
  const reader = await login('reader');
  const token = (await call('/api/token', { method: 'POST', cookie: reader })).body.token;
  const agent = new Client({ name: 'search-test', version: '1' });
  await agent.connect(new StreamableHTTPClientTransport(new URL(server.origin + '/mcp'),
    { requestInit: { headers: { Authorization: 'Bearer ' + token } } }));
  t.after(() => agent.close());
  const create = async (cookie, title, markdown) => {
    const { status, body } = await call('/api/records', { method: 'POST', cookie,
      body: { requestId: randomUUID(), kind: 'knowledge', title, markdown } });
    assert.equal(status, 201);
    return body;
  };
  const best = await create(reader, 'Old name', '---\ntitle: Café budget\ntags: [planning]\n---\nShort note.');
  const other = await create(reader, 'Longer note', 'An annual budget for the cafe. ' + 'Other words. '.repeat(40));
  const args = { query: 'cafe budg' };
  const url = '/api/search?' + new URLSearchParams(args);
  const search = async () => (await call(url, { cookie: reader })).body;
  const original = await search();
  assert.deepEqual(original.results.map(result => result.id), [best.id, other.id]);
  assert.equal(original.results[0].title, 'Café budget');
  assert.equal((await call(url)).status, 401);
  await create(admin, 'Private cafe budget', 'Confidential material.');
  assert.deepEqual(await search(), original);
  assert.deepEqual((await agent.callTool({ name: 'search_notes', arguments: args })).structuredContent, original);
  assert.deepEqual((await call(url, { token })).body, original);
  const pageTwo = (await call(url + '&offset=1&limit=1', { cookie: reader })).body;
  assert.deepEqual(pageTwo, { results: [original.results[1]], total: 2 });

  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(server.origin);
  await page.getByLabel('Username').fill('reader');
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  const received = page.waitForResponse(response => response.url().includes('/api/search?') && response.ok());
  await page.getByRole('searchbox').fill(args.query);
  assert.deepEqual(await (await received).json(), original);
  await page.getByText('2 records', { exact: true }).waitFor();
  assert.deepEqual(await page.locator('.record-row .row-heading strong').allTextContents(), ['Café budget', 'Longer note']);

  const path = '/api/records/' + best.id;
  const read = (await call(path, { cookie: reader })).body;
  assert.equal((await call(path, { method: 'PATCH', cookie: reader,
    body: { revision: read.revision, markdown: 'The revised forecast.' } })).status, 200);
  assert.deepEqual((await search()).results.map(result => result.id), [other.id]);
});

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
  const folderHeading = page.locator('.library-section.folders');
  await folderHeading.getByRole('heading', { name: 'Folders', exact: true }).waitFor();
  assert.equal(await folderHeading.getByRole('button', { name: 'New folder', exact: true }).isVisible(), true);
  assert.equal(await page.getByRole('region', { name: 'Documents' }).getByRole('button', { name: 'New folder', exact: true }).count(), 0);
  await page.getByRole('region', { name: 'Saved views', exact: true }).getByRole('button', { name: 'All notes' }).waitFor();
  await page.locator('.note-filters summary').click();
  await page.getByRole('button', { name: 'Pinned only' }).waitFor();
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
  await page.getByRole('button', { name: 'Details', exact: true }).click();
  await page.getByRole('dialog', { name: 'Record details' }).getByRole('button', { name: 'Share', exact: true }).click();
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
  await page.getByRole('button', { name: '+ New data entry', exact: true }).click();
  await page.getByRole('heading', { name: 'Add data', exact: true }).waitFor();
  assert.deepEqual(errors, []);
});

test('Google sign-in supports discovery, dynamic registration and one OAuth credential for API and MCP', { timeout: 45_000 }, async t => {
  const email = 'owner@gmail.com';
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const keys = createLocalJWKSet({ keys: [await exportJWK(publicKey)] });
  const codes = new Map();
  const fetchToken = async (url, { body }) => {
    assert.equal(url, 'https://oauth2.googleapis.com/token');
    assert.equal(body.get('client_id'), 'google-test');
    const code = body.get('code');
    const values = codes.get(code);
    codes.delete(code);
    assert.ok(values);
    assert.equal(body.get('redirect_uri'), values.callback);
    assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'), values.challenge);
    const token = await new SignJWT({ email: values.email, email_verified: values.verified, nonce: values.nonce })
      .setProtectedHeader({ alg: 'RS256' }).setIssuer('https://accounts.google.com').setAudience('google-test')
      .setSubject(values.sub).setIssuedAt().setExpirationTime('5m').sign(privateKey);
    return Response.json({ id_token: token });
  };
  const identities = new Map();
  const upstream = createHttpServer((request, response) => {
    const params = new URL(request.url, 'http://localhost').searchParams;
    const identity = identities.get(request.headers.cookie?.split('=')[1]);
    if (!identity) { response.writeHead(400).end('Missing fixture identity'); return; }
    const code = randomUUID();
    codes.set(code, { verified: true, ...identity, nonce: params.get('nonce'), challenge: params.get('code_challenge'),
      callback: params.get('redirect_uri') });
    const redirect = new URL(params.get('redirect_uri'));
    redirect.search = new URLSearchParams({ state: params.get('state'), code });
    response.writeHead(302, { Location: redirect.href }).end();
  });
  await new Promise(resolve => upstream.listen(0, '::1', resolve));
  t.after(() => new Promise(resolve => upstream.close(resolve)));
  const upstreamOrigin = 'http://localhost:' + upstream.address().port;
  const callback = await oauthCallback(t);
  const server = await setup(t, { oauth: true, dcr: true, redirectUri: callback,
    google: { email, keys, fetchToken, authorizationEndpoint: upstreamOrigin + '/authorize' },
    bootstrap: { username: 'admin', password: 'admin' } });
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const provider = (page, identity) => {
    const value = randomUUID();
    identities.set(value, identity);
    return page.context().addCookies([{ url: upstreamOrigin, name: 'fixture', value, sameSite: 'Lax' }]);
  };
  const page = await browser.newPage();
  await provider(page, { email, sub: 'owner-identity' });
  await page.goto(server.origin + '/?app=vault');
  const steps = [];
  page.on('response', response => steps.push([new URL(response.url()).pathname, response.status()]));
  await page.getByRole('button', { name: 'Sign in with Google' }).click();
  await page.locator('.split-shell').waitFor({ timeout: 5000 }).catch(async error => {
    throw new Error('Browser sign-in failed: ' + JSON.stringify(steps) + ' ' + (await page.locator('body').innerText()).slice(0, 300),
      { cause: error });
  });
  assert.equal(new URL(page.url()).search, '?app=vault');
  const session = await (await page.request.get(server.origin + '/api/session')).json();
  assert.equal(session.user.username, 'admin');
  assert.equal(session.user.admin, true);
  assert.equal((await server.call('/api/login', { method: 'POST', body: { username: 'admin', password: 'admin' } })).status, 403);
  await page.getByRole('button', { name: 'Account' }).click();
  await page.getByLabel('Username').fill('reader');
  await page.getByLabel('Google email').fill('reader@gmail.com');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByText('Account created.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  for (const rejected of [
    { email: 'stranger@gmail.com', sub: 'unknown' },
    { email, sub: 'different-subject' },
    { email: 'reader@gmail.com', sub: 'unverified', verified: false }
  ]) {
    const fresh = await browser.newPage();
    await provider(fresh, rejected);
    await fresh.goto(server.origin);
    await fresh.getByRole('button', { name: 'Sign in with Google' }).click();
    await fresh.getByText(/Could not sign in/).waitFor();
    assert.equal((await fresh.request.get(server.origin + '/api/session')).status(), 401);
    await fresh.close();
  }

  const agentPage = await browser.newPage();
  agentPage.setDefaultTimeout(7000);
  const agentSteps = [];
  agentPage.on('response', response => agentSteps.push([new URL(response.url()).pathname, response.status()]));
  agentPage.on('console', message => { if (message.type() === 'error') agentSteps.push(message.text().slice(0, 180)); });
  await provider(agentPage, { email: 'reader@gmail.com', sub: 'reader-identity' });
  const verifier = 'a'.repeat(43);
  const resource = server.origin + '/mcp';
  const unauthorized = await fetch(resource, { method: 'POST' });
  assert.equal(unauthorized.status, 401);
  const challenge = unauthorized.headers.get('www-authenticate');
  assert.match(challenge, /scope="vault:use"/);
  const metadata = await (await fetch(challenge.match(/resource_metadata="([^"]+)"/)[1])).json();
  assert.equal(metadata.resource, resource);
  assert.deepEqual(metadata.authorization_servers, [server.origin]);
  const issuer = await (await fetch(server.origin + '/.well-known/oauth-authorization-server')).json();
  assert.equal(issuer.issuer, server.origin);
  assert.equal(issuer.authorization_response_iss_parameter_supported, true);
  assert.deepEqual(issuer.code_challenge_methods_supported, ['S256']);
  assert.ok(issuer.token_endpoint_auth_methods_supported.includes('none'));
  const register = redirect_uri => fetch(issuer.registration_endpoint, { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      redirect_uris: [redirect_uri], grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'], token_endpoint_auth_method: 'none'
    }) });
  const rejected = await register('https://elsewhere.example/callback');
  assert.equal(rejected.status, 400);
  const registered = await register(callback);
  const client = await registered.json();
  assert.equal(registered.status, 201, client.error_description);
  assert.ok(client.client_id);
  assert.equal(client.client_secret, undefined);
  const params = new URLSearchParams({ client_id: client.client_id, response_type: 'code', redirect_uri: callback,
    code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    scope: 'openid vault:use', resource, state: 'test-state' });
  await agentPage.goto(server.origin + '/oauth/authorize?' + params);
  await agentPage.getByRole('button', { name: 'Sign in with Google' }).click();
  await agentPage.getByRole('button', { name: 'Continue with your vault account' }).click().catch(async error => {
    throw new Error('Agent sign-in failed: ' + JSON.stringify(agentSteps) + ' ' +
      (await agentPage.locator('body').innerText()).slice(0, 300), { cause: error });
  });
  await agentPage.getByText(/expires after one year without a refresh/).waitFor();
  await agentPage.getByRole('button', { name: 'Allow', exact: true }).click();
  await agentPage.waitForURL(url => url.origin + url.pathname === callback);
  const code = new URL(agentPage.url()).searchParams.get('code');
  assert.ok(code);
  assert.equal(new URL(agentPage.url()).searchParams.get('iss'), issuer.issuer);
  const exchange = async args => {
    const response = await fetch(server.origin + '/oauth/token', { method: 'POST', body: new URLSearchParams({
      client_id: client.client_id, resource, ...args }) });
    const result = await response.json();
    assert.equal(response.status, 200, result.error_description);
    return result;
  };
  const initial = await exchange({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: callback });
  assert.ok(initial.refresh_token);
  const oauthState = new DatabaseSync(join(server.root, 'oauth-google.sqlite'));
  t.after(() => oauthState.close());
  const soon = Math.floor(Date.now() / 1000) + 86400;
  oauthState.prepare(`UPDATE oauth SET expires = ?, payload = json_set(payload, '$.exp', ?)
    WHERE kind IN ('Grant', 'RefreshToken')`).run(soon * 1000, soon);
  const refreshed = await exchange({ grant_type: 'refresh_token', refresh_token: initial.refresh_token });
  assert.equal(refreshed.expires_in, 3600);
  const grant = oauthState.prepare("SELECT expires, payload FROM oauth WHERE kind = 'Grant'").get();
  const active = oauthState.prepare("SELECT expires, payload FROM oauth WHERE kind = 'RefreshToken' ORDER BY expires DESC").get();
  assert.ok(grant.expires >= (soon + 363 * 86400) * 1000);
  assert.equal(grant.expires, JSON.parse(active.payload).exp * 1000);
  assert.equal(grant.expires, JSON.parse(grant.payload).exp * 1000);
  assert.notEqual(refreshed.access_token, initial.access_token);
  assert.ok(refreshed.refresh_token);
  assert.notEqual(refreshed.refresh_token, initial.refresh_token);
  const apiSession = await server.call('/api/session', { token: refreshed.access_token });
  assert.equal(apiSession.status, 200);
  assert.equal(apiSession.body.user.username, 'reader');
  assert.equal(apiSession.body.user.admin, false);
  const agent = new Client({ name: 'test', version: '1' });
  await agent.connect(new StreamableHTTPClientTransport(new URL(resource),
    { requestInit: { headers: { Authorization: 'Bearer ' + refreshed.access_token } } }));
  t.after(() => agent.close());
  const search = await agent.callTool({ name: 'search_notes', arguments: { query: 'forecast' } });
  assert.deepEqual(search.structuredContent,
    (await server.call('/api/search?query=forecast', { token: refreshed.access_token })).body);
});

test('MCP OAuth authorizes the signed-in account and binds access to MCP', { timeout: 45_000 }, async t => {
  const callback = await oauthCallback(t);
  const server = await setup(t, { oauth: true, redirectUri: callback });
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const redirects = [];
  page.on('response', response => {
    const url = new URL(response.url());
    redirects.push(response.request().method() + ' ' + url.pathname.split('/').slice(0, 3).join('/') + ' ' + response.status());
  });
  page.on('console', message => { if (message.type() === 'error') redirects.push(message.text().slice(0, 180)); });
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
