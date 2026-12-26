/**
 * Static SVG icon markup for the popup, from Lucide (https://lucide.dev, ISC
 * license). Every icon is a 24-unit outline that inherits `currentColor`, so
 * state colours come from CSS only.
 */

const svg = (body, size = 16) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;

export const ICONS = {
  download: svg(
    '<path d="M12 15V3"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/>',
  ),
  cancel: svg(
    '<rect width="12" height="12" x="6" y="6" rx="2" fill="currentColor" stroke="none"/>',
  ),
  remove: svg('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>', 14),
  check: svg('<path d="M20 6 9 17l-5-5"/>'),
  retry: svg('<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>'),
  video: svg(
    '<path d="m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5"/><rect x="2" y="6" width="14" height="12" rx="2"/>',
    18,
  ),
  image: svg(
    '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
    18,
  ),
  audio: svg(
    '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
    18,
  ),
};
