/* Reaction GIF Guard — content script (Firefox MV3)
 * Blocks annoying/repetitive reaction GIFs on Reddit.
 *
 * Detection heuristics (verified against live reddit DOM, 2026-08):
 *   - URL markers:  i.redd.it/*.gif, preview.redd.it/*.gif?, external-preview.redd.it/*.gif?
 *                    (Reddit converts GIFs to mp4 but keeps `.gif?` in the URL),
 *                    media.giphy.com/media/..., media.tenor.com/..., gifdeliverynetwork.com
 *   - Element markers: <shreddit-gif>, <shreddit-player src="*.gif?..."> (reaction GIFs on
 *                    the new UI live in a <shreddit-player> light-DOM host whose inner
 *                    <video> is in its shadow root), <a class="post-link" href="*.gif">
 *                    (old.reddit embeds), <video>/<source> carrying a .gif? marker
 *   - Shadow DOM: scans pierce shadow roots; gifs found inside a shadow root are blocked
 *                    by replacing their host element (shreddit-player / shreddit-gif) in
 *                    the light DOM, so notes are styled and restorable.
 *   - Comment scope: <shreddit-comment>, [data-testid="comment"], [id*="t1_"], .comment
 */
(() => {
  'use strict';

  const DEFAULTS = {
    enabled: true,          // master switch
    scope: 'comments',      // 'comments' (reaction GIFs only) | 'everywhere'
    policy: 'block-all',    // 'block-all' | 'dupes-only' (hide only repeats)
    dupThreshold: 2,        // N-th occurrence onward gets blocked in 'dupes-only'
    hidePickerButton: true, // hide the GIF button in the comment composer
  };

  const GIF_URL_RE = /\.gifv?(?:$|[?#])|giphy\.com\/|media\.tenor\.com\/|gifdeliverynetwork\.com\/|reactiongifs?\b/i;
  const ATTRS = ['src', 'srcset', 'data-src', 'data-srcset', 'poster', 'data-url', 'data-video-url', 'data-href-url'];
  const SCOPE_SELECTOR = 'shreddit-comment, [data-testid="comment"], [id*="t1_"], .comment, .commentarea';
  const PICKER_SELECTORS = [
    'button[aria-label="GIF"]',
    'button[aria-label="gif"]',
    '[data-testid="gif-picker"]',
    '[data-testid="gif-picker-button"]',
  ];
  const SCAN_SELECTOR = 'img, video, source, shreddit-gif, shreddit-player, faceplate-img';

  const api = (typeof browser !== 'undefined') ? browser
          : (typeof chrome !== 'undefined') ? chrome
          : null;
  let config = { ...DEFAULTS };
  const seen = new Map();       // canonical url -> count (per-tab session)
  const blockedEls = new Map(); // note element -> original element (for restore)
  const observedRoots = new WeakSet();
  let noteStyleEl = null;
  let pickerStyleEl = null;
  let docObserver = null;

  /* ---------------- config ---------------- */

  async function loadConfig() {
    if (!api) return;
    try {
      const stored = await api.storage.local.get(DEFAULTS);
      config = { ...DEFAULTS, ...stored };
    } catch (e) {
      config = { ...DEFAULTS };
    }
    applyPickerRule();
    scan();
    observe();
  }

  if (api && api.storage.onChanged) {
    api.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      let changed = false;
      for (const key of Object.keys(DEFAULTS)) {
        if (key in changes) { config[key] = changes[key].newValue; changed = true; }
      }
      if (!changed) return;
      if (!config.enabled) restoreAll();
      applyPickerRule();
      if (config.enabled) scan();
    });
  }

  /* ---------------- detection ---------------- */

  function attrHasGif(el, attr) {
    const val = el.getAttribute ? el.getAttribute(attr) : null;
    if (!val) return false;
    if (attr === 'srcset' || attr === 'data-srcset') {
      return val.split(',').some((part) => {
        const url = part.trim().split(/\s+/)[0];
        return GIF_URL_RE.test(url);
      });
    }
    return GIF_URL_RE.test(val);
  }

  function firstGifUrl(el) {
    for (const a of ATTRS) {
      const val = el.getAttribute ? el.getAttribute(a) : null;
      if (!val) continue;
      if (a === 'srcset' || a === 'data-srcset') {
        for (const part of val.split(',')) {
          const url = part.trim().split(/\s+/)[0];
          if (GIF_URL_RE.test(url)) return url;
        }
      } else if (GIF_URL_RE.test(val)) {
        return val;
      }
    }
    return null;
  }

  function hasGifMarker(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName.toLowerCase();
    if (tag === 'shreddit-gif') return true;
    if (tag === 'video') {
      const src = el.querySelector('source');
      if (src && attrHasGif(src, 'src')) return true;
    }
    // old.reddit embeds: <a class="post-link" href="https://i.redd.it/xxx.gif"><video>…</video></a>
    const anchor = el.closest ? el.closest('a[href]') : null;
    if (anchor && anchor.matches && anchor.matches('.post-link, .media-preview')) {
      const href = anchor.getAttribute('href') || '';
      if (GIF_URL_RE.test(href)) return true;
    }
    for (const a of ATTRS) if (attrHasGif(el, a)) return true;
    const tid = el.getAttribute ? el.getAttribute('data-testid') : null;
    if (tid && /gif/i.test(tid)) return true;
    const cls = el.classList;
    if (cls && cls.length) {
      for (const c of cls) if (/gif/i.test(c)) return true;
    }
    return false;
  }

  /** closest() that hops out of shadow roots via their host, up to the document. */
  function closestIncludingHosts(el, selector) {
    let node = el;
    let depth = 0;
    while (node && depth < 80) {
      if (node.nodeType === 1 && node.matches && node.matches(selector)) return node;
      const root = node.getRootNode ? node.getRootNode() : document;
      if (root && root !== document && root.host) {
        node = root.host; // hop from shadow root to its host in the light DOM
      } else {
        node = node.parentElement;
      }
      depth++;
    }
    return null;
  }

  function inCommentScope(el) {
    if (config.scope === 'everywhere') return true;
    return !!closestIncludingHosts(el, SCOPE_SELECTOR);
  }

  /** For a shadow-DOM gif: the outermost light-DOM element worth replacing. */
  function mediaHost(el) {
    let node = el;
    let host = null;
    while (node) {
      const root = node.getRootNode ? node.getRootNode() : document;
      if (root && root !== document && root.host) { host = root.host; node = root.host; }
      else break;
    }
    if (!host) return null;
    const tag = host.tagName.toLowerCase();
    if (tag === 'shreddit-player' || tag === 'shreddit-gif') return host;
    if (hasGifMarker(host)) return host;
    return null; // unknown host — block the element in place instead
  }

  /* ---------------- blocking ---------------- */

  function makeNote(text) {
    const note = document.createElement('div');
    note.className = 'rbg-note';
    note.setAttribute('data-rbg', '1');
    note.textContent = text;
    // inline styles so notes render identically even inside shadow roots
    note.style.cssText = 'display:block;margin:6px 2px;padding:4px 10px;font-size:12px;line-height:1.4;' +
      'color:#8a8f98;background:rgba(120,120,130,.08);border:1px dashed rgba(120,120,130,.4);border-radius:6px';
    return note;
  }

  function bumpTotal() {
    try {
      api.storage.local.get('rbgTotal').then(({ rbgTotal = 0 }) =>
        api.storage.local.set({ rbgTotal: rbgTotal + 1 })
      ).catch(() => {});
    } catch (e) { /* storage unavailable */ }
  }

  function blockElement(el, text) {
    const host = mediaHost(el);
    if (host) el = host;
    if (el.tagName === 'SOURCE') el = el.parentElement || el; // block the <video>, not its source
    if (el.tagName === 'VIDEO') { try { el.pause(); } catch (e) { /* ignore */ } }
    const note = makeNote(text);
    blockedEls.set(note, el);
    el.replaceWith(note);
    bumpTotal();
  }

  function restoreAll() {
    for (const [note, el] of blockedEls) {
      try {
        el.removeAttribute('data-rbg-processed');
        note.replaceWith(el);
      } catch (e) { /* element detached */ }
    }
    blockedEls.clear();
  }

  function markProcessed(el) {
    try { el.setAttribute('data-rbg-processed', '1'); } catch (e) { /* ignore */ }
  }

  function process(el) {
    if (!config.enabled) return;
    if (!el || el.nodeType !== 1) return;
    if (el.getAttribute && el.getAttribute('data-rbg-processed')) return;
    if (!hasGifMarker(el)) return;
    if (!inCommentScope(el)) return;

    if (config.policy === 'dupes-only') {
      const key = ((firstGifUrl(el) || el.tagName).toLowerCase()).replace(/[?#].*$/, '');
      const n = (seen.get(key) || 0) + 1;
      seen.set(key, n);
      if (n < config.dupThreshold) { markProcessed(el); return; }
      blockElement(el, '\u{1F501} Reaction GIF blocked (seen ' + n + '\u00D7)');
    } else {
      blockElement(el, '\u26D4 Reaction GIF blocked');
    }
    markProcessed(el);
  }

  /* ---------------- scanning & observing ---------------- */

  /** Scan light-DOM media elements under rootNode, then pierce shadow roots recursively. */
  function scanTree(rootNode) {
    if (!config.enabled) return;
    let found;
    try { found = rootNode.querySelectorAll(SCAN_SELECTOR); } catch (e) { return; }
    for (const el of Array.from(found)) process(el);
    let all;
    try { all = rootNode.querySelectorAll('*'); } catch (e) { return; }
    for (const el of all) {
      if (el.shadowRoot) {
        observeShadowRoot(el.shadowRoot);
        scanTree(el.shadowRoot);
      }
    }
  }

  function scan() {
    scanTree(document);
  }

  function attachObserver(rootNode) {
    if (observedRoots.has(rootNode)) return null;
    observedRoots.add(rootNode);
    const mo = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === 'childList') {
          for (const node of m.addedNodes) {
            if (node.nodeType !== 1) continue;
            if (node.matches && node.matches(SCAN_SELECTOR)) process(node);
            scanTree(node);
          }
        } else if (m.type === 'attributes') {
          process(m.target);
        }
      }
    });
    try {
      mo.observe(rootNode, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ATTRS,
      });
    } catch (e) { /* e.g. rootNode detached */ }
    return mo;
  }

  function observeShadowRoot(rootNode) {
    attachObserver(rootNode);
  }

  function observe() {
    if (!docObserver && document.documentElement) docObserver = attachObserver(document.documentElement);
  }

  /* ---------------- picker button + note styling ---------------- */

  function applyPickerRule() {
    if (!document.documentElement) return;
    if (!noteStyleEl) {
      noteStyleEl = document.createElement('style');
      noteStyleEl.textContent =
        '.rbg-note{display:block;margin:6px 2px;padding:4px 10px;font-size:12px;line-height:1.4;' +
        'color:#8a8f98;background:rgba(120,120,130,.08);border:1px dashed rgba(120,120,130,.4);border-radius:6px}';
      document.documentElement.appendChild(noteStyleEl);
    }
    if (config.hidePickerButton) {
      if (!pickerStyleEl) {
        pickerStyleEl = document.createElement('style');
        pickerStyleEl.textContent = PICKER_SELECTORS.join(',') + '{display:none !important}';
        document.documentElement.appendChild(pickerStyleEl);
      }
    } else if (pickerStyleEl) {
      pickerStyleEl.remove();
      pickerStyleEl = null;
    }
  }

  /* ---------------- debug handle ---------------- */

  try {
    window.__RBG = {
      config: () => ({ ...config }),
      stats: () => ({ seen: Object.fromEntries(seen), blocked: blockedEls.size }),
      scan,
      restoreAll,
    };
  } catch (e) { /* ignore */ }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', loadConfig, { once: true });
  } else {
    loadConfig();
  }
})();
