'use strict';
/* Functional tests for content.js running against jsdom fake-DOM Reddit pages. */
const { test, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const CONTENT = fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf8');

let activeDom = null;

function setup(html, overrides = {}) {
  const dom = new JSDOM(html, { url: 'https://old.reddit.com/r/test/comments/1abc/x/', runScripts: 'dangerously' });
  activeDom = dom;
  const storageData = { ...overrides };
  const listeners = [];
  dom.window.__storage = storageData;
  dom.window.__emitStorage = (changes, area) => {
    for (const fn of listeners) fn(changes, area);
  };
  const browserStub = {
    storage: {
      local: {
        async get(defaults) {
          const out = { ...defaults };
          for (const [k, v] of Object.entries(storageData)) if (v !== undefined) out[k] = v;
          return out;
        },
        async set(obj) { Object.assign(storageData, obj); },
      },
      onChanged: {
        addListener(fn) { listeners.push(fn); },
      },
    },
  };
  // jsdom's window proxy doesn't expose assigned props as globals to eval,
  // so declare `browser` explicitly (as Firefox does natively).
  dom.window.__browserStub = browserStub;
  dom.window.eval('var browser = window.__browserStub;\n' + CONTENT);
  return dom;
}

afterEach(() => { activeDom = null; });

const tick = () => new Promise((r) => setTimeout(r, 20));
const q = (dom, sel) => dom.window.document.querySelectorAll(sel);

/* ---------- old.reddit markup (verified from served HTML) ---------- */

test('old.reddit comment gif (video + .gif? source in post-link anchor) is blocked', async () => {
  const dom = setup(
    '<div class="thing" id="thing_t1_abc"><div class="entry"><div class="md">' +
    '<a href="https://i.redd.it/xyz.gif" class="may-blank post-link">' +
    '<video class="preview" autoplay muted loop>' +
    '<source src="https://preview.redd.it/xyz.gif?width=640&amp;format=mp4&amp;s=abc"></source>' +
    '</video></a></div></div></div>');
  await tick();
  assert.equal(q(dom, '.rbg-note').length, 1, 'gif should be replaced by a note');
  assert.equal(q(dom, 'video').length, 0, 'video should be removed');
});

test('old.reddit POST gif is NOT blocked in comments-only scope', async () => {
  const dom = setup(
    '<div class="thing" id="thing_t3_1zz"><a href="https://i.redd.it/abc.gif" class="may-blank post-link">' +
    '<video class="preview"><source src="https://preview.redd.it/abc.gif?width=640&amp;format=mp4"></source></video>' +
    '</a></div>');
  await tick();
  assert.equal(q(dom, '.rbg-note').length, 0, 'post gif must survive in comments scope');
  assert.equal(q(dom, 'video').length, 1);
});

test('everywhere scope blocks post gifs too', async () => {
  const dom = setup(
    '<div class="thing" id="thing_t3_1zz"><a href="https://i.redd.it/abc.gif" class="may-blank post-link">' +
    '<video class="preview"><source src="https://preview.redd.it/abc.gif?width=640&amp;format=mp4"></source></video>' +
    '</a></div>', { scope: 'everywhere' });
  await tick();
  assert.equal(q(dom, '.rbg-note').length, 1);
});

/* ---------- new-reddit style markup ---------- */

test('new reddit: giphy reaction gif inside shreddit-comment is blocked', async () => {
  const dom = setup(
    '<shreddit-comment><p><img src="https://media.giphy.com/media/xT9IgzoKnwFNmISR8I/giphy.gif"></p></shreddit-comment>');
  await tick();
  assert.equal(q(dom, '.rbg-note').length, 1);
});

test('new reddit: giphy gif inside shreddit-post is NOT blocked in comments scope', async () => {
  const dom = setup(
    '<shreddit-post><img src="https://media.giphy.com/media/xyz/giphy.gif"></shreddit-post>');
  await tick();
  assert.equal(q(dom, '.rbg-note').length, 0);
});

test('new reddit: tenor gif in comment is blocked', async () => {
  const dom = setup(
    '<shreddit-comment><img src="https://media.tenor.com/abc123/giphy.gif"></shreddit-comment>');
  await tick();
  assert.equal(q(dom, '.rbg-note').length, 1);
});

test('shreddit-gif custom element inside a comment is blocked', async () => {
  const dom = setup(
    '<shreddit-comment><shreddit-gif src="https://i.redd.it/meme.gif"></shreddit-gif></shreddit-comment>');
  await tick();
  assert.equal(q(dom, '.rbg-note').length, 1);
});

test('plain jpg images and non-gif links are untouched', async () => {
  const dom = setup(
    '<div class="thing" id="thing_t1_zz"><div class="md">' +
    '<p><img src="https://preview.redd.it/photo.jpg"></p>' +
    '<p><a href="https://en.wikipedia.org/wiki/Gif">GIF article</a></p>' +
    '</div></div>');
  await tick();
  assert.equal(q(dom, '.rbg-note').length, 0);
  assert.equal(q(dom, 'img').length, 1);
});

/* ---------- policies ---------- */

test('dupes-only: first gif kept, repeat blocked', async () => {
  const dom = setup(
    '<shreddit-comment><img src="https://media.giphy.com/media/AAA/giphy.gif"></shreddit-comment>' +
    '<shreddit-comment><img src="https://media.giphy.com/media/AAA/giphy.gif"></shreddit-comment>',
    { policy: 'dupes-only', dupThreshold: 2 });
  await tick();
  assert.equal(q(dom, 'img').length, 1, 'first occurrence stays');
  assert.equal(q(dom, '.rbg-note').length, 1, 'second occurrence blocked');
  assert.match(q(dom, '.rbg-note')[0].textContent, /seen 2/);
});

test('dupes-only with threshold 3 keeps two, blocks the third', async () => {
  const gif = '<shreddit-comment><img src="https://media.giphy.com/media/BBB/giphy.gif"></shreddit-comment>';
  const dom = setup(gif + gif + gif, { policy: 'dupes-only', dupThreshold: 3 });
  await tick();
  assert.equal(q(dom, 'img').length, 2);
  assert.equal(q(dom, '.rbg-note').length, 1);
});

/* ---------- dynamic content (SPA / infinite scroll) ---------- */

test('lazy-loaded gif injected after load is caught by MutationObserver', async () => {
  const dom = setup('<shreddit-comment><div id="slot"></div></shreddit-comment>');
  await tick();
  const img = dom.window.document.createElement('img');
  img.setAttribute('src', 'https://media.giphy.com/media/CCC/giphy.gif');
  dom.window.document.getElementById('slot').appendChild(img);
  await tick();
  assert.equal(q(dom, '.rbg-note').length, 1);
});

test('src set via attribute update is caught', async () => {
  const dom = setup('<shreddit-comment><img data-src=""></shreddit-comment>');
  await tick();
  const img = q(dom, 'img')[0];
  img.setAttribute('data-src', 'https://i.redd.it/lazy.gif');
  await tick();
  assert.equal(q(dom, '.rbg-note').length, 1);
});

/* ---------- disable restores ---------- */

test('disabling via storage change restores blocked elements', async () => {
  const dom = setup(
    '<div class="thing" id="thing_t1_abc"><div class="entry"><div class="md">' +
    '<a href="https://i.redd.it/xyz.gif" class="may-blank post-link">' +
    '<video class="preview"><source src="https://preview.redd.it/xyz.gif?width=640&amp;format=mp4"></source></video>' +
    '</a></div></div></div>');
  await tick();
  assert.equal(q(dom, 'video').length, 0);
  dom.window.__emitStorage({ enabled: { newValue: false } }, 'local');
  await tick();
  assert.equal(q(dom, 'video').length, 1, 'video restored after disable');
  assert.equal(q(dom, '.rbg-note').length, 0);
  // re-enable re-blocks
  dom.window.__emitStorage({ enabled: { newValue: true } }, 'local');
  await tick();
  assert.equal(q(dom, 'video').length, 0);
});

/* ---------- new reddit: shreddit-player (verified live markup) ---------- */

test('new reddit: shreddit-player comment gif (light-DOM host, .gif? src) is blocked', async () => {
  const dom = setup(
    '<div id="t1_p20j9p0-post-rtjson-content"><figure><div><a><div>' +
    '<shreddit-player src="https://external-preview.redd.it/al0.gif?width=356&amp;format=mp4&amp;s=abc"></shreddit-player>' +
    '</div></a></div></figure></div>');
  await tick();
  assert.equal(q(dom, '.rbg-note').length, 1, 'host replaced by note');
  assert.equal(q(dom, 'shreddit-player').length, 0);
});

test('new reddit: shreddit-player POST/ad gif (t3_, not t1_) not blocked in comments scope', async () => {
  const dom = setup(
    '<shreddit-comments-page-ad id="t3_1ux1bzq">' +
    '<shreddit-player src="https://v.redd.it/00icw1yt8ddh1/HLSPlaylist.m3u8?f=sd%2ChlsTrimLow"></shreddit-player>' +
    '</shreddit-comments-page-ad>');
  await tick();
  assert.equal(q(dom, '.rbg-note').length, 0, 'ad/post gif survives');
  assert.equal(q(dom, 'shreddit-player').length, 1);
});

test('new reddit: video inside shreddit-player shadow root is blocked via its host', async () => {
  const dom = setup(
    '<div id="t1_c9"><shreddit-player id="p1"></shreddit-player></div>' +
    '<script>' +
    'const h = document.getElementById("p1");' +
    'const s = h.attachShadow({ mode: "open" });' +
    'const v = document.createElement("video");' +
    'v.setAttribute("src", "https://external-preview.redd.it/zzz.gif?width=266&format=mp4");' +
    's.appendChild(v);' +
    '</script>');
  await tick();
  assert.equal(q(dom, '.rbg-note').length, 1, 'host replaced by note');
  assert.equal(q(dom, 'shreddit-player').length, 0);
});

test('dupes-only: shreddit-player gifs dedup by URL across comments', async () => {
  const gif = '<div id="t1_c1"><shreddit-player src="https://external-preview.redd.it/AAA.gif?width=356&amp;format=mp4"></shreddit-player></div>';
  const dom = setup(gif + gif, { policy: 'dupes-only', dupThreshold: 2 });
  await tick();
  assert.equal(q(dom, 'shreddit-player').length, 1, 'first stays');
  assert.equal(q(dom, '.rbg-note').length, 1, 'repeat blocked');
});

/* ---------- stats ---------- */

test('blocked counter accumulates in storage', async () => {
  const dom = setup(
    '<shreddit-comment><img src="https://media.giphy.com/media/DDD/giphy.gif"></shreddit-comment>');
  await tick();
  assert.equal(dom.window.__storage.rbgTotal, 1);
});
