'use strict';
const api = (typeof browser !== 'undefined') ? browser : chrome;
const $ = (id) => document.getElementById(id);

const DEFAULTS = { enabled: true, scope: 'comments', policy: 'block-all', dupThreshold: 2, hidePickerButton: true };

function readControls() {
  return {
    enabled: $('enabled').checked,
    scope: document.querySelector('input[name="scope"]:checked').value,
    policy: document.querySelector('input[name="policy"]:checked').value,
    dupThreshold: Math.max(2, Math.min(10, parseInt($('dupThreshold').value, 10) || 2)),
    hidePickerButton: $('hidePickerButton').checked,
  };
}

function applyToControls(cfg) {
  $('enabled').checked = cfg.enabled;
  document.querySelector('input[name="scope"][value="' + cfg.scope + '"]').checked = true;
  document.querySelector('input[name="policy"][value="' + cfg.policy + '"]').checked = true;
  $('dupThreshold').value = cfg.dupThreshold;
  $('dupThreshold').disabled = cfg.policy !== 'dupes-only';
  $('hidePickerButton').checked = cfg.hidePickerButton;
}

function save() {
  const cfg = readControls();
  $('dupThreshold').disabled = cfg.policy !== 'dupes-only';
  api.storage.local.set(cfg).catch(() => {});
}

api.storage.local.get(DEFAULTS).then((cfg) => {
  applyToControls(cfg);
  api.storage.local.get('rbgTotal').then(({ rbgTotal = 0 }) => {
    $('total').textContent = 'Blocked so far: ' + rbgTotal;
  }).catch(() => {});
}).catch(() => {});

for (const el of document.querySelectorAll('input')) {
  el.addEventListener('change', save);
}

$('reset').addEventListener('click', () => {
  api.storage.local.set({ rbgTotal: 0 }).then(() => {
    $('total').textContent = 'Blocked so far: 0';
  }).catch(() => {});
});
