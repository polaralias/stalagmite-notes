import { timingSafeEqual } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { MAX_RAW_BYTES } from './vault.mjs';

const id = z.uuid();
const requestId = z.string().regex(/^[a-zA-Z0-9-]{1,80}$/);
const title = z.string().trim().min(1).max(180);
const markdown = z.string().min(1).max(64 * 1024);
const sourceIds = z.array(id).max(16).optional();
const maxEncoded = Math.ceil(MAX_RAW_BYTES / 3) * 4;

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

function buildServer(vault) {
  const server = new McpServer({ name: 'Markdown workspace', version: '0.1.0' });
  register(server, 'store_raw_file', 'Store a small original file in Raw, byte for byte. Use this for source material that must remain retrievable. Return its record ID and link.', {
    requestId, name: title, dataBase64: z.string().min(4).max(maxEncoded)
  }, ({ dataBase64, ...args }) => {
    const bytes = Buffer.from(dataBase64, 'base64');
    if (bytes.toString('base64') !== dataBase64) throw new Error('Provide canonical base64');
    return vault.deposit('raw', { ...args, bytes });
  });
  register(server, 'stage_input_markdown', 'Stage Markdown in Input for review or pickup. Use this for drafts and extracted material before filing in Knowledge.', {
    requestId, title, markdown, sourceIds
  }, args => vault.deposit('input', args));
  register(server, 'create_knowledge_note', 'File ready-to-use Markdown in Knowledge. Use source IDs to link it to Raw originals, staged Input or related notes.', {
    requestId, title, markdown, sourceIds, folder: z.string().max(240).optional()
  }, args => vault.deposit('knowledge', args));
  register(server, 'link_records', 'Link a Markdown record to a related record by their stable IDs. Existing links are reused.', {
    fromId: id, toId: id
  }, ({ fromId, toId }) => vault.addLink(fromId, toId));
  register(server, 'list_records', 'List the records in Raw, Input or Knowledge so an agent can find and file material.', {
    kind: z.enum(['raw', 'input', 'knowledge'])
  }, ({ kind }) => ({ records: vault.list(kind) }));
  register(server, 'read_markdown', 'Read a staged Input or filed Knowledge note and return its record link and related IDs.', {
    recordId: id
  }, async ({ recordId }) => {
    const record = vault.get(recordId);
    if (record.kind === 'raw') throw new Error('Retrieve Raw bytes through the record link');
    const content = record.kind === 'knowledge'
      ? (await vault.handle(recordId)).doc().content
      : (await vault.bytes(recordId)).bytes.toString('utf8');
    return { record, markdown: content };
  });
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

export async function serveMcp(request, response, { vault, token }) {
  const provided = Buffer.from(request.headers.authorization ?? '');
  const expected = Buffer.from('Bearer ' + token);
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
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
  const server = buildServer(vault);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  response.once('close', () => { void server.close(); });
  await server.connect(transport);
  await transport.handleRequest(request, response, message);
}
