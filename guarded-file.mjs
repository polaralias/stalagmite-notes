import { randomUUID } from 'node:crypto';
import { link, lstat, mkdir, open, readFile, readdir, rename, unlink } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

export async function readOptional(file) {
  try {
    return await readFile(file);
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
}

async function durableFile(file, bytes) {
  const handle = await open(file, 'wx', 0o600);
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export async function saveJson(path, value) {
  const pending = path + '.' + randomUUID() + '.tmp';
  await durableFile(pending, JSON.stringify(value));
  await rename(pending, path);
}

async function linkIfAbsent(source, target) {
  try {
    await link(source, target);
    return true;
  } catch (error) {
    if (error.code === 'EEXIST') return false;
    throw error;
  }
}

export async function createFile(path, bytes) {
  const staged = path + '.' + randomUUID() + '.tmp';
  await durableFile(staged, bytes);
  try {
    if (await linkIfAbsent(staged, path)) return;
    if ((await readFile(path)).equals(Buffer.from(bytes))) return;
    throw new Error('A different file already occupies the destination');
  } finally {
    await unlink(staged);
  }
}

export async function publishFile({ path, journal, recordId, expected, desired, beforeDetach, afterDetach, commit }) {
  const transaction = join(journal, randomUUID());
  await mkdir(transaction);
  await durableFile(join(transaction, 'expected'), expected);
  const staged = join(transaction, 'next');
  await durableFile(staged, desired);
  await saveJson(join(transaction, 'intent.json'), { path, recordId });
  await beforeDetach?.(path);
  try {
    // Rename displaces whichever inode exists at this instant. A save
    // between the scan and this call is retained rather than truncated.
    await rename(path, join(transaction, 'previous'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    await durableFile(join(transaction, 'done'), '');
    return false;
  }
  await afterDetach?.(path);
  // The second operation must never replace a file created in the gap.
  const published = await linkIfAbsent(staged, path);
  if (published) await commit();
  await durableFile(join(transaction, 'done'), '');
  return published;
}

export async function recoverPublications(journal, allowedPaths) {
  for (const entry of await readdir(journal, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const transaction = join(journal, entry.name);
    if (await readOptional(join(transaction, 'done'))) continue;
    const raw = await readOptional(join(transaction, 'intent.json'));
    if (!raw) continue;
    const { path, recordId, destination } = JSON.parse(raw);
    if (destination) continue;
    if (allowedPaths.get(recordId) !== path) throw new Error('Unexpected publication recovery path');
    const previous = await readOptional(join(transaction, 'previous'));
    if (previous) {
      // Keep the displaced inode in the journal even if a writer still has
      // it open. Restore via a distinct inode and never replace a new file.
      const restore = join(transaction, 'restore-' + randomUUID());
      await durableFile(restore, previous);
      await linkIfAbsent(restore, path);
    }
    await durableFile(join(transaction, 'done'), '');
  }
}

export async function moveFile({ path, destination, journal, recordId, context, beforeDetach, afterDetach, commit }) {
  const expected = await readFile(path);
  const transaction = join(journal, randomUUID());
  await mkdir(transaction);
  await durableFile(join(transaction, 'expected'), expected);
  await saveJson(join(transaction, 'intent.json'), { path, destination, recordId, ...(context && { context }) });
  await beforeDetach?.(path);
  await rename(path, join(transaction, 'previous'));
  await afterDetach?.(path);
  if (!await finishMove(transaction, { path, destination }, commit)) {
    throw new Error('A file already occupies that destination');
  }
}

async function finishMove(transaction, { path, destination }, commit, resume = false) {
  const previous = join(transaction, 'previous');
  const bytes = await readOptional(previous);
  if (!bytes) {
    await durableFile(join(transaction, 'done'), '');
    return false;
  }
  let moved = false;
  const localStage = contextStage(transaction, destination);
  const legacyStage = join(transaction, 'move-next');
  const staged = resume && await readOptional(legacyStage) ? legacyStage : localStage;
  if (resume) {
    const target = await lstat(destination).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (target?.isFile() && await readOptional(staged)) {
      const published = await lstat(staged);
      moved = target.dev === published.dev && target.ino === published.ino;
    }
  } else {
    await durableFile(staged, bytes);
    moved = await linkIfAbsent(staged, destination);
  }
  if (moved) await commit();
  else {
    const restore = join(transaction, 'restore-' + randomUUID());
    await durableFile(restore, bytes);
    await linkIfAbsent(restore, path);
  }
  await durableFile(join(transaction, 'done'), '');
  if (staged === localStage) await unlink(staged).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  return moved;
}

function contextStage(transaction, destination) {
  return join(dirname(destination), '.workspace-move-' + basename(transaction) + '.tmp');
}

export async function recoverMoves(journal, resolveMove) {
  for (const entry of await readdir(journal, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const transaction = join(journal, entry.name);
    if (await readOptional(join(transaction, 'done'))) continue;
    const raw = await readOptional(join(transaction, 'intent.json'));
    if (!raw) continue;
    const intent = JSON.parse(raw);
    if (intent.destination) {
      const commit = await resolveMove(intent);
      await finishMove(transaction, intent, commit, true);
    }
  }
}

export async function listRecoveries(journal) {
  const results = [];
  for (const entry of await readdir(journal, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const transaction = join(journal, entry.name);
    const previous = await readOptional(join(transaction, 'previous'));
    if (!previous) continue;
    const expected = await readFile(join(transaction, 'expected'));
    if (!expected.equals(previous)) {
      const { recordId } = JSON.parse(await readFile(join(transaction, 'intent.json'), 'utf8'));
      results.push({ id: entry.name, recordId, bytes: previous });
    }
  }
  return results;
}
