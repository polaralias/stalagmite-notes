const fs = require('node:fs/promises');
const path = require('node:path');

const writeFile = fs.writeFile;
const target = process.env.SPIKE_RACE_FILE;
let injected = false;

// Instrument a stock CLI process without changing its package. At the exact
// point where the target is about to be overwritten, an independent writer
// publishes a different version using temp-file replacement.
fs.writeFile = async function (file, bytes, ...options) {
  if (!injected && target && typeof file === 'string' &&
      path.basename(file) === path.basename(target) &&
      Buffer.from(bytes).includes('Race Browser paragraph.') &&
      await fs.realpath(file) === await fs.realpath(target)) {
    injected = true;
    const temp = target + '.codex-save';
    const before = await fs.readFile(target, 'utf8');
    await writeFile(temp, before + '\nLate direct writer.\n');
    await fs.rename(temp, target);
    process.stdout.write('SPIKE_LATE_WRITE_COMPLETED\n');
  }
  return writeFile(file, bytes, ...options);
};
