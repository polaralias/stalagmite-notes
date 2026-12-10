import { Marked } from 'marked';

export const imagePath = /^\/api\/records\/([a-f0-9-]{36})\/images\/([1-9][0-9]?|100)$/;
export const escapeHtml = value => String(value).replace(/[&<>"']/g,
  character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const stripProperties = markdown => markdown.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '');

export function noteImagePaths(markdown) {
  const parser = new Marked();
  const paths = new Set();
  parser.walkTokens(parser.lexer(stripProperties(markdown)), token => {
    if (token.type === 'image' && imagePath.test(token.href)) paths.add(token.href);
  });
  return [...paths];
}

export function renderNote(markdown, resolveImage = href => imagePath.test(href) ? href : undefined) {
  const parser = new Marked({
    async: true,
    async walkTokens(token) {
      if (token.type === 'image') token.resolvedImage = await resolveImage(token.href);
    },
    renderer: {
      html() { return ''; },
      image({ resolvedImage, text }) {
        const alt = escapeHtml(text);
        return resolvedImage ? `<img src="${escapeHtml(resolvedImage)}" alt="${alt}">` : alt;
      },
      link({ href, tokens }) {
        const text = this.parser.parseInline(tokens);
        return /^(?:https?:\/\/|mailto:|#)/i.test(href) ? `<a href="${escapeHtml(href)}">${text}</a>` : text;
      }
    }
  });
  return parser.parse(stripProperties(markdown));
}
