import { z } from 'zod';
import { MAX_DATA_BYTES, MAX_NOTE_BYTES, MAX_RAW_BYTES } from './vault.mjs';
import { rankSearch, searchDocument } from './src/bm25.js';

export const recordId = z.uuid();
export const requestId = z.string().regex(/^[a-zA-Z0-9-]{1,80}$/);
export const title = z.string().trim().min(1).max(180);
export const markdown = z.string().min(1).max(MAX_NOTE_BYTES);
export const dataMarkdown = z.string().min(1).max(MAX_DATA_BYTES);
export const sourceIds = z.array(recordId).max(16).optional();
export const kind = z.enum(['raw', 'input', 'knowledge']);
export const folder = z.string().max(240);
export const move = z.object({ from: folder, folder });
export const revision = z.array(z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{20,80}$/)).min(1).max(128);
export const noteEdit = z.object({ markdown: z.string().max(MAX_DATA_BYTES), revision });
export const historyPage = z.object({ offset: z.coerce.number().int().min(0).max(100_000).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(50) });
export const searchInput = historyPage.extend({ query: z.string().trim().min(1).max(240),
  kind: kind.default('knowledge'), folder: folder.optional() });
export const sharing = z.object({ everyone: z.boolean(), userIds: z.array(z.uuid()).max(100) });
export const encodedSource = z.string().min(4).max(Math.ceil(MAX_RAW_BYTES / 3) * 4);
export const capture = z.object({ requestId, kind: z.enum(['input', 'knowledge']), title,
  markdown: dataMarkdown, folder: folder.optional(), sourceId: recordId.optional(), sourceIds });
export const sourceUpload = z.object({ requestId, name: title, dataBase64: encodedSource });
export const savedViews = z.array(z.object({
  name: z.string().trim().min(1).max(60),
  tags: z.array(z.string().trim().min(1).max(100)).max(10),
  priority: z.enum(['', 'none', 'High', 'Medium', 'Low']),
  pin: z.boolean().optional(),
  folder: folder.optional(),
  preset: z.enum(['', 'awaiting', 'quotes'])
})).max(100).refine(views => new Set(views.map(view => view.name.toLowerCase())).size === views.length,
  'Saved view names must be unique');

const searchCaches = new WeakMap();

export function workspaceApi(vault, actor, { accounts, intake = false } = {}) {
  const owner = actor?.id;
  return {
    capture(input) {
      const { kind: destination, sourceId, ...args } = capture.parse(input);
      return vault.deposit(destination, { ...args, sourceIds: [...(args.sourceIds ?? []), ...(sourceId ? [sourceId] : [])],
        existingFolder: Boolean(actor) }, owner);
    },
    upload(input) {
      const { dataBase64, ...args } = sourceUpload.parse(input);
      const bytes = Buffer.from(dataBase64, 'base64');
      if (bytes.toString('base64') !== dataBase64) throw new Error('Provide canonical base64');
      return vault.deposit('raw', { ...args, bytes, extract: intake }, owner);
    },
    list: destination => vault.list(destination, owner),
    async search(input) {
      const { query, kind, folder, offset, limit } = searchInput.parse(input);
      const inFolder = record => !folder || record.folder === folder || record.folder?.startsWith(folder + '/');
      const records = vault.list(kind, owner).filter(inFolder);
      if (!searchCaches.has(vault)) searchCaches.set(vault, new Map());
      const cache = searchCaches.get(vault);
      const documents = [];
      for (let index = 0; index < records.length; index += 16) {
        const batch = await Promise.all(records.slice(index, index + 16).map(async record => {
          try {
            const markdown = record.kind === 'raw' ? '' : record.url
              ? (await vault.handle(record.id, owner)).doc().content ?? ''
              : (await vault.bytes(record.id, owner)).bytes.toString('utf8');
            const current = vault.get(record.id, owner);
            if (!inFolder(current)) return undefined;
            const previous = cache.get(record.id);
            if (previous?.markdown === markdown && previous.title === current.title && previous.folder === current.folder) {
              return previous.document;
            }
            const document = searchDocument(current, markdown);
            cache.set(record.id, { title: current.title, folder: current.folder, markdown, document });
            return document;
          } catch (error) {
            if (error.message === 'Record not found' || error.code === 'ENOENT') return undefined;
            throw error;
          }
        }));
        documents.push(...batch.filter(Boolean));
      }
      // Sharing can change while a different batch is still loading.
      const visible = new Map(vault.list(kind, owner).filter(inFolder).map(record => [record.id, record]));
      const matches = rankSearch(documents.filter(doc => visible.has(doc.id)), query);
      const results = matches.slice(offset, offset + limit).map(result => {
        const { kind, folder, href } = visible.get(result.id);
        return { ...result, kind, folder, href };
      });
      return { results, total: matches.length };
    },
    record: id => vault.get(recordId.parse(id), owner),
    async read(id, heads) {
      const record = vault.get(recordId.parse(id), owner);
      if (record.kind === 'raw') throw new Error('Retrieve the Source bytes through its download link');
      if (!record.url) return { record, markdown: (await vault.bytes(id, owner)).bytes.toString('utf8') };
      const handle = await vault.handle(id, owner);
      return heads ? { record, markdown: handle.view(revision.parse(heads)).doc().content, revision: heads } :
        { record, markdown: handle.doc().content, revision: handle.heads() };
    },
    bytes: id => vault.bytes(recordId.parse(id), owner),
    edit: (id, input) => vault.edit(recordId.parse(id), noteEdit.parse(input), owner),
    async history(id, input) {
      const { offset, limit } = historyPage.parse(input);
      return { revisions: await vault.history(recordId.parse(id), owner, offset, limit) };
    },
    restoreRevision: (id, heads) => vault.restoreRevision(recordId.parse(id), revision.parse(heads), owner),
    move: (id, input) => vault.move(recordId.parse(id), move.parse(input), owner),
    restore: id => vault.restoreFile(recordId.parse(id), owner),
    link: (from, to) => vault.addLink(recordId.parse(from), recordId.parse(to), owner),
    share(id, input) {
      const value = sharing.parse(input);
      if (value.userIds.some(user => !accounts?.userExists(user))) throw new Error('Account not found');
      return vault.share(recordId.parse(id), value, owner);
    },
    async retryIntake(id) {
      const record = vault.get(recordId.parse(id), owner, true);
      if (!intake || record.kind !== 'raw' || record.intake?.status !== 'failed') throw new Error('No failed extraction to retry');
      await vault.updateIntake(id, { status: 'queued' });
      return vault.get(id, owner);
    },
    folders: () => vault.folders(owner),
    createFolder: path => vault.createFolder(folder.parse(path), owner),
    deleteFolder: path => vault.deleteFolder(folder.parse(path), owner),
    snapshot: (id, incoming, known) => vault.snapshot(recordId.parse(id), owner, incoming, known)
  };
}
