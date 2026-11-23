import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { mergeMarkdownEdit } from './src/markdown-edit.js';
import {
  createFile, listRecoveries, publishFile, readOptional, recoverPublications, saveJson
} from './guarded-file.mjs';

export const digest = value => createHash('sha256').update(value).digest('hex');
export const MAX_RAW_BYTES = 4 * 1024 * 1024;
export const MAX_NOTE_BYTES = 64 * 1024;
const marker = /\n<!-- workspace-id: ([a-f0-9-]{36}) -->\n?$/;
const encoded = (markdown, id) => Buffer.from(markdown + '\n<!-- workspace-id: ' + id + ' -->\n');
const bodyOf = text => text.replace(marker, '');

function checkedPath(directory, name) {
  if (!name || basename(name) !== name || /[/:\\]/.test(name) || name === '.' || name === '..') {
    throw new Error('Invalid file name');
  }
  return join(directory, name);
}

function knowledgePath(directory, relativePath) {
  return relativePath.split('/').reduce(checkedPath, directory);
}

async function ensureFolder(root, folder) {
  let path = root;
  for (const part of folder ? folder.split('/') : []) {
    if (!/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,79}$/u.test(part) || /[ .]$/.test(part) ||
        /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)) throw new Error('Invalid folder name');
    path = checkedPath(path, part);
    await mkdir(path).catch(error => {
      if (error.code !== 'EEXIST') throw error;
    });
    if (!(await lstat(path)).isDirectory()) throw new Error('Folder must be a local directory');
  }
}

function markdownSize(markdown) {
  if (!markdown.trim() || Buffer.byteLength(markdown) > MAX_NOTE_BYTES || marker.test(markdown)) {
    throw new Error('Save nonempty Markdown of at most 64 KiB without a workspace marker');
  }
}

function depositId(requestId) {
  const hex = digest('deposit:' + requestId);
  return [hex.slice(0, 8), hex.slice(8, 12), '4' + hex.slice(13, 16),
    ((Number.parseInt(hex[16], 16) & 3) | 8).toString(16) + hex.slice(17, 20), hex.slice(20, 32)].join('-');
}

export async function openVault({ root, repo, beforeDetach, afterDetach }) {
  const directories = Object.fromEntries(['raw', 'input', 'knowledge', 'recovery'].map(name => [name, resolve(root, name)]));
  await Promise.all(Object.values(directories).map(path => mkdir(path, { recursive: true })));
  const statePath = join(root, 'catalog.json');
  const previousState = await readOptional(statePath);
  let state = previousState
    ? JSON.parse(previousState)
    : { records: {}, requests: {}, projections: {} };
  const persist = async next => {
    await saveJson(statePath, next);
    state = next;
  };
  let tail = Promise.resolve();
  function serial(action) {
    const result = tail.then(action);
    tail = result.catch(() => {});
    return result;
  }

  function publicRecord(record) {
    const href = record.kind === 'knowledge' ? '/?app=vault&id=' + record.id : '/records/' + record.id;
    const { id, kind, title, links = [], url, mime, digest, createdAt } = record;
    const folder = kind === 'knowledge' ? record.file.split('/').slice(0, -1).join('/') : '';
    return { id, kind, title, links, href, folder, createdAt, ...(url && { url }), ...(digest && { digest, mime }) };
  }

  function existing(id, kind) {
    const record = Object.hasOwn(state.records, id) && state.records[id];
    if (!record || (kind && record.kind !== kind)) throw new Error('Record not found');
    return record;
  }

  function replay(requestId, fingerprint) {
    const prior = Object.hasOwn(state.requests, requestId) && state.requests[requestId];
    if (!prior) return undefined;
    if (prior.fingerprint !== fingerprint) throw new Error('Request ID was already used with different input');
    return publicRecord(existing(prior.recordId));
  }

  async function createKnowledge({ id, title, markdown, links }) {
    const handle = repo.create({ content: markdown, imports: {} });
    await repo.flush();
    return { id, title, kind: 'knowledge', file: id + '.md', url: handle.url, links, heads: handle.heads(), createdAt: new Date().toISOString() };
  }

  function deposit(kind, { requestId, title, name, bytes, markdown, sourceIds = [], folder = '' }) {
    return serial(async () => {
      if (kind === 'raw') {
        if (!bytes?.length || bytes.length > MAX_RAW_BYTES) throw new Error('Raw files must be 1 byte to 4 MiB');
      } else {
        markdownSize(markdown);
      }
      const links = [...new Set(sourceIds)];
      for (const id of links) existing(id);
      const fingerprint = digest(JSON.stringify([kind, title, name, bytes && digest(bytes), markdown, links, ...(folder ? [folder] : [])]));
      const duplicate = replay(requestId, fingerprint);
      if (duplicate) return duplicate;
      // A retry can reuse the same durable file if the service stopped
      // between publishing the bytes and saving the request receipt.
      const id = depositId(requestId);
      let record = { id, kind, title: title || name, links, createdAt: new Date().toISOString() };
      const next = structuredClone(state);
      if (kind === 'knowledge') {
        if (folder.length > 240 || folder.split('/').length > 8) throw new Error('Folder path is too long');
        await ensureFolder(directories.knowledge, folder);
        record = await createKnowledge({ id, title, markdown, links });
        if (folder) record.file = folder + '/' + record.file;
        await createFile(knowledgePath(directories.knowledge, record.file), encoded(markdown, id));
        next.projections[id] = { heads: record.heads };
      } else {
        record.file = kind === 'raw' ? id + '.bin' : id + '.md';
        if (kind === 'raw') {
          record.digest = digest(bytes);
          record.mime = detectMime(bytes);
        }
        await createFile(checkedPath(directories[kind], record.file), bytes ?? markdown);
      }
      next.records[id] = record;
      next.requests[requestId] = { recordId: id, fingerprint };
      await persist(next);
      return publicRecord(record);
    });
  }

  function addLink(from, to) {
    return serial(async () => {
      const item = existing(from);
      existing(to);
      if (item.kind === 'raw') throw new Error('Link from a Markdown record');
      if (!item.links.includes(to)) {
        const next = structuredClone(state);
        next.records[from].links.push(to);
        await persist(next);
      }
      return publicRecord(state.records[from]);
    });
  }

  async function loadRecords() {
    const candidates = new Map();
    const unclaimed = [];
    for await (const name of markdownFiles(directories.knowledge)) {
      const path = knowledgePath(directories.knowledge, name);
      const bytes = await readOptional(path);
      if (!bytes) continue;
      const text = bytes.toString('utf8');
      if (!Buffer.from(text).equals(bytes) || bytes.length > MAX_NOTE_BYTES + 100) continue;
      const id = marker.exec(text)?.[1] ??
        Object.values(state.records).find(record => record.kind === 'knowledge' && record.file === name)?.id;
      const observed = { path, name, bytes, markdown: bodyOf(text) };
      if (!id || !Object.hasOwn(state.records, id)) {
        if (!marker.test(text) && text.trim()) unclaimed.push(observed);
        continue;
      }
      if (!candidates.has(id)) candidates.set(id, []);
      candidates.get(id).push(observed);
    }
    return { candidates, unclaimed };
  }

  async function project(record, observed) {
    const handle = await repo.find(record.url);
    const baseline = state.projections[record.id].heads;
    const old = handle.view(baseline).doc().content;
    const current = handle.doc();
    if (old !== observed.markdown && current.content !== observed.markdown) {
      const importId = digest(JSON.stringify([baseline, observed.markdown]));
      if (!current.imports[importId]) {
        mergeMarkdownEdit(handle, baseline, old, observed.markdown, document => {
          document.imports[importId] = true;
        });
        await repo.flush();
      }
    }
    const heads = handle.heads();
    const desired = encoded(handle.doc().content, record.id);

    async function commit() {
      const next = structuredClone(state);
      next.projections[record.id] = { heads };
      if (observed.name !== record.file) next.records[record.id].file = observed.name;
      await persist(next);
    }

    if (observed.bytes.equals(desired)) {
      if (observed.name !== record.file || JSON.stringify(heads) !== JSON.stringify(baseline)) await commit();
      return;
    }
    // Persist a detected rename before starting its journal so recovery can
    // validate the exact allowed destination after a restart.
    if (observed.name !== record.file) {
      const next = structuredClone(state);
      next.records[record.id].file = observed.name;
      await persist(next);
    }
    await repo.flush();
    await publishFile({
      path: observed.path, recordId: record.id, journal: directories.recovery,
      expected: observed.bytes, desired, beforeDetach, afterDetach, commit
    });
  }

  function scan() {
    return serial(async () => {
      const paths = new Map(Object.values(state.records).filter(record => record.kind === 'knowledge')
        .map(record => [record.id, knowledgePath(directories.knowledge, record.file)]));
      await recoverPublications(directories.recovery, paths);
      const { candidates, unclaimed } = await loadRecords();
      for (const entry of unclaimed) {
        const id = randomUUID();
        const record = await createKnowledge({ id, title: entry.name.split('/').at(-1).slice(0, -3), markdown: entry.markdown, links: [] });
        record.file = entry.name;
        const next = structuredClone(state);
        next.records[id] = record;
        next.projections[id] = { heads: record.heads };
        await persist(next);
        await project(record, entry);
      }
      for (const [id, entries] of candidates) {
        if (entries.length !== 1) continue;
        const record = state.records[id];
        if (record.kind === 'knowledge') await project(record, entries[0]);
      }
    });
  }

  return {
    directories, deposit, addLink, scan,
    list(kind) {
      return Object.values(state.records).filter(record => !kind || record.kind === kind).map(publicRecord);
    },
    get(id) { return publicRecord(existing(id)); },
    async bytes(id) {
      const record = existing(id);
      const bytes = await readFile(knowledgePath(directories[record.kind], record.file));
      if (record.kind === 'raw' && digest(bytes) !== record.digest) throw new Error('Raw bytes no longer match the original');
      return { bytes, mime: record.mime, digest: record.digest, name: record.title };
    },
    async recoveries() { return listRecoveries(directories.recovery); },
    async handle(id) { return repo.find(existing(id, 'knowledge').url); }
  };
}

async function* markdownFiles(root, prefix = '') {
  let entries;
  try {
    entries = await readdir(prefix ? knowledgePath(root, prefix) : root, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  for (const entry of entries) {
    const name = prefix ? prefix + '/' + entry.name : entry.name;
    if (entry.isDirectory()) yield* markdownFiles(root, name);
    else if (entry.isFile() && entry.name.endsWith('.md')) yield name;
  }
}

function detectMime(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return 'image/jpeg';
  return 'application/octet-stream';
}
