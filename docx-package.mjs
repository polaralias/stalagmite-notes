import { once } from 'node:events';
import { promisify } from 'node:util';
import yauzl from 'yauzl';
import yazl from 'yazl';
import { SaxesParser } from 'saxes';

const openZip = promisify(yauzl.fromBuffer);
const maxExpanded = 96 * 1024 * 1024;
const maxXml = 8 * 1024 * 1024;
const mediaPath = /^word\/media\/[^/]+$/;
const manifest = '[Content_Types].xml';
const contentTypesNamespace = 'http://schemas.openxmlformats.org/package/2006/content-types';

export function imageType(bytes) {
  const signature = bytes.subarray(0, 12).toString('hex');
  if (signature.startsWith('89504e470d0a1a0a')) return ['png', 'image/png'];
  if (signature.startsWith('ffd8ff')) return ['jpg', 'image/jpeg'];
  if (/^474946383[79]61/.test(signature)) return ['gif', 'image/gif'];
  if (/^52494646[0-9a-f]{8}57454250/.test(signature)) return ['webp', 'image/webp'];
  if (/^(49492a00|4d4d002a)/.test(signature)) return ['tiff', 'image/tiff'];
  if (signature.startsWith('424d') && bytes.length >= 26 &&
    bytes.readUInt32LE(2) <= bytes.length && bytes.readUInt32LE(10) >= 14) return ['bmp', 'image/bmp'];
}

async function readPackage(bytes, signal) {
  const zip = await openZip(bytes, { lazyEntries: true, autoClose: false, strictFileNames: true });
  const entries = new Map();
  const names = new Set();
  let size = 0;
  try {
    if (zip.entryCount > 2048) throw new Error('The DOCX contains too many package parts');
    for (let index = 0; index < zip.entryCount; index++) {
      signal?.throwIfAborted();
      const ready = once(zip, 'entry');
      zip.readEntry();
      const [entry] = await ready;
      if (entry.fileName.endsWith('/')) continue;
      const key = entry.fileName.toLowerCase();
      if (names.has(key)) throw new Error('The DOCX contains duplicate package parts');
      names.add(key);
      size += entry.uncompressedSize;
      if (size > maxExpanded || (/(?:\.xml|\.rels)$/i.test(key) && entry.uncompressedSize > maxXml)) {
        throw new Error('The expanded DOCX exceeds the extraction limit');
      }
      const stream = await promisify(zip.openReadStream.bind(zip))(entry);
      const chunks = [];
      for await (const chunk of stream) {
        signal?.throwIfAborted();
        chunks.push(chunk);
      }
      entries.set(entry.fileName, Buffer.concat(chunks));
    }
  } finally {
    zip.close();
  }
  return entries;
}

function xmlText(bytes) {
  const start = bytes.subarray(0, 2).toString('hex');
  const encoding = ['fffe', '3c00'].includes(start) ? 'utf-16le' :
    ['feff', '003c'].includes(start) ? 'utf-16be' : 'utf-8';
  return new TextDecoder(encoding, { fatal: true }).decode(bytes);
}

function parsePackageXml(bytes, part, openTag = () => {}) {
  const parser = new SaxesParser({ xmlns: true });
  parser.on('doctype', () => { throw new Error('DOCX XML cannot declare a document type'); });
  parser.on('opentag', openTag);
  parser.on('error', () => { throw new Error('Invalid XML in the DOCX ' + part); });
  const xml = xmlText(bytes);
  parser.write(xml).close();
  return xml;
}

function readContentTypes(bytes) {
  const defaults = new Set();
  const overrides = new Set();
  let root;
  const xml = parsePackageXml(bytes, 'content type manifest', tag => {
    root ??= tag;
    if (tag.uri !== contentTypesNamespace) return;
    if (tag.local === 'Default') defaults.add(tag.attributes.Extension?.value.toLowerCase());
    if (tag.local === 'Override') overrides.add(tag.attributes.PartName?.value.toLowerCase());
  });
  if (root?.uri !== contentTypesNamespace || root.local !== 'Types') throw new Error('Invalid DOCX content type manifest');
  return { xml, rootName: root.name, defaults, overrides };
}

const attribute = value => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');

async function repack(entries) {
  const zip = new yazl.ZipFile();
  for (const [name, bytes] of entries) zip.addBuffer(bytes, name);
  zip.end();
  const chunks = [];
  for await (const chunk of zip.outputStream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

function mainImageOrder(entries) {
  const relationshipIds = [];
  parsePackageXml(entries.get('word/document.xml'), 'main document', tag => {
    if (tag.local !== 'blip' && tag.local !== 'imagedata') return;
    const relationship = Object.values(tag.attributes).find(field =>
      ['embed', 'id'].includes(field.local) && field.uri.endsWith('/relationships'));
    if (relationship) relationshipIds.push(relationship.value);
  });
  const relations = entries.get('word/_rels/document.xml.rels');
  if (!relations) return [];
  const targets = new Map();
  parsePackageXml(relations, 'document relationship table', tag => {
    const field = key => tag.attributes[key]?.value;
    if (tag.local !== 'Relationship' || field('TargetMode') === 'External' || !field('Type')?.endsWith('/image')) return;
    try {
      const target = new URL(field('Target'), 'https://docx.invalid/word/document.xml');
      if (target.origin === 'https://docx.invalid' && !target.search && !target.hash) {
        const name = decodeURIComponent(target.pathname.slice(1));
        if (mediaPath.test(name) && entries.has(name)) targets.set(field('Id'), name);
      }
    } catch { /* The original package parser will report malformed references. */ }
  });
  return relationshipIds.map(id => targets.get(id)).filter(Boolean);
}

export async function inspectDocx(bytes, signal) {
  const entries = await readPackage(bytes, signal);
  if (!entries.has(manifest) || !entries.has('word/document.xml')) throw new Error('The file is missing required DOCX parts');
  const { xml, rootName, defaults, overrides } = readContentTypes(entries.get(manifest));
  const media = new Set([...mainImageOrder(entries), ...[...entries.keys()].filter(name => mediaPath.test(name))]);
  const images = [];
  const missing = [];
  for (const name of media) {
    const data = entries.get(name);
    const type = imageType(data);
    if (!type) continue;
    const [extension, mime] = type;
    if (images.length >= 100) throw new Error('The DOCX contains too many embedded images');
    images.push({ bytes: data, extension, mime });
    const declaredExtension = /\.([^.\/]+)$/.exec(name)?.[1].toLowerCase();
    if (!overrides.has('/' + name.toLowerCase()) && !defaults.has(declaredExtension)) {
      missing.push({ name, mime });
    }
  }
  if (!missing.length) return { bytes, images };
  const prefix = rootName.includes(':') ? rootName.split(':')[0] + ':' : '';
  const additions = missing.map(({ name, mime }) =>
    `<${prefix}Override PartName="/${attribute(name)}" ContentType="${mime}"/>`).join('');
  const end = xml.lastIndexOf('</' + rootName);
  if (end < 0) throw new Error('Invalid DOCX content type manifest');
  const repaired = xml.slice(0, end) + additions + xml.slice(end);
  entries.set(manifest, Buffer.from(repaired.replace(/^(<\?xml\s+[^?]*?encoding\s*=\s*)["'][^"']+["']/i, '$1"UTF-8"')));
  return { bytes: await repack(entries), images };
}
