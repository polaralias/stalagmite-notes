import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openAccounts } from './accounts.mjs';
import { documentExtractor } from './intake.mjs';
import { openMcpOAuth } from './mcp-oauth.mjs';
import { openGoogleSignIn } from './google-oauth.mjs';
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
const adminGoogleEmail = config('ADMIN_GOOGLE_EMAIL');
const adminGoogleEmails = config('ADMIN_GOOGLE_EMAILS', undefined);
const googleClientId = config('MCP_OAUTH_GOOGLE_CLIENT_ID');
const googleClientSecret = config('MCP_OAUTH_GOOGLE_CLIENT_SECRET');
const googleAdminConfigured = adminGoogleEmail || adminGoogleEmails;
if ([googleAdminConfigured, googleClientId, googleClientSecret].some(Boolean) &&
    ![googleAdminConfigured, googleClientId, googleClientSecret].every(Boolean)) {
  throw new Error('Google sign-in requires ADMIN_GOOGLE_EMAIL or ADMIN_GOOGLE_EMAILS plus both Google OAuth client settings');
}
const accounts = await openAccounts(root, () => {
  const configuredPassword = config('ADMIN_PASSWORD', 'admin');
  const password = googleAdminConfigured && configuredPassword === 'admin' ? randomUUID() : configuredPassword;
  if (password === 'admin' && !['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname)) {
    throw new Error('Set a strong ADMIN_PASSWORD before bootstrapping a publicly addressed vault');
  }
  return { username: config('ADMIN_USERNAME', 'admin'), password };
}, origin.protocol === 'https:', { adminGoogleEmail, adminGoogleEmails });
const google = googleAdminConfigured && openGoogleSignIn({ accounts, origin: origin.origin, clientId: googleClientId, clientSecret: googleClientSecret });
const mcpEnabled = config('MCP_ENABLED') === 'true';
const oauthSecret = config('MCP_OAUTH_CLIENT_SECRET');
const oauth = (mcpEnabled || google) && oauthSecret ? await openMcpOAuth({
  accounts, google, directory: root, origin: origin.origin,
  clientId: config('MCP_OAUTH_CLIENT_ID', 'workspace-mcp'), clientSecret: oauthSecret,
  redirectUri: config('MCP_OAUTH_REDIRECT_URI')
}) : undefined;
const live = await startServer({
  workspaceRoot: root, relayDirectory: join(root, 'automerge'), port, bind: config('BIND', '127.0.0.1'),
  hosted: {
    origin: origin.origin,
    accounts,
    mcpEnabled, oauth, google,
    paths: { knowledge: notes, input: data, raw: source, recovery: join(notes, '.workspace-recovery'),
      dataRecovery: join(data, '.workspace-recovery') },
    extractor: documentExtractor({ tikaJar: config('TIKA_JAR', undefined), ocrLanguage: config('OCR_LANGUAGE', 'eng') })
  }
});
console.log('Stalagmite:', live.origin);
const stop = () => void live.close().then(() => oauth?.close()).catch(() => { process.exitCode = 1; });
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
