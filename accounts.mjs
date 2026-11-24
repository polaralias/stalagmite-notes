import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { hash, verify } from '@node-rs/argon2';
import { z } from 'zod';
import { readOptional, saveJson } from './guarded-file.mjs';

const day = 86_400_000;
const cookieName = 'vault_session';
const digest = token => createHash('sha256').update(token).digest('hex');
const tokenValue = () => randomBytes(32).toString('base64url');
const passwordOptions = { memoryCost: 19456, timeCost: 2, parallelism: 1 };
export const credentials = z.object({
  username: z.string().trim().regex(/^[a-zA-Z0-9_.-]{1,64}$/),
  password: z.string().min(12).max(256)
});
export const newAccount = credentials.extend({ admin: z.boolean().default(false) });

const summarize = ({ id, username, admin }) => ({ id, username, admin });

export async function openAccounts(directory, bootstrap, secure) {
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

  function addUser(input, admin) {
    const { username, password } = credentials.parse(input);
    return commit(async next => {
      if (Object.values(next.users).some(user => user.username.toLowerCase() === username.toLowerCase())) {
        throw new Error('That username already exists');
      }
      const id = randomUUID();
      next.users[id] = { id, username, admin, passwordHash: await hash(password, passwordOptions) };
      return summarize(next.users[id]);
    });
  }

  if (!bytes) await addUser(typeof bootstrap === 'function' ? await bootstrap() : bootstrap, true);
  const bootstrapId = Object.values(state.users).find(user => user.admin)?.id;
  if (!bootstrapId) throw new Error('The account store must contain an administrator');

  function sessionValue(request) {
    return request.headers.cookie?.split(';').map(value => value.trim())
      .find(value => value.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
  }

  function resolveToken(value, collection) {
    if (!value || !/^[\w-]{43}$/.test(value)) return undefined;
    const credential = state[collection][digest(value)];
    const user = credential && credential.expires > Date.now() && state.users[credential.userId];
    return user ? summarize(user) : undefined;
  }

  return {
    bootstrapId,
    members: () => Object.values(state.users).map(summarize),
    account: id => Object.hasOwn(state.users, id) ? summarize(state.users[id]) : undefined,
    userExists: id => Object.hasOwn(state.users, id),
    authenticate(request, { bearerOnly = false } = {}) {
      const bearer = request.headers.authorization;
      if (bearer || bearerOnly) return resolveToken(/^Bearer ([\w-]+)$/.exec(bearer ?? '')?.[1], 'tokens');
      return resolveToken(sessionValue(request), 'sessions');
    },
    async login(input, peer) {
      const { username, password } = credentials.parse(input);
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
      await commit(next => { next.sessions[digest(token)] = { userId: user.id, expires: now + 7 * day }; });
      return { token, user: summarize(user) };
    },
    cookie(token = '') {
      return cookieName + '=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' +
        (token ? 7 * day / 1000 : 0) + (secure ? '; Secure' : '');
    },
    logout(request) {
      const token = sessionValue(request);
      return token ? commit(next => { delete next.sessions[digest(token)]; }) : Promise.resolve();
    },
    create(user, input) {
      if (!user.admin) throw new Error('Administrator access required');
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
