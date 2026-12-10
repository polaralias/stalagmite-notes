import { change, clone, getHeads, merge, splice, view } from '@automerge/automerge';
import { decodeHeads, encodeHeads } from '@automerge/automerge-repo';
import { diffChars, diffLines } from 'diff';

// Anchor edits to unchanged lines before looking for smaller changes.
// An unconstrained whole-document character diff can match repeated
// letters across separate paragraphs and turn disjoint edits into overlaps.
export function applyMarkdownEdit(document, before, after) {
  let position = 0;
  let removed = '';
  let added = '';

  function applyHunk() {
    if (!removed && !added) return;
    const edits = diffChars(removed, added, { maxEditLength: 2048 });
    if (!edits) {
      splice(document, ['content'], position, removed.length, added);
      position += added.length;
    } else {
      for (const edit of edits) {
        if (edit.removed) {
          splice(document, ['content'], position, edit.value.length, '');
        } else {
          if (edit.added) splice(document, ['content'], position, 0, edit.value);
          position += edit.value.length;
        }
      }
    }
    removed = '';
    added = '';
  }

  const lines = diffLines(before, after, { maxEditLength: 2048 });
  if (!lines) {
    splice(document, ['content'], 0, before.length, after);
    return;
  }
  for (const line of lines) {
    if (line.removed) removed += line.value;
    else if (line.added) added += line.value;
    else {
      applyHunk();
      position += line.value.length;
    }
  }
  applyHunk();
}

// Materialize a separate branch at the exact revision the writer saw.
// Check the branch contents before merging them into the live document.
export function mergeMarkdownEdit(handle, heads, before, after, recordImport, message) {
  let branchHeads;
  handle.update(current => {
    const revisions = decodeHeads(heads);
    const currentHeads = getHeads(current);
    const atCurrent = currentHeads.length === revisions.length && currentHeads.every(head => revisions.includes(head));
    const baseline = atCurrent ? current : view(current, revisions);
    if (baseline.content !== before) throw new Error('The Markdown edit base is unavailable');
    const branch = change(atCurrent ? current : clone(baseline), message ? { message } : {}, document => {
      applyMarkdownEdit(document, before, after);
      recordImport?.(document);
    });
    if (branch.content !== after) throw new Error('The Markdown patch could not be applied without changing other text');
    branchHeads = encodeHeads(getHeads(branch));
    return atCurrent ? branch : merge(current, branch);
  });
  return branchHeads;
}
