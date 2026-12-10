import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { escapeHtml, imagePath, renderNote } from './src/render-note.js';
import { readNoteIdentity } from './src/split-note-frontmatter.js';

const run = promisify(execFile);
const mime = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pdf: 'application/pdf'
};

export async function exportNote({ record, markdown }, format, loadImage) {
  const cwd = await mkdtemp(join(tmpdir(), 'stalagmite-export-'));
  try {
    let size = 0;
    const staged = new Map();
    let queue = Promise.resolve();
    const body = await renderNote(markdown, async href => {
      const match = imagePath.exec(href);
      if (!match) return;
      if (!staged.has(href)) {
        const task = queue.then(async () => {
          let image;
          try { image = await loadImage(match[1], Number(match[2])); }
          catch (error) { if (error.message !== 'Record not found') throw error; }
          if (!image) return;
          size += image.bytes.length;
          if (size > 64 * 1024 * 1024) throw new Error('Note images exceed the export limit');
          const name = match[1] + '-' + match[2] + image.extension;
          await writeFile(join(cwd, name), image.bytes);
          return name;
        });
        staged.set(href, task);
        queue = task;
      }
      return staged.get(href);
    });
    const name = readNoteIdentity(markdown).title || record.title;
    const title = escapeHtml(name);
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
      <style>body{font-family:sans-serif;line-height:1.5}img{max-width:100%;max-height:20cm}
      pre{white-space:pre-wrap}td,th{border:1px solid #ccc;padding:5px}table{border-collapse:collapse}</style>
      </head><body><h1>${title}</h1>${body}</body></html>`;
    await writeFile(join(cwd, 'note.html'), html);
    const filename = 'note.' + format;
    const options = { cwd, windowsHide: true, maxBuffer: 1024 * 1024, timeout: 60_000 };
    try {
      if (format === 'docx') await run('pandoc', ['--from=html', '--to=docx', 'note.html', '-o', filename], options);
      else await run('weasyprint', ['note.html', filename], options);
    } catch (error) {
      if (error.code === 'ENOENT') throw new Error('This server does not have the ' + format.toUpperCase() + ' exporter installed');
      throw new Error('The note could not be exported as ' + format.toUpperCase());
    }
    const file = join(cwd, filename);
    if ((await stat(file)).size > 80 * 1024 * 1024) throw new Error('The exported file exceeds the download limit');
    return { bytes: await readFile(file), mime: mime[format], name: name.slice(0, 180).toWellFormed() + '.' + format };
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
