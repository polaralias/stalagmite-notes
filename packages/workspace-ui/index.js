import './workspace.css';

export function mountReaderShell(container, { title, source, navigation, current }) {
  container.innerHTML = `
    <div class="workspace">
      <nav class="rail" aria-label="Workspace"></nav>
      <main>
        <header class="heading">
          <h1></h1>
          <span data-save-status role="status"></span>
        </header>
        <nav data-notes aria-label="Knowledge notes" hidden></nav>
        <div class="reader">
          <article>
            <pre data-before></pre>
            <div class="toolbar" role="toolbar" aria-label="Paragraph formatting">
              <button type="button" data-format="bold" aria-pressed="false">Bold</button>
              <button type="button" data-format="italic" aria-pressed="false">Italic</button>
              <button type="button" data-format="undo">Undo</button>
              <button type="button" data-format="save">Save</button>
              <button type="button" data-source-mode aria-pressed="false">Markdown</button>
            </div>
            <div data-editor></div>
            <textarea data-markdown aria-label="Full Markdown source" hidden></textarea>
            <pre data-after></pre>
          </article>
          <aside class="evidence" aria-labelledby="sources">
            <h2 id="sources">Sources</h2>
            <p data-source></p>
            <ul data-links hidden></ul>
            <select data-original-picker aria-label="Raw original" hidden></select>
            <button data-open-source type="button" hidden>Open original</button>
            <span data-raw-status role="status"></span>
            <div data-original></div>
          </aside>
        </div>
      </main>
    </div>`;
  const find = selector => container.querySelector(selector);
  const rail = find('.rail');
  for (const item of navigation) {
    const link = document.createElement('a');
    link.href = item.href;
    link.textContent = item.label;
    if (item.id === current) link.setAttribute('aria-current', 'page');
    rail.append(link);
  }
  find('h1').textContent = title;
  find('[data-source]').textContent = source;
  return find;
}
