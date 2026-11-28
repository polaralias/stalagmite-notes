import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const directory = fileURLToPath(new URL('.', import.meta.url));
const destination = process.argv[2] ? resolve(process.argv[2]) :
  resolve(directory, '../../local-docs/Notes app - Split polished.html');
const [html, css, bundle] = await Promise.all([
  readFile(resolve(directory, '../../src/split-shell.html'), 'utf8'),
  readFile(resolve(directory, '../../src/split-shell.css'), 'utf8'),
  build({
    configFile: false,
    logLevel: 'warn',
    build: {
      write: false,
      lib: { entry: resolve(directory, 'split.js'), name: 'SplitNotes', formats: ['iife'] },
      minify: true
    }
  })
]);
const chunk = [bundle].flat().flatMap(result => result.output)
  .find(item => item.type === 'chunk' && item.isEntry);
if (!chunk) throw new Error('Could not bundle the prototype');
const standalone = html
  .replace('<link rel="stylesheet" href="./split-shell.css">', () => '<style>\n' + css + '\n</style>')
  .replace('<script type="module" src="../prototypes/split/split.js"></script>', () =>
    '<script>\n' + chunk.code.replace(/<\/script/gi, '<\\/script') + '\n</script>');
await mkdir(dirname(destination), { recursive: true });
await writeFile(destination, standalone);
console.log(destination);
