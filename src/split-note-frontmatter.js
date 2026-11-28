import { isMap, isScalar, isSeq } from 'yaml';
import { readFrontmatter, tagKey, updatePropertyFields, writeFrontmatter } from './note-properties.js';

const conceptFields = ['type', 'title', 'description'];

export function readNoteIdentity(markdown) {
  try {
    const { document } = readFrontmatter(markdown);
    const title = document.get('title');
    const description = document.get('description');
    return {
      title: typeof title === 'string' ? title : undefined,
      description: typeof description === 'string' ? description : undefined,
      pinned: document.get('pinned') === true
    };
  } catch { return {}; }
}

export function editNoteFrontmatter(markdown, name, values = {}) {
  const frontmatter = readFrontmatter(markdown);
  const { document } = frontmatter;
  let changed = false;
  const properties = document.get('properties', true);
  if (isMap(properties)) {
    for (const key of ['priority', 'tags']) {
      const node = properties.get(key, true);
      if (!isScalar(node) && !(key === 'tags' && isSeq(node))) continue;
      if (!document.has(key)) document.set(key, node);
      properties.delete(key);
      changed = true;
    }
    if (!properties.items.length && changed) document.delete('properties');
  }

  const type = document.get('type');
  const title = document.get('title');
  const description = document.get('description');
  const identity = {
    type: typeof type === 'string' && type.trim() ? type : 'Note',
    title: (values.title ?? (typeof title === 'string' ? title : name))?.trim() || 'Untitled',
    description: values.description?.trim() ?? (typeof description === 'string' ? description : '')
  };
  for (const key of conceptFields) {
    if (document.get(key) === identity[key]) continue;
    document.set(key, identity[key]);
    changed = true;
  }
  if (updatePropertyFields(document, values)) changed = true;
  if (values.pinned === true && document.get('pinned') !== true) {
    document.set('pinned', true);
    changed = true;
  } else if (values.pinned === false && document.delete('pinned')) changed = true;
  const tags = document.get('tags', true);
  if (isScalar(tags) && typeof tags.value === 'string') {
    const unique = new Map(tags.value.split(',').map(tag => tag.trim()).filter(Boolean).map(tag => [tagKey(tag), tag]));
    const sequence = document.createNode([...unique.values()]);
    sequence.comment = tags.comment;
    sequence.commentBefore = tags.commentBefore;
    document.set('tags', sequence);
    changed = true;
  } else if (isSeq(tags) && tags.flow) {
    tags.flow = false;
    changed = true;
  }
  const map = document.contents;
  if (map.flow) {
    map.flow = false;
    changed = true;
  }
  if (!changed) return markdown;

  // Keep existing pairs and comments while placing the identity fields first.
  const order = key => {
    const position = conceptFields.indexOf(key?.value);
    return position === -1 ? conceptFields.length : position;
  };
  map.items.sort((a, b) => order(a.key) - order(b.key));
  return writeFrontmatter(markdown, frontmatter);
}
