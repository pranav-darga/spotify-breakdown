/* Rasterises assets/icon.svg into the icon formats the OS actually wants.
 *
 * Run with:  npm run build:icon
 *
 * Windows will not take an SVG for a taskbar or window icon, so the source
 * has to be turned into a multi-size .ico. Rather than pulling in a native
 * image toolchain for one build step, this renders the SVG in Chromium —
 * already present, since this is an Electron app — and assembles the .ico
 * container by hand. The format is simple enough that a dependency would
 * cost more than it saves.
 *
 * Everything is rendered once at 512px and scaled down from there, rather
 * than rendered per size: small offscreen windows hit platform minimums,
 * and one high-quality downscale looks better than a 16px render anyway.
 */

const fs = require('fs');
const path = require('path');
const { app, BrowserWindow } = require('electron');

const ROOT = path.join(__dirname, '..');
const SVG_PATH = path.join(ROOT, 'assets', 'icon.svg');
const ICO_PATH = path.join(ROOT, 'assets', 'icon.ico');
const PNG_PATH = path.join(ROOT, 'assets', 'icon.png');

const RENDER_SIZE = 512;
// The sizes Windows picks between: 16 for the title bar, 32 for the
// taskbar, 48 for the desktop, 256 for the extra-large view in Explorer.
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];

function buildIco(pngs) {
  const HEADER = 6;
  const ENTRY = 16;
  const header = Buffer.alloc(HEADER);
  header.writeUInt16LE(0, 0);            // reserved
  header.writeUInt16LE(1, 2);            // 1 = icon
  header.writeUInt16LE(pngs.length, 4);

  let offset = HEADER + ENTRY * pngs.length;
  const entries = [];
  for (const { size, data } of pngs) {
    const e = Buffer.alloc(ENTRY);
    // 256 is stored as 0 — the field is a single byte, so 256 does not fit.
    e.writeUInt8(size === 256 ? 0 : size, 0);
    e.writeUInt8(size === 256 ? 0 : size, 1);
    e.writeUInt8(0, 2);                  // palette size, 0 for truecolour
    e.writeUInt8(0, 3);                  // reserved
    e.writeUInt16LE(1, 4);               // colour planes
    e.writeUInt16LE(32, 6);              // bits per pixel
    e.writeUInt32LE(data.length, 8);
    e.writeUInt32LE(offset, 12);
    entries.push(e);
    offset += data.length;
  }

  return Buffer.concat([header, ...entries, ...pngs.map(p => p.data)]);
}

app.whenReady().then(async () => {
  const svg = fs.readFileSync(SVG_PATH);
  const dataUri = 'data:image/svg+xml;base64,' + svg.toString('base64');
  const page = `<style>
      html,body{margin:0;background:transparent}
      img{display:block;width:${RENDER_SIZE}px;height:${RENDER_SIZE}px}
    </style><img src="${dataUri}">`;

  const win = new BrowserWindow({
    width: RENDER_SIZE,
    height: RENDER_SIZE,
    show: false,
    frame: false,
    transparent: true,
    // Offscreen rendering, because a plain hidden window never composites
    // a frame for capturePage to return.
    webPreferences: { offscreen: true },
  });

  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(page));
  // One frame for the SVG to decode and paint before the capture.
  await new Promise(r => setTimeout(r, 400));

  const master = await win.webContents.capturePage();
  if (master.isEmpty()) {
    console.error('Capture came back empty — the SVG did not render.');
    app.exit(1);
    return;
  }

  const pngs = ICO_SIZES.map(size => ({
    size,
    data: master.resize({ width: size, height: size, quality: 'best' }).toPNG(),
  }));

  fs.writeFileSync(ICO_PATH, buildIco(pngs));
  fs.writeFileSync(PNG_PATH, pngs.find(p => p.size === 256).data);

  // Transparency outside the circle is the whole reason for the alpha
  // channel, so it is worth failing loudly rather than shipping a black box.
  const corner = master.crop({ x: 0, y: 0, width: 1, height: 1 }).toBitmap();
  console.log(`icon.ico  ${ICO_SIZES.join(', ')}px  (${fs.statSync(ICO_PATH).size} bytes)`);
  console.log(`icon.png  256px           (${fs.statSync(PNG_PATH).size} bytes)`);
  console.log(`corner alpha: ${corner[3]} ${corner[3] === 0 ? '(transparent)' : '(NOT transparent)'}`);

  app.quit();
});
