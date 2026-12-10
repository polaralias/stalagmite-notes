import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, rmdir } from 'node:fs/promises';
import { basename, extname, join, resolve, sep } from 'node:path';
import { change, decodeChange, getAllChanges, getHeads, hasHeads, load, merge, save } from '@automerge/automerge';
import { decodeHeads, encodeHeads } from '@automerge/automerge-repo';
import { mergeMarkdownEdit } from './src/markdown-edit.js';
import { imageType } from './docx-package.mjs';
import { imagePath, noteImagePaths } from './src/render-note.js';
import { readNoteIdentity } from './src/split-note-frontmatter.js';
import {
  createFile, listRecoveries, moveFile, publishFile, readOptional, recoverMoves, recoverPublications, saveJson
} from './guarded-file.mjs';

export const digest = value => createHash('sha256').update(value).digest('hex');
export const MAX_RAW_BYTES = 32 * 1024 * 1024;
export const MAX_NOTE_BYTES = 64 * 1024;
export const MAX_DATA_BYTES = 2 * 1024 * 1024;
export const DELETED_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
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

function validFolderPart(part) {
  return /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,79}$/u.test(part) && !/[ .]$/.test(part) &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part);
}

async function ensureFolder(root, folder, existingOnly = false) {
  if (folder.length > 240 || folder.split('/').length > 8) throw new Error('Folder path is too long');
  let path = root;
  for (const part of folder ? folder.split('/') : []) {
    if (!validFolderPart(part)) throw new Error('Invalid folder name');
    path = checkedPath(path, part);
    if (!existingOnly) await mkdir(path).catch(error => {
      if (error.code !== 'EEXIST') throw error;
    });
    if (!(await lstat(path).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    }))?.isDirectory()) throw new Error('Choose an existing local folder');
  }
}

function markdownSize(markdown, limit) {
  if (!markdown.trim() || Buffer.byteLength(markdown) > limit || marker.test(markdown)) {
    throw new Error('Save nonempty Markdown within the size limit and without a workspace marker');
  }
}

function depositId(requestId) {
  const hex = digest('deposit:' + requestId);
  return [hex.slice(0, 8), hex.slice(8, 12), '4' + hex.slice(13, 16),
    ((Number.parseInt(hex[16], 16) & 3) | 8).toString(16) + hex.slice(17, 20), hex.slice(20, 32)].join('-');
}

export async function openVault({ root, repo, beforeDetach, afterDetach, hostPaths = {}, defaultOwner, now = Date.now }) {
  const directories = Object.fromEntries(['raw', 'input', 'knowledge', 'recovery', ...(defaultOwner ? ['dataRecovery'] : [])]
    .map(name => [name, resolve(hostPaths[name] ?? join(root, name))]));
  await Promise.all(Object.values(directories).map(path => mkdir(path, { recursive: true })));
  const deletedRoot = resolve(hostPaths.deleted ?? join(root, 'deleted'));
  const deletedRecent = join(deletedRoot, 'recent');
  const deletedArchive = join(deletedRoot, 'archive');
  const deletedJournal = join(deletedRoot, '.recent-recovery');
  await Promise.all([deletedRecent, deletedArchive, deletedJournal].map(path => mkdir(path, { recursive: true })));
  const statePath = join(root, 'catalog.json');
  const previousState = await readOptional(statePath);
  let state = previousState
    ? JSON.parse(previousState)
    : { records: {}, requests: {}, projections: {}, folderOwners: {} };
  state.folderOwners ??= {};
  const fileStatuses = new Map();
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

  function owner(record) { return record.ownerId ?? defaultOwner; }

  function canRead(record, actor) {
    return !actor || owner(record) === actor || (record.kind === 'knowledge' &&
      (record.sharedWithAll || record.sharedWith?.includes(actor)));
  }

  function imageGrants(record, markdown, actor) {
    return noteImagePaths(markdown).filter(path => {
      const [, id, index] = imagePath.exec(path);
      const source = state.records[id];
      return source?.kind === 'raw' && sourceImageIndex(source)[Number(index) - 1] &&
        (record.imageGrants?.includes(path) || canRead(source, actor));
    });
  }

  function publicRecord(record, actor) {
    const href = record.kind === 'knowledge' ? '/?app=vault&id=' + record.id : '/records/' + record.id;
    const { id, kind, title, links = [], url, mime, digest, createdAt } = record;
    const folder = kind === 'knowledge' ? record.file.split('/').slice(0, -1).join('/') : '';
    const fileStatus = fileStatuses.get(id);
    return { id, kind, title, links: links.filter(link => state.records[link] && !state.records[link].deleted && canRead(state.records[link], actor)),
      href, folder, createdAt, ...(url && { url }), ...(digest && { digest, mime }), ...(fileStatus && { fileStatus }),
      ...(kind === 'knowledge' && { fileName: basename(record.file), canManage: !actor || owner(record) === actor }),
      ...(kind === 'raw' && { canExtract: !actor || owner(record) === actor }),
      ...(record.imageOrigin && { imageOrigin: record.imageOrigin }),
      ...(actor && { editable: Boolean(url), canShare: owner(record) === actor && kind === 'knowledge', ...(owner(record) === actor && kind === 'knowledge' && {
        sharedWithAll: Boolean(record.sharedWithAll), sharedWith: record.sharedWith ?? []
      }) }), ...(record.intake && { intake: record.intake }) };
  }

  function existing(id, kind, actor, write = false, includeDeleted = false) {
    const record = Object.hasOwn(state.records, id) && state.records[id];
    if (!record || (record.deleted && !includeDeleted) || (kind && record.kind !== kind) || !canRead(record, actor) ||
        (write && actor && owner(record) !== actor)) {
      throw new Error('Record not found');
    }
    return record;
  }

  function replay(requestId, fingerprint, actor) {
    const prior = Object.hasOwn(state.requests, requestId) && state.requests[requestId];
    if (!prior) return undefined;
    if (prior.fingerprint !== fingerprint) throw new Error('Request ID was already used with different input');
    return publicRecord(existing(prior.recordId, undefined, actor), actor);
  }

  async function createDocument({ id, kind, title, markdown, links }) {
    const handle = repo.create({ content: markdown, imports: {} });
    await repo.flush();
    return { id, title, kind, file: id + '.md', url: handle.url, links, heads: handle.heads(), createdAt: new Date().toISOString() };
  }

  function deposit(kind, { requestId, title, name, bytes, markdown, sourceIds = [], folder = '', existingFolder = false,
    adoptFile, extract = false, imageOrigin }, actor) {
    return serial(async () => {
      if (kind === 'raw') {
        if (!bytes?.length || bytes.length > MAX_RAW_BYTES) throw new Error('Source files must be 1 byte to 32 MiB');
      } else {
        markdownSize(markdown, kind === 'input' ? MAX_DATA_BYTES : MAX_NOTE_BYTES);
      }
      const links = [...new Set(sourceIds)];
      for (const id of links) existing(id, undefined, actor);
      if (actor) requestId = actor + ':' + requestId;
      const fingerprint = digest(JSON.stringify([kind, title, name, bytes && digest(bytes), markdown, links, ...(folder ? [folder] : []),
        ...(imageOrigin ? [imageOrigin] : [])]));
      const duplicate = replay(requestId, fingerprint, actor);
      if (duplicate) return duplicate;
      // A retry can reuse the same durable file if the service stopped
      // between publishing the bytes and saving the request receipt.
      const id = depositId(requestId);
      let record = { id, kind, title: title || name, links, createdAt: new Date().toISOString() };
      const next = structuredClone(state);
      if (kind === 'knowledge' || (kind === 'input' && defaultOwner)) {
        if (kind === 'knowledge') {
          if (actor && folder && !(await folders(actor)).includes(folder)) throw new Error('Folder not found');
          await ensureFolder(directories.knowledge, folder, existingFolder);
        } else if (folder) throw new Error('Data does not have folders');
        record = await createDocument({ id, kind, title, markdown, links });
        if (folder) record.file = folder + '/' + record.file;
        await createFile(knowledgePath(directories[kind], record.file), encoded(markdown, id));
        next.projections[id] = { heads: record.heads };
      } else {
        record.file = kind === 'raw' ? id + '.bin' : id + '.md';
        if (kind === 'raw') {
          record.digest = digest(bytes);
          record.mime = detectMime(bytes);
          const image = imageType(bytes);
          if (image) record.images = [{ extension: image[0], mime: image[1], digest: record.digest, original: true }];
          if (adoptFile) {
            checkedPath(directories.raw, adoptFile);
            if (Object.values(state.records).some(item => item.kind === 'raw' && item.file === adoptFile)) {
              throw new Error('Source file is already indexed');
            }
            record.file = adoptFile;
          }
          if (extract) record.intake = { status: 'queued' };
        }
        if (!adoptFile) await createFile(checkedPath(directories[kind], record.file), bytes ?? markdown);
      }
      if (actor ?? defaultOwner) record.ownerId = actor ?? defaultOwner;
      if (kind === 'knowledge') record.imageGrants = imageGrants(record, markdown, actor ?? defaultOwner);
      if (imageOrigin) record.imageOrigin = imageOrigin;
      next.records[id] = record;
      next.requests[requestId] = { recordId: id, fingerprint };
      await persist(next);
      return publicRecord(record, actor);
    });
  }

  function addLink(from, to, actor) {
    return serial(async () => {
      const item = existing(from, undefined, actor);
      existing(to, undefined, actor);
      if (item.kind === 'raw') throw new Error('Link from a Markdown record');
      if (!item.links.includes(to)) {
        const next = structuredClone(state);
        next.records[from].links.push(to);
        await persist(next);
      }
      return publicRecord(state.records[from], actor);
    });
  }

  const bodyLimit = kind => kind === 'input' ? MAX_DATA_BYTES : MAX_NOTE_BYTES;
  const journalFor = kind => kind === 'input' ? directories.dataRecovery : directories.recovery;

  async function loadRecords(kind = 'knowledge') {
    const candidates = new Map();
    const unclaimed = [];
    for await (const name of markdownFiles(directories[kind])) {
      const path = knowledgePath(directories[kind], name);
      const bytes = await readOptional(path);
      if (!bytes) continue;
      const text = bytes.toString('utf8');
      if (!Buffer.from(text).equals(bytes) || bytes.length > bodyLimit(kind) + 100) continue;
      const id = marker.exec(text)?.[1] ??
        Object.values(state.records).find(record => !record.deleted && record.kind === kind && record.file === name)?.id;
      if (id && state.records[id]?.deleted) continue;
      const observed = { path, name, bytes, markdown: bodyOf(text) };
      if (!id || state.records[id]?.kind !== kind) {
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
    const externalEdit = old !== observed.markdown && current.content !== observed.markdown;
    if (externalEdit) {
      const importId = digest(JSON.stringify([baseline, observed.markdown]));
      if (!current.imports[importId]) {
        mergeMarkdownEdit(handle, baseline, old, observed.markdown, document => {
          document.imports[importId] = true;
        });
        await repo.flush();
      }
    }
    if (record.kind === 'knowledge' && observed.name !== record.file) {
      await logFolderChange(handle, record.file, observed.name);
    }
    const heads = handle.heads();
    const desired = encoded(handle.doc().content, record.id);

    async function commit() {
      const next = structuredClone(state);
      next.projections[record.id] = { heads };
      if (observed.name !== record.file) next.records[record.id].file = observed.name;
      if (record.kind === 'knowledge') {
        const granted = externalEdit || !record.imageGrants ? imageGrants(record, observed.markdown, owner(record)) : record.imageGrants;
        next.records[record.id].imageGrants = noteImagePaths(handle.doc().content).filter(path => granted.includes(path));
      }
      await persist(next);
    }

    if (observed.bytes.equals(desired)) {
      if (observed.name !== record.file || JSON.stringify(heads) !== JSON.stringify(baseline) ||
        record.kind === 'knowledge' && !record.imageGrants) await commit();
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
      path: observed.path, recordId: record.id, journal: journalFor(record.kind),
      expected: observed.bytes, desired, beforeDetach, afterDetach, commit
    });
  }

  function scan() {
    return serial(async () => {
      await settleMoves();
      await settlePublications();
      await scanDocuments('knowledge');
      if (defaultOwner) await scanDocuments('input');
      await archiveDeleted();
    });
  }

  async function scanDocuments(kind) {
    const { candidates, unclaimed } = await loadRecords(kind);
    for (const entry of unclaimed) {
      const id = randomUUID();
      const record = await createDocument({ id, kind, title: basename(entry.name, '.md'), markdown: entry.markdown, links: [] });
      record.file = entry.name;
      const next = structuredClone(state);
      next.records[id] = record;
      next.projections[id] = { heads: record.heads };
      await persist(next);
      await project(record, entry);
    }
    for (const [id, entries] of candidates) {
      if (entries.length !== 1) {
        fileStatuses.set(id, 'duplicate');
        continue;
      }
      let record = state.records[id];
      if (!record.url) {
        const initialized = await createDocument({ ...record, markdown: entries[0].markdown });
        const next = structuredClone(state);
        record = next.records[id] = { ...record, url: initialized.url, heads: initialized.heads };
        next.projections[id] = { heads: initialized.heads };
        await persist(next);
      }
      await project(record, entries[0]);
      fileStatuses.delete(id);
    }
    for (const record of Object.values(state.records)) {
      if (record.deleted || record.kind !== kind || candidates.has(record.id) || unclaimed.some(entry => entry.name === record.file)) continue;
      const bytes = await readOptional(knowledgePath(directories[kind], record.file));
      fileStatuses.set(record.id, bytes ? 'unavailable' : 'missing');
    }
  }

  async function logFolderChange(handle, previous, file) {
    const folder = value => value.split('/').slice(0, -1).join('/');
    const destination = folder(file);
    if (folder(previous) === destination || handle.doc().lastFiledPath === file) return;
    handle.update(document => change(document, { message: 'Folder moved to ' + (destination || 'Notes root') }, draft => {
      draft.lastFiledPath = file;
    }));
    await repo.flush();
  }

  async function updateFile(id, file) {
    const record = state.records[id];
    if (record.file === file) return;
    await logFolderChange(await repo.find(record.url), record.file, file);
    const next = structuredClone(state);
    next.records[id].file = file;
    await persist(next);
  }

  async function settlePublications() {
    for (const kind of defaultOwner ? ['knowledge', 'input'] : ['knowledge']) {
      await recoverPublications(journalFor(kind), new Map(Object.values(state.records)
        .filter(record => record.kind === kind)
        .map(record => [record.id, knowledgePath(directories[kind], record.file)])));
    }
  }

  async function settleMoves() {
    const resolveMove = async ({ recordId, path, destination, context }) => {
      const record = existing(recordId, 'knowledge', undefined, false, true);
      if (context?.operation && ['delete', 'restore', 'archive', 'recover'].includes(context.operation)) {
        const paths = deletedPaths(record, context.operation);
        if (path !== paths.path || destination !== paths.destination || !Number.isSafeInteger(context.time)) {
          throw new Error('Unexpected deleted note recovery path');
        }
        return () => commitDeletion(recordId, context.operation, context.time);
      }
      const root = directories.knowledge;
      const relative = absolute => {
        if (!absolute.startsWith(root + sep)) throw new Error('Unexpected move recovery path');
        const file = absolute.slice(root.length + 1).split(sep).join('/');
        if (knowledgePath(root, file) !== absolute) throw new Error('Unexpected move recovery path');
        return file;
      };
      const from = relative(path);
      const to = relative(destination);
      if (![from, to].includes(record.file) || (basename(from) !== basename(to) &&
        !(context?.operation === 'rename' && from.split('/').slice(0, -1).join('/') === to.split('/').slice(0, -1).join('/')))) {
        throw new Error('Unexpected move recovery path');
      }
      return () => updateFile(recordId, to);
    };
    await recoverMoves(directories.recovery, resolveMove);
    await recoverMoves(deletedJournal, resolveMove);
  }

  function move(id, { from, folder }, actor) {
    return serial(async () => {
      await settleMoves();
      const record = existing(id, 'knowledge', actor);
      const current = publicRecord(record).folder;
      if (current === folder) return publicRecord(record, actor);
      if (current !== from) throw new Error('The note moved. Refresh and try again.');
      await ensureFolder(directories.knowledge, current, true);
      if (actor && folder && !(await folders(actor)).includes(folder)) throw new Error('Folder not found');
      await ensureFolder(directories.knowledge, folder, true);
      await settlePublications();
      const path = knowledgePath(directories.knowledge, record.file);
      const file = [folder, basename(record.file)].filter(Boolean).join('/');
      const bytes = await readOptional(path);
      if (!bytes || marker.exec(bytes.toString('utf8'))?.[1] !== id) throw new Error('The note moved or changed identity. Refresh and try again.');
      await moveFile({
        path, destination: knowledgePath(directories.knowledge, file), journal: directories.recovery, recordId: id,
        beforeDetach, afterDetach, commit: () => updateFile(id, file)
      });
      return publicRecord(state.records[id], actor);
    });
  }

  function renameNote(id, { from, name }, actor) {
    return serial(async () => {
      await settleMoves();
      const record = existing(id, 'knowledge', actor, true);
      const { folder, fileName } = publicRecord(record);
      if (!name.endsWith('.md') || !validFolderPart(name.slice(0, -3))) throw new Error('Enter a valid Markdown filename');
      if (fileName === name) return publicRecord(record, actor);
      if (fileName !== from) throw new Error('The file was renamed. Refresh and try again.');
      await ensureFolder(directories.knowledge, folder, true);
      await settlePublications();
      const path = await notedFile(record);
      const file = [folder, name].filter(Boolean).join('/');
      await moveFile({ path, destination: knowledgePath(directories.knowledge, file), journal: directories.recovery,
        recordId: id, context: { operation: 'rename' }, beforeDetach, afterDetach, commit: () => updateFile(id, file) });
      return publicRecord(state.records[id], actor);
    });
  }

  async function notedFile(record) {
    const path = knowledgePath(directories.knowledge, record.file);
    const bytes = await readOptional(path);
    if (!bytes || marker.exec(bytes.toString('utf8'))?.[1] !== record.id) {
      throw new Error('The note moved or changed identity. Refresh and try again.');
    }
    return path;
  }

  function deletedPaths(record, operation) {
    const note = knowledgePath(directories.knowledge, record.file);
    const recent = knowledgePath(deletedRecent, record.id + '/' + basename(record.file));
    const archived = knowledgePath(deletedArchive, record.id + '/' + basename(record.file));
    if (operation === 'delete') return { path: note, destination: recent, journal: directories.recovery };
    if (operation === 'recover') return { path: archived, destination: note, journal: deletedJournal };
    return { path: recent, destination: operation === 'restore' ? note : archived, journal: deletedJournal };
  }

  async function commitDeletion(id, operation, time) {
    const next = structuredClone(state);
    const record = next.records[id];
    if (operation === 'delete') {
      const handle = await repo.find(record.url);
      record.deleted = { at: time, title: readNoteIdentity(handle.doc().content).title || record.title };
    }
    else if (operation === 'archive') record.deleted.archivedAt = time;
    else delete record.deleted;
    await persist(next);
    fileStatuses.delete(id);
  }

  async function moveDeleted(record, operation, time) {
    const paths = deletedPaths(record, operation);
    if (operation === 'restore' || operation === 'recover') await ensureFolder(directories.knowledge, publicRecord(record).folder);
    else await ensureFolder(operation === 'delete' ? deletedRecent : deletedArchive, record.id);
    const bytes = await readOptional(paths.path);
    if (!bytes || marker.exec(bytes.toString('utf8'))?.[1] !== record.id) throw new Error('The retained note file is missing or changed identity');
    try {
      await lstat(paths.destination);
      throw new Error('A file already occupies that destination');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    await moveFile({ ...paths, recordId: record.id, context: { operation, time }, beforeDetach, afterDetach,
      commit: () => commitDeletion(record.id, operation, time) });
  }

  function deleteNote(id, actor) {
    return serial(async () => {
      await settleMoves();
      const record = existing(id, 'knowledge', actor, true, true);
      if (record.deleted) return { id };
      await settlePublications();
      await ensureFolder(directories.knowledge, publicRecord(record).folder, true);
      const { candidates } = await loadRecords();
      const files = candidates.get(id);
      if (files?.length !== 1) throw new Error('Resolve the missing or duplicate note file before deleting');
      await project(record, files[0]);
      await moveDeleted(state.records[id], 'delete', now());
      return { id };
    });
  }

  function restoreDeleted(id, actor) {
    return serial(async () => {
      await settleMoves();
      const record = existing(id, 'knowledge', actor, true, true);
      if (record.deleted?.archivedAt !== undefined) throw new Error('Record not found');
      if (record.deleted) await moveDeleted(record, 'restore', now());
      return publicRecord(state.records[id], actor);
    });
  }

  function recoverArchived(id) {
    return serial(async () => {
      await settleMoves();
      const record = existing(id, 'knowledge', undefined, false, true);
      if (record.deleted?.archivedAt === undefined) throw new Error('Archived note not found');
      await moveDeleted(record, 'recover', now());
      return publicRecord(state.records[id]);
    });
  }

  async function archiveDeleted() {
    const time = now();
    let failure;
    for (const record of Object.values(state.records)) {
      if (!record.deleted || record.deleted.archivedAt !== undefined || time - record.deleted.at < DELETED_RETENTION_MS) continue;
      try { await moveDeleted(record, 'archive', time); }
      catch (error) { failure = error; }
    }
    if (failure) throw failure;
  }

  function restoreFile(id, actor) {
    return serial(async () => {
      await settleMoves();
      await settlePublications();
      const record = documentRecord(id, actor);
      const { candidates } = await loadRecords(record.kind);
      if (candidates.has(id)) throw new Error('This note still has a file in the vault');
      if (record.kind === 'knowledge') await ensureFolder(directories.knowledge, publicRecord(record).folder, true);
      const handle = await repo.find(record.url);
      const heads = handle.heads();
      const bytes = encoded(handle.doc().content, id);
      await createFile(knowledgePath(directories[record.kind], record.file), bytes);
      const next = structuredClone(state);
      next.projections[id] = { heads };
      await persist(next);
      fileStatuses.delete(id);
      return publicRecord(state.records[id], actor);
    });
  }

  function pathTouches(folder, child) { return child === folder || child?.startsWith(folder + '/'); }

  function folderVisible(folder, actor) {
    return !folder || !actor ||
      Object.entries(state.folderOwners).some(([path, creator]) => creator === actor && pathTouches(folder, path)) ||
      Object.values(state.records).some(record => !record.deleted && record.kind === 'knowledge' && canRead(record, actor) &&
        pathTouches(folder, publicRecord(record).folder));
  }

  async function folders(actor) {
    const result = [''];
    async function visit(folder, depth) {
      if (depth === 8) return;
      const path = folder ? knowledgePath(directories.knowledge, folder) : directories.knowledge;
      const entries = await readdir(path, { withFileTypes: true }).catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return [];
      });
      for (const entry of entries) {
        if (!entry.isDirectory() || !validFolderPart(entry.name)) continue;
        const child = [folder, entry.name].filter(Boolean).join('/');
        if (child.length > 240) continue;
        if (folderVisible(child, actor)) result.push(child);
        await visit(child, depth + 1);
      }
    }
    await visit('', 0);
    return result.sort((a, b) => a.localeCompare(b));
  }

  function createFolder(folder, actor) {
    return serial(async () => {
      const parts = folder.split('/');
      const parent = parts.slice(0, -1).join('/');
      if (!validFolderPart(parts.at(-1)) || parts.length > 8 || folder.length > 240) throw new Error('Invalid folder name');
      if (parent && !(await folders(actor)).includes(parent)) throw new Error('Folder not found');
      await ensureFolder(directories.knowledge, parent, true);
      await mkdir(knowledgePath(directories.knowledge, folder));
      const next = structuredClone(state);
      next.folderOwners[folder] = actor;
      await persist(next);
      return { folder };
    });
  }

  function deleteFolder(folder, actor) {
    return serial(async () => {
      if (!folder || !(await folders(actor)).includes(folder)) throw new Error('Folder not found');
      if (Object.values(state.records).some(record => record.kind === 'knowledge' && pathTouches(folder, publicRecord(record).folder))) {
        throw new Error('Only empty folders can be deleted');
      }
      await ensureFolder(directories.knowledge, folder, true);
      await rmdir(knowledgePath(directories.knowledge, folder)).catch(error => {
        if (['ENOTEMPTY', 'EEXIST'].includes(error.code)) throw new Error('Only empty folders can be deleted');
        throw error;
      });
      const next = structuredClone(state);
      delete next.folderOwners[folder];
      await persist(next);
      return { folder };
    });
  }

  function share(id, { everyone, userIds }, actor) {
    return serial(async () => {
      existing(id, 'knowledge', actor, true);
      const next = structuredClone(state);
      next.records[id].sharedWithAll = everyone;
      next.records[id].sharedWith = [...new Set(userIds)].filter(user => user !== actor);
      await persist(next);
      return publicRecord(state.records[id], actor);
    });
  }

  function documentRecord(id, actor) {
    const record = existing(id, undefined, actor);
    if (!record.url) throw new Error('Record not found');
    return record;
  }

  async function recordEditor(record, handle, actor, before) {
    if (before === handle.doc().content || record.kind !== 'knowledge') return;
    const next = structuredClone(state);
    const updated = next.records[record.id];
    if (actor) updated.lastEditor = { id: actor, version: handle.heads().toSorted().join(':') };
    updated.imageGrants = imageGrants(record, handle.doc().content, actor);
    await persist(next);
  }

  async function reviewVersion(record) {
    const handle = await repo.find(record.url);
    return handle.heads().toSorted().join(':');
  }

  function markReviewed(id, linkedNoteIds, actor, reviewerName, accountName) {
    return serial(async () => {
      const record = existing(id, 'knowledge', actor);
      const links = [...new Set(linkedNoteIds ?? record.review?.linked.map(item => item.id) ?? [])];
      if (links.includes(id)) throw new Error('A note cannot monitor itself');
      const linked = [];
      for (const link of links) {
        try {
          const note = existing(link, 'knowledge', actor);
          linked.push({ id: link, version: await reviewVersion(note) });
        } catch (error) {
          if (linkedNoteIds !== undefined || error.message !== 'Record not found') throw error;
          // Keep unavailable dependencies without disclosing their information.
          linked.push(record.review.linked.find(item => item.id === link));
        }
      }
      if (linkedNoteIds !== undefined) {
        for (const item of record.review?.linked ?? []) {
          const note = state.records[item.id];
          if (!links.includes(item.id) && (!note || note.deleted || !canRead(note, actor))) linked.push(item);
        }
      }
      const version = await reviewVersion(record);
      const next = structuredClone(state);
      next.records[id].review = { version, linked, reviewerName, reviewedAt: new Date(now()).toISOString() };
      await persist(next);
      return reviewStatus(id, actor, accountName);
    });
  }

  async function reviewStatus(id, actor, accountName) {
    const record = existing(id, 'knowledge', actor);
    if (!record.review) return { enabled: false, linked: [] };
    const { reviewerName, reviewedAt, version, linked } = record.review;
    async function status(note, baseline) {
      const handle = await repo.find(note.url);
      const current = handle.heads().toSorted().join(':');
      const changed = current !== baseline;
      const changedBy = changed && note.lastEditor?.version === current && accountName?.(note.lastEditor.id);
      return { id: note.id, title: readNoteIdentity(handle.doc().content).title || note.title, changed, ...(changedBy && { changedBy }) };
    }
    const dependencies = [];
    let unavailable = 0;
    for (const item of linked) {
      const note = state.records[item.id];
      if (!note || note.deleted || !canRead(note, actor)) unavailable++;
      else dependencies.push(await status(note, item.version));
    }
    const self = await status(record, version);
    return { enabled: true, reviewerName, reviewedAt, self, linked: dependencies, unavailable,
      needsReview: self.changed || unavailable > 0 || dependencies.some(item => item.changed) };
  }

  function edit(id, { markdown, revision }, actor) {
    return serial(async () => {
      const record = documentRecord(id, actor);
      if (Buffer.byteLength(markdown) > bodyLimit(record.kind) || marker.test(markdown)) throw new Error('Invalid Markdown body');
      const handle = await repo.find(record.url);
      const before = handle.doc().content;
      const base = handle.view(revision).doc().content;
      if (base !== markdown) mergeMarkdownEdit(handle, revision, base, markdown);
      await repo.flush();
      await recordEditor(record, handle, actor, before);
      return { record: publicRecord(record, actor), markdown: handle.doc().content, revision: handle.heads() };
    });
  }

  async function history(id, actor, offset, limit) {
    const record = documentRecord(id, actor);
    const handle = await repo.find(record.url);
    const changes = getAllChanges(handle.doc());
    return changes.slice(Math.max(0, changes.length - offset - limit), Math.max(0, changes.length - offset))
      .reverse().map(binary => {
        const change = decodeChange(binary);
        return { revision: encodeHeads([change.hash]), time: change.time, ...(change.message && { message: change.message }) };
      });
  }

  function restoreRevision(id, revision, actor) {
    return serial(async () => {
      const record = documentRecord(id, actor);
      const handle = await repo.find(record.url);
      const markdown = handle.view(revision).doc().content;
      const current = handle.doc().content;
      if (markdown !== current) mergeMarkdownEdit(handle, handle.heads(), current, markdown);
      await repo.flush();
      await recordEditor(record, handle, actor, current);
      return { record: publicRecord(record, actor), markdown: handle.doc().content, revision: handle.heads() };
    });
  }

  async function snapshot(id, actor, incoming, known) {
    function payload(handle) {
      const etag = '"' + digest(handle.heads().sort().join(':')) + '"';
      return { etag, bytes: known === etag && !incoming ? undefined : save(handle.doc()) };
    }
    if (incoming) {
      return serial(async () => {
        const record = documentRecord(id, actor);
        const handle = await repo.find(record.url);
        const before = handle.doc().content;
        const candidate = load(incoming);
        const originalHeads = decodeHeads(record.heads);
        if (!hasHeads(candidate, originalHeads)) throw new Error('The note snapshot has a different history');
        handle.update(current => {
          if (hasHeads(current, getHeads(candidate))) return current;
          const merged = merge(current, candidate);
          if (typeof merged.content !== 'string' || Buffer.byteLength(merged.content) > bodyLimit(record.kind) ||
              marker.test(merged.content) || Object.keys(merged).some(key => !['content', 'imports', 'lastFiledPath'].includes(key)) ||
              merged.lastFiledPath !== current.lastFiledPath ||
              JSON.stringify(merged.imports) !== JSON.stringify(current.imports)) {
            throw new Error('Invalid note snapshot');
          }
          return merged;
        });
        await repo.flush();
        await recordEditor(record, handle, actor, before);
        return payload(handle);
      });
    }
    const record = documentRecord(id, actor);
    const handle = await repo.find(record.url);
    return payload(handle);
  }

  function updateIntake(id, intake) {
    return serial(async () => {
      existing(id, 'raw');
      const next = structuredClone(state);
      next.records[id].intake = intake;
      await persist(next);
      return publicRecord(state.records[id]);
    });
  }

  function saveSourceImages(id, images) {
    return serial(async () => {
      const record = existing(id, 'raw');
      if (record.images) return;
      const root = join(directories.raw, '.workspace-images');
      if (images.some(image => image.bytes)) {
        await mkdir(root, { recursive: true });
        if (!(await lstat(root)).isDirectory()) throw new Error('The Source image storage directory is unavailable');
        await ensureFolder(root, id);
      }
      const stored = [];
      for (const [index, image] of images.entries()) {
        const { bytes, extension, mime } = image;
        if (bytes) await createFile(join(root, id, String(index + 1)), bytes);
        stored.push({ extension, mime, digest: bytes ? digest(bytes) : record.digest, original: !bytes });
      }
      const next = structuredClone(state);
      next.records[id].images = stored;
      await persist(next);
    });
  }

  function sourceImages(id, actor) {
    const record = existing(id, 'raw', actor);
    return sourceImageIndex(record).map(({ mime, original }, index) => ({
      index: index + 1, mime, title: 'Image ' + (index + 1), path: `/api/records/${id}/images/${index + 1}`, automatic: original
    }));
  }

  async function sourceImage(id, index, actor, noteId) {
    const record = existing(id, 'raw');
    if (!canRead(record, actor)) {
      const note = existing(noteId, 'knowledge', actor);
      if (!note.imageGrants?.includes(`/api/records/${id}/images/${index}`)) throw new Error('Record not found');
    }
    const image = sourceImageIndex(record)[index - 1];
    if (!image) throw new Error('Record not found');
    const path = image.original ? checkedPath(directories.raw, record.file) :
      knowledgePath(directories.raw, `.workspace-images/${id}/${index}`);
    const bytes = await readFile(path);
    if (digest(bytes) !== image.digest) throw new Error('Image bytes no longer match the original');
    return { bytes, mime: image.mime, extension: '.' + image.extension, original: image.original };
  }

  return {
    directories, deposit, addLink, scan, move, renameNote, deleteNote, restoreDeleted, recoverArchived,
    folders, restoreFile, share, edit, history, restoreRevision, snapshot,
    createFolder, deleteFolder, updateIntake, markReviewed, reviewStatus, saveSourceImages, sourceImages, sourceImage,
    list(kind, actor) {
      return Object.values(state.records).filter(record => !record.deleted && (!kind || record.kind === kind) && canRead(record, actor))
        .map(record => publicRecord(record, actor));
    },
    deletedNotes(actor) {
      return Object.values(state.records).filter(record => record.deleted && record.deleted.archivedAt === undefined &&
        (!actor || owner(record) === actor)).map(record => ({ ...publicRecord(record, actor),
        title: record.deleted.title ?? record.title, deletedAt: new Date(record.deleted.at).toISOString() }));
    },
    get(id, actor, write = false) { return publicRecord(existing(id, undefined, actor, write), actor); },
    recordOwner(id) { return owner(existing(id)); },
    sourceFiles() { return Object.values(state.records).filter(record => record.kind === 'raw').map(record => record.file); },
    projectedHeads(id) { return state.projections[id]?.heads; },
    async bytes(id, actor) {
      const record = existing(id, undefined, actor);
      const bytes = await readFile(knowledgePath(directories[record.kind], record.file));
      if (record.kind === 'raw' && digest(bytes) !== record.digest) throw new Error('Raw bytes no longer match the original');
      return { bytes, mime: record.mime, digest: record.digest, name: record.title, extension: extname(record.title) };
    },
    async recoveries() {
      const notes = await listRecoveries(directories.recovery);
      return defaultOwner ? notes.concat(await listRecoveries(directories.dataRecovery)) : notes;
    },
    async handle(id, actor) { return repo.find(documentRecord(id, actor).url); }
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
    if (entry.isDirectory() && (prefix || entry.name !== '.workspace-recovery')) yield* markdownFiles(root, name);
    else if (entry.isFile() && entry.name.endsWith('.md')) yield name;
  }
}

function detectMime(bytes) {
  return imageType(bytes)?.[1] ?? 'application/octet-stream';
}

function sourceImageIndex(record) {
  if (record.images) return record.images;
  const extension = { 'image/png': 'png', 'image/jpeg': 'jpg' }[record.mime];
  return extension ? [{ extension, mime: record.mime, digest: record.digest, original: true }] : [];
}
