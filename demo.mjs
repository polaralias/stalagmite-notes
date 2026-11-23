import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from './server.mjs';
import { rkeRecord, seed, seedRaw } from './fixtures.mjs';

const root = await mkdtemp(join(tmpdir(), 'markdown-workspace-demo-'));
const server = await startServer({
  relayDirectory: join(root, 'relay'),
  rawFile: await seedRaw(root),
  rkeRecord: rkeRecord()
});
try {
  const folder = await seed(root, server);
  console.log('Markdown workspace:', server.origin + '/?app=vault');
  console.log('RKE Reader:', server.origin + '/?app=rke');
  console.log('Disposable Knowledge folder:', folder);
} catch (error) {
  await server.close();
  throw error;
}
