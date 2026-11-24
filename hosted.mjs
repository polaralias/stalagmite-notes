import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { openAccounts } from './accounts.mjs';
import { documentExtractor } from './intake.mjs';
import { openMcpOAuth } from './mcp-oauth.mjs';
import { startServer } from './server.mjs';

process.umask(0o077);
function config(name, fallback) { return process.env[name] || fallback; }
const port = Number(config('PORT', '8765'));
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be between 1 and 65535');
const origin = new URL(config('APP_ORIGIN', 'http://127.0.0.1:' + port));
if (origin.href !== origin.origin + '/' || (origin.protocol !== 'https:' &&
    !(origin.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname)))) {
  throw new Error('APP_ORIGIN must use HTTPS outside loopback and contain only an origin');
}

const root = resolve(config('APP_STATE_DIR', './local-vault/state'));
const notes = resolve(config('NOTES_DIR', './local-vault/notes'));
const data = resolve(config('DATA_DIR', './local-vault/data'));
const source = resolve(config('SOURCE_DIR', './local-vault/source'));
const mounts = [root, notes, data, source];
if (new Set(mounts).size !== mounts.length) throw new Error('Use distinct state, Notes, Data, and Source directories');
const bootstrapFile = config('ADMIN_PASSWORD_FILE');
const accounts = await openAccounts(root, async () => ({
  username: config('ADMIN_USERNAME', 'admin'),
  password: bootstrapFile ? (await readFile(bootstrapFile, 'utf8')).replace(/\r?\n$/, '') : undefined
}), origin.protocol === 'https:');
const mcpEnabled = config('MCP_ENABLED') === 'true';
const oauthSecret = config('MCP_OAUTH_CLIENT_SECRET');
const oauth = mcpEnabled && oauthSecret ? await openMcpOAuth({
  accounts, directory: root, origin: origin.origin,
  clientId: config('MCP_OAUTH_CLIENT_ID', 'workspace-mcp'), clientSecret: oauthSecret,
  redirectUri: config('MCP_OAUTH_REDIRECT_URI')
}) : undefined;
const live = await startServer({
  workspaceRoot: root, relayDirectory: join(root, 'automerge'), port, bind: config('BIND', '127.0.0.1'),
  hosted: {
    origin: origin.origin,
    accounts,
    mcpEnabled, oauth,
    paths: { knowledge: notes, input: data, raw: source, recovery: join(notes, '.workspace-recovery'),
      dataRecovery: join(data, '.workspace-recovery') },
    extractor: documentExtractor({ tikaJar: config('TIKA_JAR', undefined), ocrLanguage: config('OCR_LANGUAGE', 'eng') })
  }
});
console.log('Markdown workspace:', live.origin);
const stop = () => void live.close().then(() => oauth?.close()).catch(() => { process.exitCode = 1; });
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
