// Turns browser and network errors into plain-language reasons, and spots problems that affect
// every download (a full disk). Shared by the service worker and the extension pages.
(function (root) {
  'use strict';

  const DISK_FULL = "Your disk is full, so the file couldn't be saved. Free up some space (or choose a download folder on another drive in the browser's settings), then retry.";

  // chrome.downloads interrupt reasons -> what happened and what to do.
  const DOWNLOAD_REASONS = {
    FILE_NO_SPACE: DISK_FULL,
    FILE_FAILED: "The file couldn't be written to disk. Check that the download folder exists and the disk isn't full, then retry.",
    FILE_ACCESS_DENIED: "The browser isn't allowed to write to the download folder. Check the folder's permissions, or choose another folder in the browser's settings.",
    FILE_NAME_TOO_LONG: 'The file name or folder path is too long for your system. Use a shorter folder structure or file name pattern in the settings.',
    FILE_TOO_LARGE: 'The file is too large for the drive it is being saved to (some drives can\'t hold files over 4 GB).',
    FILE_VIRUS_INFECTED: 'Your antivirus blocked this file.',
    FILE_BLOCKED: 'The browser or a system policy blocked this download.',
    FILE_SECURITY_CHECK_FAILED: "The browser's security check of this file failed.",
    FILE_TRANSIENT_ERROR: 'The disk was busy for a moment. Retry.',
    FILE_HASH_MISMATCH: 'The file changed while it was being downloaded. Retry.',
    FILE_SAME_AS_SOURCE: 'The file would overwrite itself. Retry.',
    NETWORK_FAILED: 'The network connection failed. Check your connection, then retry.',
    NETWORK_TIMEOUT: 'The connection timed out. Retry.',
    NETWORK_DISCONNECTED: 'You went offline during the download. Retry when you\'re back online.',
    NETWORK_SERVER_DOWN: 'The server stopped responding. Retry later.',
    NETWORK_INVALID_REQUEST: 'The request was refused by the network. Retry.',
    SERVER_FAILED: 'The server had a problem sending the file. Retry later.',
    SERVER_NO_RANGE: "The server can't resume this download. Retry to start it again.",
    SERVER_BAD_CONTENT: 'The server says the file is no longer there.',
    SERVER_UNAUTHORIZED: 'The server refused the request (not logged in or not allowed).',
    SERVER_CERT_PROBLEM: "The server's security certificate is invalid.",
    SERVER_FORBIDDEN: 'The server refused to send the file.',
    SERVER_UNREACHABLE: "The server can't be reached. Retry later.",
    SERVER_CONTENT_LENGTH_MISMATCH: 'The server sent less data than expected. Retry.',
    SERVER_CROSS_ORIGIN_REDIRECT: 'The server redirected the download somewhere it isn\'t allowed to go.',
    USER_CANCELED: 'Canceled',
    USER_SHUTDOWN: 'The browser was closed during the download. Retry.',
    CRASH: 'The browser crashed during the download. Retry.',
    INTERRUPTED: 'The download was interrupted. Retry.',
    NOT_FOUND: "The download disappeared from the browser's download list. Retry.",
  };

  const isDiskFull = (x) => /FILE_NO_SPACE|NO_SPACE|ENOSPC|QuotaExceeded|quota.*exceed|disk is full|not enough space/i.test(String(x?.message ?? x ?? ''));

  function downloadReason(code) {
    if (!code) return DOWNLOAD_REASONS.INTERRUPTED;
    return DOWNLOAD_REASONS[code] || `The download failed (${code}). Retry.`;
  }

  // Any thrown error -> a sentence for the user.
  function friendly(e) {
    const m = String(e?.message ?? e ?? 'Unknown error');
    if (isDiskFull(m)) return DISK_FULL;
    if (/^Failed to fetch$|NetworkError|net::ERR_INTERNET_DISCONNECTED|ERR_NETWORK/i.test(m)) return "Couldn't reach the site. Check your connection, then retry.";
    if (/Extension context invalidated/i.test(m)) return 'The extension was reloaded during the download. Retry.';
    if (/IO error|FILE_ERROR/i.test(m)) return "The browser couldn't write its data to disk. Check that the disk isn't full, then retry.";
    return m;
  }

  // Failures no retry can fix: the media was removed from the site (or the address is gone).
  const isPermanent = (reason) => /was removed|removed or is private|\bHTTP (404|410)\b|no longer (exists|available)/i.test(String(reason || ''));

  root.RMD = Object.assign(root.RMD || {}, { errors: { DISK_FULL, downloadReason, friendly, isDiskFull, isPermanent } });
})(globalThis);
