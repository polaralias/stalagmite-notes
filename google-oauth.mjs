import { createHash, randomBytes } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';

const authorizeUrl = 'https://accounts.google.com/o/oauth2/v2/auth';
const tokenUrl = 'https://oauth2.googleapis.com/token';
const callbackPath = '/auth/google/callback';
const flowMillis = 5 * 60_000;
const secret = () => randomBytes(32).toString('base64url');
const randomValue = /^[\w-]{43}$/;
const interactionPath = /^\/oauth\/interaction\/[\w-]{1,100}$/;

export function openGoogleSignIn({ origin, accounts, clientId, clientSecret,
  authorizationEndpoint = authorizeUrl, fetchToken = fetch,
  keys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs')) }) {
  const redirectUri = origin + callbackPath;
  const secure = origin.startsWith('https:') ? '; Secure' : '';
  const attempts = new Map();
  const stateCookie = (state, age) => 'vault_google_state=' + state + '; Max-Age=' + age +
    '; Path=' + callbackPath + '; HttpOnly; SameSite=Lax' + secure;
  const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };
  const redirect = (response, location, cookies) => {
    response.writeHead(303, { ...headers, Location: location, 'Set-Cookie': cookies });
    response.end();
  };

  function start(response, target) {
    const now = Date.now();
    for (const [state, attempt] of attempts) if (attempt.expires <= now) attempts.delete(state);
    if (attempts.size >= 512) throw new Error('Too many sign-in attempts');
    const state = secret();
    const nonce = secret();
    const verifier = secret();
    attempts.set(state, { nonce, verifier, target, expires: now + flowMillis });
    const params = new URLSearchParams({ client_id: clientId, response_type: 'code', scope: 'openid email',
      redirect_uri: redirectUri, state, nonce, code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url') });
    redirect(response, authorizationEndpoint + '?' + params, stateCookie(state, flowMillis / 1000));
  }

  async function callback(request, response, url) {
    const state = url.searchParams.get('state');
    const code = url.searchParams.get('code');
    const cookie = request.headers.cookie?.split(';').map(value => value.trim())
      .find(value => value.startsWith('vault_google_state='))?.slice('vault_google_state='.length);
    if (!randomValue.test(state ?? '') || cookie !== state) throw new Error('Unknown sign-in attempt');
    const attempt = attempts.get(state);
    attempts.delete(state);
    if (!attempt || attempt.expires <= Date.now() || !code || code.length > 4096) throw new Error('Sign-in expired');
    const upstream = await fetchToken(tokenUrl, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri,
        grant_type: 'authorization_code', code, code_verifier: attempt.verifier }) });
    if (!upstream.ok) throw new Error('Google exchange failed');
    const { id_token: token } = await upstream.json();
    const { payload } = await jwtVerify(token, keys, { issuer: ['https://accounts.google.com', 'accounts.google.com'],
      audience: clientId, algorithms: ['RS256'], requiredClaims: ['sub', 'exp', 'iat', 'nonce'], maxTokenAge: '10 minutes' });
    const email = typeof payload.email === 'string' ? payload.email.toLowerCase() : '';
    const authoritative = email.endsWith('@gmail.com') || (typeof payload.hd === 'string' && Boolean(payload.hd));
    if (payload.nonce !== attempt.nonce || payload.email_verified !== true || !authoritative ||
        !/^[\w-]{1,255}$/.test(payload.sub) || (payload.azp !== undefined && payload.azp !== clientId)) {
      throw new Error('Unverified Google identity');
    }
    const login = await accounts.loginWithGoogle({ email, sub: payload.sub });
    if (!login) throw new Error('Google account is not authorized');
    redirect(response, attempt.target, [stateCookie('', 0), accounts.cookie(login.token, true)]);
  }

  return {
    authorizationOrigin: new URL(authorizationEndpoint).origin,
    startInteraction(response, path) {
      if (!interactionPath.test(path)) throw new Error('Invalid interaction');
      start(response, path);
    },
    async handle(request, response, url) {
      if (!['/auth/google/start', callbackPath].includes(url.pathname)) return false;
      try {
        if (url.pathname === callbackPath && request.method === 'GET') await callback(request, response, url);
        else if (url.pathname === '/auth/google/start' && request.method === 'POST' && request.headers.origin === origin) {
          const value = url.searchParams.get('return');
          const target = value && value.startsWith('/') && value.length < 2048 ? new URL(value, origin) : new URL(origin);
          start(response, target.origin === origin && target.pathname === '/' ? '/' + target.search : '/');
        } else throw new Error('Invalid sign-in request');
      } catch {
        response.writeHead(400, { ...headers, 'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'" });
        response.end('<!doctype html><title>Google sign-in failed</title><p>Could not sign in. Try again with a Google account invited to this vault.</p><a href="/">Back to Notes</a>');
      }
      return true;
    }
  };
}
