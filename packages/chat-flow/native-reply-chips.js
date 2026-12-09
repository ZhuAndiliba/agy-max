// Reply suggestion chips: the replySuggestions rule makes the model end its final message with
// [next-button:…] markers; hide that line in the reply and show up to 5 chips above the composer.
(() => {
  globalThis.__agyReplyChips?.dispose?.();
  const MAX = 5;
  const TOKEN = '[next-button:';
  const MARK = /\[next-button:([^\]\n]+)\]/g;
  const STRIP = /[ \t]*\[next-button:[^\]\n]*\]?/g; // also eats a half-streamed marker
  const HIDE = 'data-agy-reply-marks';
  const REPLY = '[data-testid="agent-response"]'; // the whole reply: 2.38 no longer tags the answer text itself
  const CSS = `[${HIDE}]{display:none!important}
.agy-reply-chips{display:flex;flex-wrap:wrap;gap:6px;margin:0 2px 8px}
.agy-reply-chips>button{max-width:100%;padding:4px 12px;border-radius:999px;border:1px solid var(--border);background:var(--card,var(--background));color:var(--foreground);font:inherit;font-size:12px;line-height:18px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.agy-reply-chips>button:hover{background:color-mix(in srgb,var(--secondary) 45%,var(--card,var(--background)))}`;
  const parsed = new WeakMap(); // reply element -> its last marker line and what it suggested
  let opts = { enabled: false }, bar = null, style = null, observer = null, timer = 0, recheck = 0;

  // Hide the marker line of one reply and remember what it suggested.
  function harvest(el) {
    if (!el.textContent.includes(TOKEN)) return;
    let best = parsed.get(el);
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const blocks = new Set();
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.data.includes(TOKEN) || n.parentElement?.closest('pre,code,.monaco-editor,.monaco-diff-editor,.xterm')) continue;
      const block = n.parentElement?.closest('p,li') || n.parentElement;
      if (block && el.contains(block)) blocks.add(block);
    }
    for (const block of blocks) {
      const marks = [...new Set([...block.textContent.matchAll(MARK)].map(m => m[1].trim()).filter(Boolean))].slice(0, MAX);
      // The last marker line wins over any quoted earlier (e.g. in expanded thinking), even after its text was cut.
      if (marks.length && (!best || best.block === block || !el.contains(best.block) || best.block.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING)) {
        best = { block, marks };
      }
      if (!block.textContent.replace(STRIP, '').trim()) { block.setAttribute(HIDE, ''); continue; }
      // shortcut: markers sharing a paragraph with prose are cut from the text node itself; a marker split across nodes stays visible.
      const inner = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      for (let n = inner.nextNode(); n; n = inner.nextNode()) if (n.data.includes(TOKEN)) n.data = n.data.replace(STRIP, '');
    }
    if (best) parsed.set(el, best);
  }

  function mainComposer() {
    const cards = [...document.querySelectorAll('.surface-composer-card')];
    return cards.find(c => c.querySelector('[data-testid="model-selector-trigger"]')) || cards[0] || null;
  }

  // Chips stay after a pick: users read them as drafting notes and splice several into one message.
  function pick(card, text) {
    const editor = card.querySelector('[contenteditable="true"]');
    if (editor) {
      const sel = getSelection();
      const atCaret = sel?.rangeCount && editor.contains(sel.anchorNode); // land where the user left the caret
      editor.focus();
      if (!atCaret) { sel?.selectAllChildren(editor); sel?.collapseToEnd(); }
      const typed = editor.textContent.replace(/\u200b/g, '').trim();
      const before = sel?.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
      before?.collapse(true);
      before?.setStart(editor, 0);
      const pad = /\S$/.test(before ? before.toString().replace(/\u200b/g, '') : '') ? ' ' : '';
      let ok = false;
      try { ok = document.execCommand('insertText', false, pad + text); } catch {}
      if (!ok && !typed) globalThis.__agyNativeAdapter?.setComposerText?.(card, text);
    }
    sync();
  }

  function render(card, items) {
    if (!card?.parentElement || !items.length) { bar?.remove(); return; }
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'agy-reply-chips';
      bar.dataset.agyPowertoolsRoot = 'reply-chips';
    }
    const sig = items.join('\0');
    if (bar.dataset.sig !== sig || bar.card !== card) {
      bar.dataset.sig = sig;
      bar.card = card;
      bar.replaceChildren(...items.map(text => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = b.title = text;
        b.onmousedown = e => e.preventDefault(); // keep the composer's focus and caret
        b.onclick = () => pick(card, text);
        return b;
      }));
    }
    // Sit above the goal bar: native-ui keeps that one glued to the card, so never fight it for the slot.
    if (bar.parentElement !== card.parentElement || !(bar.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING)) {
      const prev = card.previousElementSibling;
      card.parentElement.insertBefore(bar, prev?.matches('[data-agy-powertools-root="goal-bar"]') ? prev : card);
    }
  }

  function sync() {
    if (!opts.enabled) return;
    const replies = [...document.querySelectorAll(REPLY)];
    for (const el of replies) harvest(el);
    clearTimeout(recheck);
    if (opts.isTurnRunning?.()) {
      bar?.remove();
      recheck = setTimeout(sync, 800); // the running flag can flip after the last DOM change of the turn
      return;
    }
    const view = document.querySelector('[data-testid="conversation-view"]') || document;
    const steps = [...view.querySelectorAll(`[data-testid="user-input-step"], ${REPLY}`)]
      .filter(el => !el.closest('[data-testid="subagent-tab-conversation"]'));
    const last = steps.at(-1);
    const reply = last?.matches(REPLY) ? parsed.get(last) : null;
    render(mainComposer(), reply?.marks || []);
  }

  function schedule() {
    if (!timer) timer = setTimeout(() => { timer = 0; sync(); }, 100);
  }

  function teardown() {
    observer?.disconnect();
    observer = null;
    style?.remove();
    style = null;
    bar?.remove();
    bar = null;
    clearTimeout(timer);
    clearTimeout(recheck);
    timer = 0;
    for (const el of document.querySelectorAll(`[${HIDE}]`)) el.removeAttribute(HIDE);
  }

  function setOptions(next = {}) {
    opts = next;
    if (!opts.enabled) { teardown(); return; }
    if (!observer) {
      style = document.createElement('style');
      style.textContent = CSS;
      document.head.append(style);
      observer = new MutationObserver(records => {
        if (!records.every(r => bar?.contains(r.target))) schedule();
      });
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    }
    sync();
  }

  globalThis.__agyReplyChips = { setOptions, sync, dispose: teardown };
})();
