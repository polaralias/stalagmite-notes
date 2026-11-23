import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const exec = promisify(execFile);
const pushworkEntry = fileURLToPath(new URL('./node_modules/pushwork/dist/cli.js', import.meta.url));

export const original = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/v38AAAAASUVORK5CYII=',
  'base64'
);

export async function seedRaw(root) {
  const rawFolder = join(root, 'raw');
  await mkdir(rawFolder);
  const rawFile = join(rawFolder, 'fixture.png');
  await writeFile(rawFile, original);
  return rawFile;
}

export const note = [
  '---', 'title: A filed record', 'status: awaiting-reply', '---', '',
  '# A filed record', '', 'Browser paragraph.', '', 'Server paragraph.', '',
  '| Quote | Price |', '| --- | --- |', '| A | 120 |', '',
  '[[Related note]]', '', '```text', 'retain this fence', '```', ''
].join('\n');

export function rkeRecord() {
  return {
    title: 'Repository reader workspace',
    markdown: '# Repository reader workspace\n\nThe reader shows authored knowledge and evidence from a bounded snapshot.\n\nLinks return to the selected document and source.\n',
    source: 'Standalone fixture for the legacy Reader comparison'
  };
}

export async function pushwork(dir, relayUrl, args, options = {}) {
  if (!/^ws:\/\/127\.0\.0\.1:\d+\/repo$/.test(relayUrl)) throw new Error('Expected loopback relay');
  return exec(process.execPath, [...(options.preload ? ['--require', options.preload] : []), pushworkEntry, ...args], {
    cwd: dir,
    timeout: 30_000,
    env: {
      ...process.env,
      PUSHWORK_LEGACY_SERVER: relayUrl,
      PUSHWORK_SUBDUCTION_SERVER: relayUrl,
      ...options.env
    }
  });
}

export async function seed(root, server) {
  const folder = join(root, 'knowledge');
  await mkdir(folder);
  await writeFile(join(folder, 'note.md'), note);
  await pushwork(folder, server.relayUrl, ['init', '--legacy', '--shape', 'vfs']);
  const config = JSON.parse(await readFile(join(folder, '.pushwork', 'config.json'), 'utf8'));
  server.setRoot(config.rootUrl);
  return folder;
}
