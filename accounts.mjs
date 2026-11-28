import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { hash, verify } from '@node-rs/argon2';
import { z } from 'zod';
import { readOptional, saveJson } from './guarded-file.mjs';

const day = 86_400_000;
const cookieName = 'vault_session';
const defaultPassword = 'admin';
const digest = token => createHash('sha256').update(token).digest('hex');
const tokenValue = () => randomBytes(32).toString('base64url');
const passwordOptions = { memoryCost: 19456, timeCost: 2, parallelism: 1 };
export const credentials = z.object({
  username: z.string().trim().regex(/^[a-zA-Z0-9_.-]{1,64}$/),
  password: z.string().min(12).max(256)
});
export const newAccount = credentials.extend({ admin: z.boolean().default(false) });
const loginCredentials = credentials.extend({ password: z.string().min(1).max(256) });
const passwordChange = credentials.pick({ password: true });

const summarize = ({ id, username, admin, mustChangePassword }) => ({
  id, username, admin, ...(mustChangePassword && { mustChangePassword: true })
});

export const googleEmail = z.email().trim().toLowerCase().max(254);

export async function openAccounts(directory, bootstrap, secure, { adminGoogleEmail } = {}) {
  const adminEmail = adminGoogleEmail ? googleEmail.parse(adminGoogleEmail.trim()) : undefined;
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, 'accounts.json');
  const bytes = await readOptional(path);
  let state = bytes ? JSON.parse(bytes) : { users: {}, sessions: {}, tokens: {}, views: {} };
  let tail = Promise.resolve();
  const attempts = new Map();
  const fakeHash = await hash(tokenValue(), passwordOptions);

  function commit(action) {
    const result = tail.then(async () => {
      const next = structuredClone(state);
      for (const collection of [next.sessions, next.tokens]) {
        for (const [key, value] of Object.entries(collection)) if (value.expires <= Date.now()) delete collection[key];
      }
      const value = await action(next);
      await saveJson(path, next);
      state = next;
      return value;
    });
    tail = result.catch(() => {});
    return result;
  }

  function addUser(input, admin, bootstrapDefault = false, email) {
    const { username, password } = (bootstrapDefault ? loginCredentials : credentials).parse(input);
    return commit(async next => {
      if (Object.values(next.users).some(user => user.username.toLowerCase() === username.toLowerCase())) {
        throw new Error('That username already exists');
      }
      if (email && (email === adminEmail || Object.values(next.users).some(user => user.googleEmail === email))) {
        throw new Error('That Google email is already assigned');
      }
      const id = randomUUID();
      next.users[id] = { id, username, admin, passwordHash: await hash(password, passwordOptions),
        ...(bootstrapDefault && { mustChangePassword: true }), ...(email && { googleEmail: email }) };
      return summarize(next.users[id]);
    });
  }

  if (!bytes) {
    const initial = typeof bootstrap === 'function' ? await bootstrap() : bootstrap;
    await addUser(initial, true, initial?.password === defaultPassword);
  }
  const bootstrapId = Object.values(state.users).find(user => user.admin)?.id;
  if (!bootstrapId) throw new Error('The account store must contain an administrator');
  if (adminEmail && Object.values(state.users).some(user => user.id !== bootstrapId && user.googleEmail === adminEmail)) {
    throw new Error('ADMIN_GOOGLE_EMAIL is already assigned to another vault account');
  }
  const assignedEmail = user => user.id === bootstrapId ? adminEmail : user.googleEmail;
  const googleUser = user => user?.googleIdentity?.email && user.googleIdentity.email === assignedEmail(user)
    ? summarize({ ...user, mustChangePassword: false }) : undefined;

  function sessionValue(request) {
    return request.headers.cookie?.split(';').map(value => value.trim())
      .find(value => value.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
  }

  function resolveToken(value, collection, googleOnly = false) {
    if (!value || !/^[\w-]{43}$/.test(value)) return undefined;
    const credential = state[collection][digest(value)];
    const user = credential && credential.expires > Date.now() && state.users[credential.userId];
    if (credential?.google) return credential.google === user?.googleIdentity?.sub ? googleUser(user) : undefined;
    return user && !googleOnly ? summarize(user) : undefined;
  }

  return {
    bootstrapId,
    members: () => Object.values(state.users).map(summarize),
    account: id => Object.hasOwn(state.users, id) ? summarize(state.users[id]) : undefined,
    googlePrincipal: id => state.users[id]?.googleIdentity && id + ':' + state.users[id].googleIdentity.sub,
    googleAccount(principal) {
      const [id, sub] = principal.split(':');
      const user = Object.hasOwn(state.users, id) && state.users[id];
      return sub && user?.googleIdentity?.sub === sub ? googleUser(user) : undefined;
    },
    userExists: id => Object.hasOwn(state.users, id),
    authenticate(request, { bearerOnly = false, googleOnly = false } = {}) {
      const bearer = request.headers.authorization;
      if (bearer || bearerOnly) {
        const user = resolveToken(/^Bearer ([\w-]+)$/.exec(bearer ?? '')?.[1], 'tokens');
        return user?.mustChangePassword ? undefined : user;
      }
      return resolveToken(sessionValue(request), 'sessions', googleOnly);
    },
    async loginWithGoogle({ email, sub }) {
      const token = tokenValue();
      return commit(next => {
        const users = Object.values(next.users);
        const user = users.find(candidate => assignedEmail(candidate) === email);
        if (!user || users.some(candidate => candidate.id !== user.id && candidate.googleIdentity?.sub === sub)) return;
        if (user.googleIdentity?.email === email && user.googleIdentity.sub !== sub) return;
        user.googleIdentity = { email, sub };
        next.sessions[digest(token)] = { userId: user.id, expires: Date.now() + 7 * day, google: sub };
        return { token, user: googleUser(user) };
      });
    },
    async login(input, peer) {
      const { username, password } = loginCredentials.parse(input);
      const now = Date.now();
      for (const [key, value] of attempts) if (value.until <= now) attempts.delete(key);
      for (const key of ['ip:' + peer, 'user:' + username.toLowerCase()]) {
        const entry = attempts.get(key) ?? { count: 0, until: now + 60_000 };
        if (entry.count >= (key.startsWith('ip:') ? 40 : 8) || attempts.size >= 2048) return undefined;
        entry.count++;
        attempts.set(key, entry);
      }
      const user = Object.values(state.users).find(candidate => candidate.username.toLowerCase() === username.toLowerCase());
      if (!await verify(user?.passwordHash ?? fakeHash, password) || !user) return undefined;
      attempts.delete('user:' + username.toLowerCase());
      const token = tokenValue();
      return commit(next => {
        const current = next.users[user.id];
        if (current?.passwordHash !== user.passwordHash) return undefined;
        next.sessions[digest(token)] = { userId: user.id, expires: now + 7 * day };
        return { token, user: summarize(current) };
      });
    },
    changeBootstrapPassword(request, input) {
      const { password } = passwordChange.parse(input);
      const previous = sessionValue(request);
      if (!previous) return;
      return commit(async next => {
        const session = next.sessions[digest(previous)];
        const user = session && next.users[session.userId];
        if (!user?.mustChangePassword) return undefined;
        user.passwordHash = await hash(password, passwordOptions);
        delete user.mustChangePassword;
        for (const [key, entry] of Object.entries(next.sessions)) {
          if (entry.userId === user.id) delete next.sessions[key];
        }
        const token = tokenValue();
        next.sessions[digest(token)] = { userId: user.id, expires: Date.now() + 7 * day };
        return { token, user: summarize(user) };
      });
    },
    cookie(token = '', google = false) {
      return cookieName + '=' + token + '; Path=/; HttpOnly; SameSite=' + (google ? 'Lax' : 'Strict') + '; Max-Age=' +
        (token ? 7 * day / 1000 : 0) + (secure ? '; Secure' : '');
    },
    logout(request) {
      const token = sessionValue(request);
      return token ? commit(next => { delete next.sessions[digest(token)]; }) : Promise.resolve();
    },
    create(user, input, useGoogle = false) {
      if (!user.admin) throw new Error('Administrator access required');
      if (useGoogle) {
        const values = newAccount.omit({ password: true }).extend({ googleEmail }).parse(input);
        return addUser({ ...values, password: tokenValue() }, values.admin, false, values.googleEmail);
      }
      const values = newAccount.parse(input);
      return addUser(values, values.admin);
    },
    issueToken(user) {
      const token = tokenValue();
      return commit(next => {
        for (const [key, value] of Object.entries(next.tokens)) if (value.userId === user.id) delete next.tokens[key];
        const expires = Date.now() + 90 * day;
        next.tokens[digest(token)] = { userId: user.id, expires };
        return { token, expires };
      });
    },
    views: user => structuredClone(state.views[user.id] ?? []),
    writeViews(user, views) {
      return commit(next => { next.views[user.id] = views; return views; });
    },
    changeView(user, value, remove) {
      return commit(next => {
        const views = next.views[user.id] ?? [];
        const comparable = (remove ? value : value.name).toLowerCase();
        const exists = views.some(view => view.name.toLowerCase() === comparable);
        if (remove) next.views[user.id] = views.filter(view => view.name.toLowerCase() !== comparable);
        else {
          if (exists || views.length >= 100) throw new Error('Choose a new view name within the 100-view limit');
          next.views[user.id] = [...views, value];
        }
        return next.views[user.id];
      });
    }
  };
}
