import { isMap, isSeq, parseDocument } from 'yaml';

const frontmatter = /^(\uFEFF?---\r?\n)([\s\S]*?)(^---(?:\r?\n|$))/m;
export const propertyFields = [
  ['project', 'Project', 'text'],
  ['status', 'Status', 'text'],
  ['follow-up', 'Follow-up date', 'date'],
  ['price', 'Price', 'number'],
  ['currency', 'Currency', 'text'],
  ['priority', 'Priority', 'select'],
  ['tags', 'Tags', 'text']
];
export const priorities = ['High', 'Medium', 'Low'];

export function tagKey(tag) {
  return tag.trim().toLowerCase();
}

function parseTags(value) {
  const tags = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];
  return [...new Map(tags.filter(tag => typeof tag === 'string' && tag.trim())
    .map(tag => [tagKey(tag), tag.trim()])).values()];
}

function readTags(document) {
  const node = document.get('tags', true);
  return parseTags(isSeq(node) ? node.items.map(item => item?.value) : node?.value);
}

function readPriority(value) {
  return priorities.find(priority => priority.toLowerCase() === String(value ?? '').trim().toLowerCase()) ?? '';
}

export function readFrontmatter(markdown) {
  const match = frontmatter.exec(markdown);
  const opening = /^\uFEFF?---\r?\n/.test(markdown);
  if (opening && (!match || match.index !== 0)) throw new Error('Close the YAML frontmatter before editing properties.');
  if (match?.index !== 0) return { document: parseDocument('{}') };
  const document = parseDocument(match[2]);
  if (document.errors.length || (document.contents && !isMap(document.contents))) {
    throw new Error('Fix the YAML frontmatter before editing properties.');
  }
  if (!document.contents) document.contents = document.createNode({});
  return { match, document };
}

export function noteProperties(markdown) {
  try {
    const { document } = readFrontmatter(markdown);
    return Object.fromEntries(propertyFields.map(([key]) => {
      const value = document.get(key);
      if (key === 'tags') return [key, readTags(document)];
      if (key === 'priority') return [key, readPriority(value)];
      return [key, typeof value === 'string' || typeof value === 'number' ? value : ''];
    }));
  } catch {
    return {};
  }
}

export function updatePropertyFields(document, values) {
  let changed = false;
  for (const [key, , type] of propertyFields) {
    if (values[key] === undefined) continue;
    const text = values[key].trim();
    if (key === 'tags') {
      const tags = parseTags(text);
      if (tags.length && JSON.stringify(tags) !== JSON.stringify(readTags(document))) {
        document.set(key, tags);
        changed = true;
      } else if (!tags.length && document.delete(key)) {
        changed = true;
      }
      continue;
    }
    if (key === 'priority' && text && !priorities.includes(text)) throw new Error('Choose a valid priority.');
    const value = type === 'number' && text ? Number(text) : key === 'currency' ? text.toUpperCase() : text;
    if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('Enter a valid price.');
    if (text && document.get(key) !== value) {
      document.set(key, value);
      changed = true;
    } else if (!text && document.delete(key)) {
      changed = true;
    }
  }
  return changed;
}

export function writeFrontmatter(markdown, { match, document }) {
  const newline = markdown.includes('\r\n') ? '\r\n' : '\n';
  const yaml = document.toString().replaceAll('\n', newline);
  if (match) return match[1] + yaml + match[3] + markdown.slice(match[0].length);
  const bom = markdown.startsWith('\uFEFF') ? '\uFEFF' : '';
  return bom + '---' + newline + yaml + '---' + newline + newline + markdown.slice(bom.length);
}

export function editProperties(markdown, values) {
  const frontmatter = readFrontmatter(markdown);
  return updatePropertyFields(frontmatter.document, values) ? writeFrontmatter(markdown, frontmatter) : markdown;
}
