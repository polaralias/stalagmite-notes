import { execFile } from 'node:child_process';
import { lstat, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';
import TurndownService from 'turndown';
import { digest, MAX_DATA_BYTES, MAX_RAW_BYTES } from './vault.mjs';
import { imageType, inspectDocx } from './docx-package.mjs';

const run = promisify(execFile);
const text = new Set(['.txt', '.md', '.markdown', '.csv', '.tsv', '.json', '.log', '.rst']);
const html = new Set(['.html', '.htm', '.xhtml']);
const images = new Set(['.png', '.jpg', '.jpeg', '.tif', '.tiff', '.bmp', '.webp', '.gif']);
const office = new Set(['.doc', '.docx', '.ppt', '.pptx', '.xls', '.xlsx', '.ods', '.odt', '.odp',
  '.rtf', '.pdf', '.epub', '.eml', '.msg', '.xml', '.pages', '.numbers', '.key']);
const htmlToMarkdown = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced' });
htmlToMarkdown.remove(['script', 'style', 'iframe', 'object', 'img', 'video', 'audio']);
const utf8 = new TextDecoder('utf-8', { fatal: true });
const utf16 = new TextDecoder('utf-16le', { fatal: true });

function asText(bytes) {
  return bytes[0] === 255 && bytes[1] === 254 ? utf16.decode(bytes) : utf8.decode(bytes);
}

export function documentExtractor({ tikaJar, ocrLanguage = 'eng' } = {}) {
  if (!/^[a-z0-9_]+(?:\+[a-z0-9_]+)*$/i.test(ocrLanguage)) throw new Error('Invalid OCR language');
  return async ({ bytes, extension, inspected = false }, signal) => {
    const type = extension.toLowerCase();
    if (text.has(type)) return asText(bytes).trim();
    if (html.has(type)) return htmlToMarkdown.turndown(asText(bytes)).trim();
    if (!office.has(type) && !images.has(type)) throw new Error('This file format has no configured parser');
    const scratch = await mkdtemp(join(tmpdir(), 'vault-intake-'));
    const source = join(scratch, 'source' + type);
    const command = async (file, args) => (await run(file, args, {
      cwd: scratch, timeout: 30_000, maxBuffer: MAX_DATA_BYTES - 4096,
      windowsHide: true, signal
    })).stdout.trim();
    const ocr = path => command('tesseract', [path, 'stdout', '-l', ocrLanguage]);
    try {
      if (type === '.docx' && !inspected) bytes = (await inspectDocx(bytes, signal)).bytes;
      await writeFile(source, bytes, { mode: 0o600 });
      if (images.has(type)) return await ocr(source);
      if (type === '.pdf') {
        const embedded = await command('pdftotext', ['-layout', source, '-']);
        if (embedded.trim()) return embedded;
        const prefix = join(scratch, 'page');
        const info = await command('pdfinfo', [source]);
        const count = Number(/^Pages:\s+(\d+)$/m.exec(info)?.[1]);
        if (!count || count > 20) throw new Error('Scanned PDFs must contain at most 20 pages');
        await command('pdftoppm', ['-f', '1', '-l', String(count), '-r', '160', '-png', source, prefix]);
        const pages = (await readdir(scratch)).filter(name => /^page-\d+\.png$/.test(name))
          .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
        const output = [];
        for (const page of pages) output.push(await ocr(join(scratch, page)));
        return output.filter(Boolean).join('\n\n');
      }
      if (!tikaJar) throw new Error('Apache Tika is not configured');
      return await command('java', ['-Xmx384m', '-Djava.io.tmpdir=' + scratch, '-jar', tikaJar, '-t', source]);
    } catch (error) {
      if (error.code === 'ENOENT') throw new Error('A required document parser is missing');
      if (error.code || error.killed) throw new Error(type === '.docx'
        ? 'The DOCX parser could not read the Word package. Check its format or save a fresh copy in Word.'
        : 'The document parser could not read this file within its limits');
      throw error;
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  };
}

export function startIntake(vault, owner, extractor, { interval = 1000, discoverFiles = true } = {}) {
  const observations = new Map();
  const abort = new AbortController();
  let pending;

  async function discover() {
    const known = new Set(vault.sourceFiles());
    const directory = vault.directories.raw;
    const seen = new Set();
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const { name } = entry;
      if (!entry.isFile() || known.has(name) || /^\.|\.tmp$|^[a-f0-9-]{36}\.bin$/i.test(name)) continue;
      seen.add(name);
      try {
        const path = join(directory, name);
        const stat = await lstat(path);
        if (!stat.isFile() || !stat.size || stat.size > MAX_RAW_BYTES) continue;
        const signature = stat.size + ':' + stat.mtimeMs;
        const stable = observations.get(name) === signature;
        observations.set(name, signature);
        if (!stable) continue;
        const bytes = await readFile(path);
        const after = await lstat(path);
        if (after.size !== stat.size || after.mtimeMs !== stat.mtimeMs) continue;
        await vault.deposit('raw', { requestId: 'drop-' + digest(name), name, bytes, adoptFile: name, extract: true }, owner);
        observations.delete(name);
      } catch {
        // An incomplete copy remains eligible for the next pass.
      }
    }
    for (const name of observations.keys()) if (!seen.has(name)) observations.delete(name);
  }

  async function processOne() {
    if (discoverFiles) await discover();
    if (abort.signal.aborted) return;
    const source = vault.list('raw').find(record => record.intake?.status === 'queued');
    if (!source) return;
    try {
      const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(120_000)]);
      const original = await vault.bytes(source.id);
      const type = imageType(original.bytes);
      let item = original;
      if (original.extension.toLowerCase() === '.docx') {
        const { bytes, images } = await inspectDocx(original.bytes, signal);
        await vault.saveSourceImages(source.id, images);
        item = { ...original, bytes, inspected: true };
      } else if (type) {
        const [extension, mime] = type;
        await vault.saveSourceImages(source.id, [{ extension, mime }]);
        item = { ...original, extension: '.' + extension };
      }
      let markdown = await extractor(item, signal);
      if (!type) {
        const images = vault.sourceImages(source.id);
        if (images.length) markdown = [markdown, ...images.map(image => `![${image.title}](${image.path})`)]
          .filter(Boolean).join('\n\n');
      }
      if (!markdown.trim()) throw new Error('No text could be extracted');
      const data = await vault.deposit('input', {
        requestId: 'intake-' + source.id, title: (source.title.slice(0, 165) + ' extraction'),
        markdown, sourceIds: [source.id], ...(type && { imageOrigin: { sourceId: source.id, image: 1 } })
      }, vault.recordOwner(source.id));
      await vault.updateIntake(source.id, { status: 'complete', dataId: data.id });
    } catch (error) {
      if (!abort.signal.aborted) await vault.updateIntake(source.id, { status: 'failed', error: error.message });
    }
  }
  function tick() {
    if (!pending && !abort.signal.aborted) pending = processOne().catch(() => {})
      .finally(() => { pending = undefined; });
    return pending;
  }
  const timer = setInterval(tick, interval);
  tick();
  return { tick, async close() { clearInterval(timer); abort.abort(); await pending; } };
}
