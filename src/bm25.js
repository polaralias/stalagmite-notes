import { readFrontmatter } from './note-properties.js';

const tokenize = text => String(text ?? '').normalize('NFKD').toLowerCase()
  .replace(/\p{M}/gu, '').match(/[\p{L}\p{N}]+/gu) ?? [];

export function searchDocument(record, markdown = '') {
  let title = record.title;
  let metadata = [];
  try {
    if (/^\uFEFF?---\r?\n/.test(markdown)) {
      const { match, document } = readFrontmatter(markdown);
      const name = document.get('title');
      if (typeof name === 'string' && name.trim()) title = name;
      metadata = ['description', 'project', 'tags'].flatMap(key => {
        const node = document.get(key, true);
        return node?.items?.map(item => item?.value) ?? [node?.value];
      });
      markdown = markdown.slice(match[0].length);
    }
  } catch {
    // Malformed YAML stays searchable as text.
  }
  const counts = new Map();
  let length = 0;
  for (const [text, weight] of [[title, 3], [record.folder, 1], ...metadata.map(value => [value, 1]), [markdown, 1]]) {
    for (const term of tokenize(text)) {
      counts.set(term, (counts.get(term) ?? 0) + weight);
      length += weight;
    }
  }
  return { id: record.id, title, counts, length };
}

export function rankSearch(documents, query) {
  const tokens = tokenize(query);
  if (!tokens.length || !documents.length) return [];
  const final = tokens.at(-1);
  const terms = [...new Set(tokens.slice(0, -1))].map(text => ({ text, exact: true }));
  if (!terms.some(term => term.text === final)) terms.push({ text: final, exact: false });
  const total = documents.length;
  const averageLength = documents.reduce((sum, doc) => sum + doc.length, 0) / total || 1;
  const frequencies = terms.map(({ text, exact }) => {
    const matches = new Map();
    for (const doc of documents) {
      const exactCount = doc.counts.get(text) ?? 0;
      let frequency = exactCount;
      if (!exact && text.length >= 2 && !exactCount) {
        for (const [term, count] of doc.counts) {
          if (term.startsWith(text)) frequency += count * 0.5;
        }
      }
      if (frequency) matches.set(doc.id, frequency);
    }
    return { matches, weight: Math.log1p((total - matches.size + 0.5) / (matches.size + 0.5)) };
  });
  const k1 = 1.2;
  const b = 0.75;
  return documents.filter(doc => frequencies.every(term => term.matches.has(doc.id))).map(doc => {
    const normalization = k1 * (1 - b + b * doc.length / averageLength);
    const score = frequencies.reduce((sum, { matches, weight }) => {
      const count = matches.get(doc.id);
      return sum + weight * count * (k1 + 1) / (count + normalization);
    }, 0);
    return { id: doc.id, title: doc.title, score };
  }).sort((a, b) => b.score - a.score || a.title.localeCompare(b.title, 'en') || a.id.localeCompare(b.id));
}
