/**
 * Static SVG icon markup for the popup. Every icon is a 16px, 1.5px-stroke
 * outline that inherits `currentColor`, so state colours come from CSS only.
 */

const svg = (body, size = 16) =>
  `<svg viewBox="0 0 16 16" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;

export const ICONS = {
  download: svg('<path d="M8 2.5v8M4.5 7 8 10.5 11.5 7M3 13.5h10"/>'),
  cancel: svg(
    '<rect x="4.5" y="4.5" width="7" height="7" rx="1.25" fill="currentColor" stroke="none"/>',
  ),
  remove: svg('<path d="m5 5 6 6M11 5l-6 6"/>', 14),
  check: svg('<path d="m3.5 8.5 3 3 6-7"/>'),
  retry: svg('<path d="M2.75 8a5.25 5.25 0 1 0 1.6-3.77"/><path d="M2.5 2.5v3h3"/>'),
  video: svg(
    '<rect x="1.75" y="3.25" width="12.5" height="9.5" rx="1.5"/><path d="m6.75 6 3 2-3 2Z"/>',
    18,
  ),
  image: svg(
    '<rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1.5"/><circle cx="5.5" cy="6.25" r="1"/><path d="m14.25 10.5-3.5-3.5-7 6.25"/>',
    18,
  ),
  audio: svg(
    '<path d="M6 12V3.5l7-1.25V10.5"/><circle cx="4.25" cy="12" r="1.75"/><circle cx="11.25" cy="10.5" r="1.75"/>',
    18,
  ),
};
