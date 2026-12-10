import { timingSafeEqual } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { encodedSource, dataMarkdown, fileRename, folder, historyPage, imageIndex, kind, markdown, move, noteEdit,
  recordId as id, requestId, review, revision, searchInput, sharing, sourceIds, title, workspaceApi } from './workspace-api.mjs';

const maxEncoded = encodedSource.maxLength;

function results(value) {
  return { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value };
}

function register(server, name, description, inputSchema, action) {
  server.registerTool(name, { description, inputSchema }, async args => {
    try {
      return results(await action(args));
    } catch (error) {
      return { isError: true, content: [{ type: 'text', text: error.message }] };
    }
  });
}

function buildServer(api) {
  const server = new McpServer({ name: 'Stalagmite', version: '0.2.0' });
  register(server, 'store_raw_file', 'Upload original bytes to Source and return its record link. Hosted intake queues an extraction.', {
    requestId, name: title, dataBase64: encodedSource
  }, args => api.upload(args));
  register(server, 'stage_input_markdown', 'Add staged Markdown to Data.', {
    requestId, title, markdown: dataMarkdown, sourceIds
  }, args => api.capture({ ...args, kind: 'input' }));
  register(server, 'create_knowledge_note', 'Create a note in an existing Notes folder and optionally link related records.', {
    requestId, title, markdown, sourceIds, folder: folder.optional()
  }, args => api.capture({ ...args, kind: 'knowledge' }));
  register(server, 'link_records', 'Link two records accessible to the caller.', { fromId: id, toId: id },
    ({ fromId, toId }) => api.link(fromId, toId));
  register(server, 'list_records', 'List visible Notes, Data or Source records.', { kind: kind.optional() },
    ({ kind }) => ({ records: api.list(kind) }));
  register(server, 'search_notes', 'Search visible notes using the library’s BM25 ranking. Optionally scope to a folder, Data or Source filenames.',
    searchInput.shape, args => api.search(args));
  register(server, 'read_markdown', 'Read a Note or Data record and its revision. Pass a revision to preview a historical version.', {
    recordId: id, revision: revision.optional()
  }, ({ recordId, revision }) => api.read(recordId, revision));
  register(server, 'edit_note', 'Edit a note from a revision returned by read_markdown. Independent concurrent changes can merge.', {
    recordId: id, ...noteEdit.shape
  }, ({ recordId, ...args }) => api.edit(recordId, args));
  register(server, 'list_revisions', 'List recent Markdown revisions with pagination.', {
    recordId: id, ...historyPage.shape
  }, ({ recordId, ...args }) => api.history(recordId, args));
  register(server, 'restore_revision', 'Restore an earlier Markdown revision as a new edit.', { recordId: id, revision },
    ({ recordId, revision }) => api.restoreRevision(recordId, revision));
  register(server, 'move_note', 'Move a note you can edit to an existing visible folder using its current folder as a precondition.', {
    recordId: id, ...move.shape
  }, ({ recordId, ...args }) => api.move(recordId, args));
  register(server, 'rename_note_file', 'Rename an owned Markdown file while retaining the same note ID and title.', {
    recordId: id, ...fileRename.shape
  }, ({ recordId, ...args }) => api.rename(recordId, args));
  register(server, 'get_note_review', 'Read the shared review state and changes to readable monitored notes.', {
    recordId: id
  }, ({ recordId }) => api.review(recordId));
  register(server, 'mark_note_as_reviewed',
    'Starts the shared review lifecycle or records a new review. Use only when the user explicitly asks to mark the note as reviewed. Reading a note does not mark it as reviewed. Pass linkedNoteIds to choose monitored notes, or omit it to keep the existing selection.', {
      recordId: id, ...review.shape
    }, ({ recordId, ...args }) => api.markReviewed(recordId, args));
  register(server, 'list_source_images', 'List embedded images in an accessible Source and their Markdown paths.', {
    sourceId: id
  }, async ({ sourceId }) => ({ images: api.images(sourceId) }));
  register(server, 'extract_source_image_text', 'Run OCR on the selected Source image and save linked Data. Use list_source_images to find its index.', {
    sourceId: id, image: imageIndex
  }, ({ sourceId, image }) => api.extractImage(sourceId, image));
  register(server, 'list_folders', 'List Notes folders visible to the caller.', {},
    async () => ({ folders: await api.folders() }));
  register(server, 'create_folder', 'Create a folder below the Notes root or an existing visible folder.', { folder },
    ({ folder }) => api.createFolder(folder));
  register(server, 'delete_empty_folder', 'Delete a folder only if it is empty across the vault.', { folder },
    ({ folder }) => api.deleteFolder(folder));
  register(server, 'share_note', 'Share an owned note for collaborative editing with selected account IDs or everyone.', {
    recordId: id, ...sharing.shape
  }, ({ recordId, ...args }) => api.share(recordId, args));
  register(server, 'restore_note_file', 'Restore a missing Notes file from its current document history.', { recordId: id },
    ({ recordId }) => api.restore(recordId));
  register(server, 'retry_extraction', 'Retry extraction of an owned Source record.', { recordId: id },
    ({ recordId }) => api.retryIntake(recordId));
  return server;
}

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxEncoded + 16_384) return undefined;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function serveMcp(request, response, { vault, token, api = workspaceApi(vault), authorized = false }) {
  const provided = Buffer.from(request.headers.authorization ?? '');
  const expected = Buffer.from('Bearer ' + token);
  if (!authorized && (provided.length !== expected.length || !timingSafeEqual(provided, expected))) {
    response.writeHead(401);
    return response.end();
  }
  if (request.method !== 'POST') {
    response.writeHead(405, { Allow: 'POST' });
    return response.end();
  }
  if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] ?? '')) {
    response.writeHead(415);
    return response.end();
  }
  const body = await readBody(request);
  if (body === undefined) {
    response.writeHead(413, { Connection: 'close' });
    return response.end();
  }
  let message;
  try {
    message = JSON.parse(body);
  } catch {
    response.writeHead(400);
    return response.end();
  }
  const server = buildServer(api);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  response.once('close', () => { void server.close(); });
  await server.connect(transport);
  await transport.handleRequest(request, response, message);
}
