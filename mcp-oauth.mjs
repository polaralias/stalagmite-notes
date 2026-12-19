import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { Provider, errors, interactionPolicy } from 'oidc-provider';
import { createFile, readOptional } from './guarded-file.mjs';

const scope = 'vault:use';
const offlineLifetime = 365 * 86400;
const keysDigest = value => createHash('sha256').update(value).digest('hex');
const callback = 'https://chatgpt.com/connector_platform_oauth_redirect';

function adapterFor(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS oauth (kind TEXT, id TEXT, payload TEXT, expires INTEGER,
    grantId TEXT, userCode TEXT, uid TEXT, PRIMARY KEY(kind,id)) STRICT`);
  function active(row) { return row && (!row.expires || row.expires > Date.now()) ? JSON.parse(row.payload) : undefined; }
  return class Adapter {
    constructor(kind) { this.kind = kind; }
    upsert(id, payload, expiresIn) {
      db.prepare('DELETE FROM oauth WHERE expires > 0 AND expires <= ?').run(Date.now());
      db.prepare('INSERT OR REPLACE INTO oauth VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(this.kind, keysDigest(id), JSON.stringify(payload), expiresIn ? Date.now() + expiresIn * 1000 : 0,
          payload.grantId ?? null, payload.userCode ?? null, payload.uid ?? null);
    }
    find(id) { return active(db.prepare('SELECT * FROM oauth WHERE kind=? AND id=?').get(this.kind, keysDigest(id))); }
    findByUserCode(code) { return active(db.prepare('SELECT * FROM oauth WHERE kind=? AND userCode=?').get(this.kind, code)); }
    findByUid(uid) { return active(db.prepare('SELECT * FROM oauth WHERE kind=? AND uid=?').get(this.kind, uid)); }
    consume(id) {
      const key = keysDigest(id);
      const row = db.prepare('SELECT * FROM oauth WHERE kind=? AND id=?').get(this.kind, key);
      const payload = active(row);
      if (payload) db.prepare('UPDATE oauth SET payload=? WHERE kind=? AND id=?')
        .run(JSON.stringify({ ...payload, consumed: Math.floor(Date.now() / 1000) }), this.kind, key);
    }
    destroy(id) { db.prepare('DELETE FROM oauth WHERE kind=? AND id=?').run(this.kind, keysDigest(id)); }
    revokeByGrantId(grantId) { db.prepare('DELETE FROM oauth WHERE kind=? AND grantId=?').run(this.kind, grantId); }
  };
}

export async function openMcpOAuth({ origin, directory, accounts, clientId, clientSecret, redirectUri = callback, google, dcr = false }) {
  if ((!dcr || clientSecret) && (!clientId || !clientSecret || clientSecret.length < 32)) {
    throw new Error('A predefined OAuth client requires a client ID and a secret of at least 32 characters');
  }
  const path = join(directory, 'oauth-keys.json');
  const existing = await readOptional(path);
  const keys = existing ? JSON.parse(existing) : {
    cookies: [randomBytes(32).toString('hex')],
    jwks: { keys: [{ ...generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'jwk' }),
      alg: 'RS256', kid: randomBytes(12).toString('hex'), use: 'sig' }] }
  };
  if (!existing) await createFile(path, JSON.stringify(keys));
  const db = new DatabaseSync(join(directory, google ? 'oauth-google.sqlite' : 'oauth.sqlite'));
  const resource = origin + '/mcp';
  const secure = origin.startsWith('https:');
  const allowedRedirects = new Set([callback, redirectUri]);
  const redirectOrigins = [...new Set([...allowedRedirects].map(url => new URL(url).origin))].join(' ');
  const authMethods = dcr ? ['none', 'client_secret_basic', 'client_secret_post'] : ['client_secret_post'];
  const htmlHeaders = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'none'; form-action 'self' " + redirectOrigins + (google ? ' ' + google.authorizationOrigin : '') +
      "; frame-ancestors 'none'; base-uri 'none'" };
  const policy = interactionPolicy.base();
  if (google) {
    policy.get('login').checks.add(new interactionPolicy.Check('vault_sign_in', 'Sign in to the vault', ctx => {
      const user = accounts.authenticate(ctx.req, { googleOnly: true });
      return !user || accounts.googlePrincipal(user.id) !== ctx.oidc.session.accountId;
    }));
  }
  const accountFor = id => google ? accounts.googleAccount(id) : accounts.account(id);
  const provider = new Provider(origin, {
    adapter: adapterFor(db), jwks: keys.jwks, cookies: { keys: keys.cookies },
    ttl: {
      Interaction: 600,
      Session: 7 * 86400,
      Grant: offlineLifetime,
      RefreshToken: offlineLifetime
    },
    rotateRefreshToken: true,
    clients: clientSecret ? [{
      client_id: clientId, client_secret: clientSecret, redirect_uris: [redirectUri],
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
      token_endpoint_auth_method: 'client_secret_post', client_name: 'Stalagmite MCP'
    }] : [],
    clientAuthMethods: authMethods,
    responseTypes: ['code'],
    extraClientMetadata: dcr ? {
      properties: ['redirect_uris'],
      validator(_ctx, _property, uris) {
        if (!uris?.length || uris.some(uri => !allowedRedirects.has(uri))) {
          throw new errors.InvalidClientMetadata('The redirect URI is not allowed');
        }
      }
    } : undefined,
    routes: { authorization: '/oauth/authorize', token: '/oauth/token', jwks: '/oauth/jwks', registration: '/oauth/register' },
    pkce: { required: () => true },
    features: {
      devInteractions: { enabled: false },
      registration: { enabled: dcr, issueRegistrationAccessToken: false },
      resourceIndicators: {
        enabled: true, defaultResource: () => resource, useGrantedResource: () => true,
        getResourceServerInfo: (_ctx, indicated) => {
          if (indicated !== resource) throw new errors.InvalidTarget('Unknown MCP resource');
          return { scope, audience: resource, accessTokenFormat: 'opaque', accessTokenTTL: 3600 };
        }
      }
    },
    interactions: { policy, url: (_ctx, interaction) => '/oauth/interaction/' + interaction.uid },
    findAccount: (_ctx, id) => {
      const user = accountFor(id);
      return user && !user.mustChangePassword ? { accountId: id, claims: () => ({ sub: id }) } : undefined;
    }
  });
  const extendGrant = db.prepare(`UPDATE oauth SET expires = ?, payload = json_set(payload, '$.exp', ?)
    WHERE kind = 'Grant' AND id = ? AND expires > ? AND expires < ?`);
  provider.on('grant.success', ctx => {
    if (ctx.oidc.params.grant_type !== 'refresh_token') return;
    const { Grant, RefreshToken } = ctx.oidc.entities;
    const expires = RefreshToken.exp * 1000;
    // A successful rotation renews the live grant without recreating a revoked grant.
    extendGrant.run(expires, RefreshToken.exp, keysDigest(Grant.jti), Date.now(), expires);
  });
  provider.proxy = secure;
  const handleProvider = provider.callback();
  const metadata = origin + '/.well-known/oauth-protected-resource/mcp';

  async function interaction(request, response, pathname) {
    try {
      const details = await provider.interactionDetails(request, response);
      if (pathname !== '/oauth/interaction/' + details.uid) throw new Error('Unknown interaction');
      const googleUser = google && accounts.authenticate(request, { googleOnly: true });
      if (request.method === 'GET') {
        const fields = details.prompt.name === 'login' ? google
          ? '<button>' + (googleUser ? 'Continue with your vault account' : 'Sign in with Google') + '</button>'
          : '<label>Username <input name="username" autocomplete="username" required></label>' +
          '<label>Password <input name="password" type="password" autocomplete="current-password" required></label><button>Sign in</button>' :
          '<p>Allow this MCP client to read and change records your account can access?</p>' +
          (details.params.scope?.split(' ').includes('offline_access')
            ? '<p>This connection can renew access while you are signed out. It expires after one year without a refresh.</p>' : '') +
          '<button>Allow</button> ' +
          '<button name="deny" value="1">Deny</button>';
        response.writeHead(200, htmlHeaders);
        response.end('<!doctype html><html lang="en"><title>Connect Stalagmite</title><h1>Connect Stalagmite</h1>' +
          '<form method="post">' + fields + '</form>');
        return;
      }
      if (request.method !== 'POST' || request.headers.origin !== origin ||
          request.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') throw new Error('Invalid submission');
      const chunks = [];
      let length = 0;
      for await (const chunk of request.iterator({ destroyOnReturn: false })) {
        length += chunk.length;
        if (length > 8192) throw new Error('Submission is too large');
        chunks.push(chunk);
      }
      const input = new URLSearchParams(Buffer.concat(chunks).toString());
      if (details.prompt.name === 'login') {
        if (google) {
          if (!googleUser) return google.startInteraction(response, pathname);
          await provider.interactionFinished(request, response, {
            login: { accountId: accounts.googlePrincipal(googleUser.id) }
          }, { mergeWithLastSubmission: false });
          return;
        }
        const login = await accounts.login({
          username: input.get('username'), password: input.get('password')
        }, request.socket.remoteAddress);
        if (!login || login.user.mustChangePassword) throw new Error('Sign-in failed');
        await provider.interactionFinished(request, response, { login: { accountId: login.user.id } },
          { mergeWithLastSubmission: false });
      } else if (details.prompt.name === 'consent') {
        if (google && (!googleUser || accounts.googlePrincipal(googleUser.id) !== details.session.accountId)) {
          throw new Error('The vault account changed');
        }
        if (input.has('deny')) {
          await provider.interactionFinished(request, response, { error: 'access_denied' });
          return;
        }
        let grant = details.grantId && await provider.Grant.find(details.grantId);
        grant ||= new provider.Grant({ accountId: details.session.accountId, clientId: details.params.client_id });
        const missing = details.prompt.details;
        if (missing.missingOIDCScope) grant.addOIDCScope(missing.missingOIDCScope.join(' '));
        if (missing.missingResourceScopes?.[resource]) grant.addResourceScope(resource, missing.missingResourceScopes[resource].join(' '));
        await provider.interactionFinished(request, response, { consent: { grantId: await grant.save() } });
      } else throw new Error('Unknown interaction');
    } catch {
      if (!response.headersSent) response.writeHead(400, htmlHeaders);
      response.end('<!doctype html><p>Could not complete the connection. Return to the MCP client and try again.</p>');
    }
  }

  function sendMetadata(response, data) {
    response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify(data));
  }
  return {
    challenge: 'Bearer resource_metadata="' + metadata + '", scope="' + scope + '"',
    async handle(request, response, url) {
      if (secure) {
        request.headers['x-forwarded-host'] = new URL(origin).host;
        request.headers['x-forwarded-proto'] = 'https';
      }
      if (url.pathname.startsWith('/oauth/interaction/')) await interaction(request, response, url.pathname);
      else if (request.method === 'GET' && ['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-protected-resource'].includes(url.pathname)) {
        sendMetadata(response, { resource, authorization_servers: [origin], bearer_methods_supported: ['header'], scopes_supported: [scope] });
      } else if (request.method === 'GET' && url.pathname === '/.well-known/oauth-authorization-server') {
        sendMetadata(response, {
          issuer: origin, authorization_endpoint: origin + '/oauth/authorize', token_endpoint: origin + '/oauth/token',
          authorization_response_iss_parameter_supported: true,
          ...(dcr && { registration_endpoint: origin + '/oauth/register' }),
          response_types_supported: ['code'], code_challenge_methods_supported: ['S256'],
          grant_types_supported: ['authorization_code', 'refresh_token'],
          token_endpoint_auth_methods_supported: authMethods, scopes_supported: [scope, 'offline_access']
        });
      } else if (/^\/oauth\/(authorize(?:\/[\w-]+)?|token|jwks)$/.test(url.pathname) ||
          dcr && url.pathname === '/oauth/register' ||
          url.pathname === '/.well-known/openid-configuration') {
        if (request.method === 'GET' && url.pathname === '/oauth/authorize') {
          const params = url.searchParams;
          const scopes = params.get('scope')?.split(/\s+/).filter(Boolean) ?? [];
          const prompts = params.get('prompt')?.split(/\s+/).filter(Boolean) ?? [];
          // The MCP consent screen explicitly grants offline access. Some clients
          // request only the resource scope, so make this consent part of linking.
          if (params.get('response_type') === 'code' && scopes.includes(scope) &&
              allowedRedirects.has(params.get('redirect_uri')) && !prompts.includes('none') &&
              params.getAll('scope').length === 1 && params.getAll('prompt').length <= 1) {
            params.set('scope', [...new Set([...scopes, 'offline_access'])].join(' '));
            params.set('prompt', [...new Set([...prompts, 'consent'])].join(' '));
            request.url = url.pathname + url.search;
          }
        }
        await handleProvider(request, response);
      } else return false;
      return true;
    },
    async authenticate(header) {
      const value = /^Bearer ([\w.-]{20,256})$/.exec(header ?? '')?.[1];
      if (!value) return undefined;
      const token = await provider.AccessToken.find(value);
      if (!token || token.aud !== resource || !token.scope?.split(' ').includes(scope)) return undefined;
      const user = accountFor(token.accountId);
      return user?.mustChangePassword ? undefined : user;
    },
    close() { db.close(); }
  };
}
