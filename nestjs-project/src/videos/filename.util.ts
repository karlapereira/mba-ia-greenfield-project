const FALLBACK_FILENAME = 'video';

/**
 * Control characters, plus the bidirectional marks that can disguise a file
 * extension (`U+202E` shows `exe.4pm` as `mp4.exe`).
 */
const UNSAFE_CHARACTERS = /[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu;

/** Keeps only the last path segment, without control characters. */
export function sanitizeFilename(filename: string): string {
  const segments = filename.replace(UNSAFE_CHARACTERS, '').split(/[/\\]/);
  const name = segments[segments.length - 1].trim();
  return /^\.*$/.test(name) ? FALLBACK_FILENAME : name;
}

/** Download header that keeps any name intact (RFC 6266 and RFC 8187). */
export function buildAttachmentDisposition(filename: string): string {
  const encoded = encodeURIComponent(filename).replace(
    /['()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename*=UTF-8''${encoded}`;
}
