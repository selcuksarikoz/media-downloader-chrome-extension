# Chrome Web Store assets

Upload the PNG files in `assets/`. Screenshots show the built extension running
in Chrome against the original local demo gallery; they are not UI mockups.
The promotional artwork reuses the repository's editable SVG logo and landscape.

| File                                   | Dimensions | Purpose                                              |
| -------------------------------------- | ---------- | ---------------------------------------------------- |
| `store-icon-128.png`                   | 128 × 128  | Store icon, with transparent padding                 |
| `01-image-tools-1280x800.png`          | 1280 × 800 | Image hover actions                                  |
| `02-full-resolution-crop-1280x800.png` | 1280 × 800 | Full-size lightbox and crop controls                 |
| `03-right-click-menu-1280x800.png`     | 1280 × 800 | Custom media context menu                            |
| `04-video-tools-1280x800.png`          | 1280 × 800 | Video download, preview, trim, capture, copy and PiP |
| `promo-small-440x280.png`              | 440 × 280  | Small promotional tile                               |
| `promo-marquee-1400x560.png`           | 1400 × 560 | Marquee promotional tile                             |

Dimensions follow the [Chrome Web Store image guidance](https://developer.chrome.com/docs/webstore/images).
Screenshots and promotional tiles have opaque backgrounds; the icon preserves
transparency. Upload screenshots in numbered order. No third-party photos or
recordings are used. The temporary demonstration video is silent.

Regenerate after a UI change:

```sh
npm run build
npm run store:assets
```

Requires Chrome for Testing (or an extension-capable Chromium selected through
`CHROME_PATH`) and `ffmpeg`. The capture script uses an isolated temporary browser
profile, verifies image dimensions, and removes its temporary media and profile.
Editable sources: `demo/index.html`, `demo/alpine.svg`, `promo.html`, and
`../icons/icon.svg`. Output inventory: `assets/manifest.json`.

The unpacked extension remains in `../dist/`; these store images are not bundled
into the installed extension.
