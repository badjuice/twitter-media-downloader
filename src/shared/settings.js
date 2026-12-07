// Shared between the service worker (importScripts), content scripts and the options page.
(function (root) {
  'use strict';
  const DEFAULTS = {
    folder: 'Twitter',
    // How saved files are sorted into folders inside `folder`:
    // 'user' | 'type' | 'flat' | 'custom' (custom = `template` controls the whole path)
    organize: 'user',
    fileName: '{date}_{text}_{id}',
    template: '{user}/{date}_{text}_{id}',
    preventDuplicates: true,
    allowIfDeleted: true,
    saveAs: false,
    bubble: 'during', // browser download bubble: 'during' our downloads hidden, 'always' hidden, 'show'
    gifBar: true, // playback bar on GIFs and GIF-like looping videos
    hoverButton: true,
    alwaysShowButton: false, // a download button on every post's media, not only while hovering
    markSaved: true, // frame posts already downloaded (green), failed (red) or downloading (blue)
    maxDownloads: '2', // how many files download at the same time ('1'…'5')
    hoverCorner: 'top-left', // 'top-left' | 'top-right'
    maxTitle: 60,
  };

  // Folder part used by each organize mode (custom uses `template` as-is).
  const ORGANIZE = {
    user: '{user}',
    type: '{type}',
    flat: '',
  };

  async function getSettings() {
    try {
      const raw = await chrome.storage.sync.get(null);
      return { ...DEFAULTS, ...raw };
    } catch {
      return { ...DEFAULTS };
    }
  }

  root.RMD = Object.assign(root.RMD || {}, { DEFAULTS, ORGANIZE, getSettings });
})(globalThis);
