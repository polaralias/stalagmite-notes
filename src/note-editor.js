import { Editor, Extension, Node } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { Markdown } from '@tiptap/markdown';
import { TableKit } from '@tiptap/extension-table';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import Image from '@tiptap/extension-image';
import { EditorState } from '@tiptap/pm/state';
import { marked } from 'marked';
import { imagePath } from './render-note.js';

const VaultImage = Image.extend({
  addOptions() {
    return { ...this.parent(), noteId: () => undefined };
  },
  renderHTML({ HTMLAttributes }) {
    if (imagePath.test(HTMLAttributes.src)) {
      const note = this.options.noteId();
      const src = HTMLAttributes.src + (note ? '?note=' + encodeURIComponent(note) : '');
      return ['img', { ...HTMLAttributes, src }];
    }
    return ['span', { class: 'unavailable-image' }, HTMLAttributes.alt || 'Image unavailable'];
  }
});

const editableNodes = [
  'paragraph', 'heading', 'blockquote', 'bulletList', 'orderedList',
  'taskList', 'codeBlock', 'horizontalRule', 'table', 'preservedSource'
];
const SourceKey = Extension.create({
  name: 'sourceKey',
  addGlobalAttributes() {
    return [{
      types: editableNodes,
      attributes: { sourceKey: { default: null, rendered: false } }
    }];
  }
});
const PreservedSource = Node.create({
  name: 'preservedSource',
  group: 'block',
  atom: true,
  addAttributes() { return { raw: { default: '', rendered: false } }; },
  renderHTML({ node }) { return ['pre', { class: 'preserved-source' }, node.attrs.raw.trimEnd()]; }
});

function originalOffsets(original) {
  const offsets = [0];
  let normal = '';
  for (let index = 0; index < original.length; index++) {
    const character = original[index];
    if (character === '\r' && original[index + 1] === '\n') index++;
    normal += character === '\r' ? '\n' : character;
    offsets.push(index + 1);
  }
  return { normal, offsets };
}

function sourceParts(body) {
  const { normal, offsets } = originalOffsets(body);
  const pieces = [];
  let cursor = 0;
  for (const token of marked.lexer(normal)) {
    if (!token.raw) continue;
    const start = normal.indexOf(token.raw, cursor);
    if (start < 0) return [{ type: 'opaque', raw: body }];
    if (start > cursor) pieces.push({ type: 'opaque', raw: body.slice(offsets[cursor], offsets[start]) });
    cursor = start + token.raw.length;
    pieces.push({ type: token.type, raw: body.slice(offsets[start], offsets[cursor]) });
  }
  if (cursor < normal.length) pieces.push({ type: 'opaque', raw: body.slice(offsets[cursor]) });
  return pieces;
}

export function createNoteEditor(element, onUpdate, onTransaction, noteId) {
  const editor = new Editor({
    element,
    extensions: [
      StarterKit.configure({ link: { openOnClick: false } }), Markdown, TableKit,
      TaskList, TaskItem.configure({ nested: true }), VaultImage.configure({ inline: true, noteId }), SourceKey, PreservedSource
    ],
    editorProps: { attributes: { 'aria-label': 'Visual Markdown editor', role: 'textbox', 'aria-multiline': 'true' } },
    onUpdate, onTransaction
  });
  let frontmatter = '';
  let newline = '\n';
  let original = '';
  let trailing = '';
  let prior = new Map();

  function load(markdown, { resetUndo = false } = {}) {
    original = markdown;
    frontmatter = /^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(markdown)?.[0] ?? '';
    newline = markdown.includes('\r\n') ? '\r\n' : '\n';
    let gap = '';
    prior = new Map();
    const nodes = [];
    for (const piece of sourceParts(markdown.slice(frontmatter.length))) {
      if (!piece.raw.trim()) {
        gap += piece.raw;
        continue;
      }
      let parsed;
      if (piece.type !== 'opaque' && piece.type !== 'html' && !/<[^>]*>|\[\[|\]\[[^\]]*\]/.test(piece.raw)) {
        try {
          parsed = editor.markdown.parse(piece.raw.trimEnd()).content?.filter(node =>
            node.type !== 'paragraph' || node.content?.length)
            .map(node => node.type === 'image' ? { type: 'paragraph', content: [node] } : node);
        } catch { /* Keep the original source. */ }
      }
      const node = parsed?.length === 1 && editableNodes.includes(parsed[0].type)
        ? parsed[0] : { type: 'preservedSource', attrs: { raw: piece.raw } };
      const key = String(nodes.length);
      nodes.push({ ...node, attrs: { ...node.attrs, sourceKey: key } });
      prior.set(key, { raw: piece.raw, gap });
      gap = '';
    }
    trailing = gap;
    editor.chain().command(({ tr }) => {
      tr.setMeta('addToHistory', false);
      return true;
    }).setContent({ type: 'doc', content: nodes.length ? nodes : [{ type: 'paragraph' }] }, { emitUpdate: false }).run();
    if (resetUndo) {
      const { doc, plugins } = editor.state;
      editor.view.updateState(EditorState.create({ doc, plugins }));
    }
    editor.state.doc.forEach(node => {
      const entry = prior.get(node.attrs.sourceKey);
      if (entry) entry.node = node;
    });
  }

  function serialize() {
    if (prior.size === 0 && editor.isEmpty) return original;
    const used = new Set();
    let body = '';
    let lastKey;
    editor.state.doc.forEach(node => {
      const key = node.attrs.sourceKey;
      const entry = used.has(key) ? undefined : prior.get(key);
      if (entry) used.add(key);
      if (!entry && node.type.name === 'paragraph' && !node.content.size) return;
      const gap = entry?.gap ?? '';
      const adjacent = entry && lastKey !== undefined && Number(key) === Number(lastKey) + 1;
      if (body && !adjacent && !/(?:\r?\n){2}$/.test(body + gap)) {
        const ending = /(?:\r?\n)$/.test(body + gap) ? newline : newline.repeat(2);
        body += gap + ending;
      } else {
        body += gap;
      }
      lastKey = entry ? key : undefined;
      if (entry?.node?.eq(node)) {
        body += entry.raw;
      } else if (node.type.name === 'preservedSource') {
        body += node.attrs.raw;
      } else {
        const rendered = editor.markdown.serialize({ type: 'doc', content: [node.toJSON()] }).replace(/\n+$/, '');
        const ending = entry?.raw.match(/(?:\r?\n)+$/)?.[0] || '';
        body += rendered.replace(/\n/g, newline) + ending;
      }
    });
    if (body && frontmatter && !trailing && !original.endsWith(newline) && original === frontmatter) {
      return frontmatter + newline + body;
    }
    return frontmatter + body + trailing;
  }

  return { editor, load, serialize };
}
