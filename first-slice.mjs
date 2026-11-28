import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createFile, readOptional } from './guarded-file.mjs';
import { startServer } from './server.mjs';

const { values } = parseArgs({ options: { vault: { type: 'string' }, port: { type: 'string' } } });
const root = values.vault ? resolve(values.vault) : await mkdtemp(join(tmpdir(), 'markdown-workspace-first-slice-'));
const port = values.port !== undefined ? Number(values.port) : values.vault ? 8765 : 0;
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Choose a valid local port');
await mkdir(root, { recursive: true });
const tokenFile = join(root, 'mcp-token.txt');
const storedToken = await readOptional(tokenFile);
const token = storedToken?.toString('utf8') ?? randomBytes(32).toString('hex');
if (!/^[a-f0-9]{64}$/.test(token)) throw new Error('Invalid local MCP token file');
if (!storedToken) await createFile(tokenFile, token);
const server = await startServer({ workspaceRoot: root, relayDirectory: join(root, 'relay'), token, port });

async function seedDemo() {
  const raw = await server.vault.deposit('raw', {
    requestId: 'sample-raw', name: 'Workshop quote.txt',
    bytes: Buffer.from('Workshop quote\nTimber frame and cladding: £1,480\nDelivery: £85\nAllow three weeks.\n')
  });
  const input = await server.vault.deposit('input', {
    requestId: 'sample-input', title: 'Workshop quote extraction',
    markdown: 'Timber frame and cladding at £1,480. Delivery £85. Allow three weeks.\n', sourceIds: [raw.id]
  });
  const note = await server.vault.deposit('knowledge', {
    requestId: 'sample-note', title: 'Garden studio plan', folder: 'Projects/Garden studio',
    markdown: '---\nproject: Garden studio\nstatus: Planning\npriority: High\ntags: [build, budget]\n---\n\n' +
      'A small, insulated workspace at the back of the garden. Leave room for a workbench, a wall of shelves and a clear path from the gate.\n\n## Decisions to make\n\n- [x] Measure the available footprint\n- [ ] Confirm delivery access with the supplier\n- [ ] Compare the insulated floor options\n\n## Supplier quote\n\nThe current estimate is **£1,565 including delivery**. Check the original for the lead time before booking the groundwork.\n',
    sourceIds: [raw.id, input.id]
  });
  const samples = [
    ['Materials and sizes', 'Projects/Garden studio', 'The bench needs 1.8 metres of clear wall. Check the depth of the shelving against the door swing.'],
    ['Supplier questions', 'Projects/Garden studio', '---\nstatus: Awaiting reply\ntags: [build, supplier]\n---\n\nAsk whether the quoted frame includes the fixings. Confirm if the delivery driver can reach the side gate.'],
    ['Hallway paint', 'Projects/Home', 'Test both samples on the north wall and check the colour again in the evening.'],
    ['Weekly planning', 'Journal', 'Order the timber once the measurements are signed off. Leave Friday clear for the delivery call.'],
    ['House measurements', 'Reference', 'Keep a drawing of each opening with the finished dimensions and the date it was measured.']
  ];
  for (const [index, [title, folder, markdown]] of samples.entries()) {
    await server.vault.deposit('knowledge', { requestId: 'sample-' + index, title, folder, markdown: markdown + '\n' });
  }
  return note.href;
}

try {
  const path = values.vault ? '/' : await seedDemo();
  console.log('Stalagmite:', server.origin + path);
  console.log('MCP endpoint:', server.origin + '/mcp');
  console.log('Local MCP bearer token file:', tokenFile);
  console.log(values.vault ? 'Vault directory:' : 'Disposable workspace:', root);
  const stop = () => server.close().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
} catch (error) {
  await server.close();
  throw error;
}
