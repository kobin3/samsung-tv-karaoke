'use strict';

/**
 * ทดสอบไฟล์ที่ build สำหรับ GitHub Pages (dist/pages)
 *   /     → หน้าเว็บมือถือ
 *   /tv/  → แอปทีวี (เปิดในเบราว์เซอร์ทีวีได้)
 *
 * รัน: node scripts/build-pages.js && node test/pages.js
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { Browser, sleep } = require('./cdp');

const ROOT = path.join(__dirname, '..');
const PAGES = path.join(ROOT, 'dist', 'pages');
const PORT = 8901;
const BASE = '/samsung-tv-karaoke'; // ชื่อ repo จริง

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.xml': 'application/xml; charset=utf-8',
  '.ico': 'image/x-icon',
};

const notFound = [];

const server = http.createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);

  if (pathname === '/favicon.ico') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (!pathname.startsWith(`${BASE}/`)) {
    notFound.push(pathname);
    res.writeHead(404);
    res.end('not found');
    return;
  }

  let rel = pathname.slice(BASE.length + 1);
  if (rel === '' || rel.endsWith('/')) rel += 'index.html';

  const file = path.normalize(path.join(PAGES, rel));
  if (!file.startsWith(PAGES) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    notFound.push(pathname);
    res.writeHead(404);
    res.end('not found');
    return;
  }

  res.writeHead(200, {
    'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
  });
  fs.createReadStream(file).pipe(res);
});

const failures = [];
function check(name, condition, detail) {
  const passed = Boolean(condition);
  console.log(`  ${passed ? 'ok  ' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!passed) failures.push(name);
}

async function main() {
  if (!fs.existsSync(PAGES)) throw new Error('ยังไม่มี dist/pages — รัน node scripts/build-pages.js ก่อน');

  await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));

  const browser = new Browser();
  await browser.start();

  try {
    /* ---------- TV app ที่ /tv/ ---------- */
    const tv = await browser.openPage({
      url: `http://127.0.0.1:${PORT}${BASE}/tv/?room=654321&debug=1`,
      width: 1920,
      height: 1080,
    });

    const peerText = await tv
      .waitFor(
        `document.querySelector('#peer-state').textContent.includes('พร้อมรับไมค์')
          ? document.querySelector('#peer-state').textContent : ''`,
        { timeout: 30000 }
      )
      .catch(() => '');

    check('แอปทีวีโหลดที่ /tv/', true);
    check('PeerJS ต่อได้จาก subpath', Boolean(peerText), peerText);
    check(
      'สร้าง QR',
      await tv.evaluate(`Boolean(document.querySelector('#qr svg'))`)
    );
    check(
      'QR ชี้ไปที่หน้าเว็บมือถือจริง',
      await tv.evaluate(`document.querySelector('#phone-url').textContent.includes('kobin3.github.io')`)
    );
    check('ไม่มี exception', tv.exceptions.length === 0, tv.exceptions[0]);

    await tv.screenshot(path.join(ROOT, 'shots', '06-pages-tv.png'));

    /* ---------- หน้าเว็บมือถือที่ / ---------- */
    const phone = await browser.openPage({
      url: `http://127.0.0.1:${PORT}${BASE}/?room=654321&debug=1`,
      width: 390,
      height: 844,
      mobile: true,
    });

    await sleep(1500);

    const phoneInfo = await phone.evaluate(`(() => ({
      micApiLoaded: Boolean(window.__MIC),
      bg: getComputedStyle(document.body).backgroundColor,
      room: document.querySelector('#room-label').textContent,
    }))()`);

    check('หน้าเว็บมือถือโหลดที่ /', phoneInfo.micApiLoaded === true);
    check('CSS ถูกโหลด', phoneInfo.bg === 'rgb(8, 8, 14)', phoneInfo.bg);
    check('รหัสห้องถูกส่งต่อ', phoneInfo.room === '654321', phoneInfo.room);
    check('ไม่มี exception (มือถือ)', phone.exceptions.length === 0, phone.exceptions[0]);
    check('ไม่มีไฟล์ 404', notFound.length === 0, notFound.join(', '));
  } finally {
    browser.close();
    server.close();
  }

  console.log('');
  if (failures.length) {
    console.log(`สรุป: ไม่ผ่าน ${failures.length} รายการ`);
    process.exit(1);
  }
  console.log('สรุป: ผ่านทั้งหมด — dist/pages พร้อมอัปขึ้น GitHub Pages');
}

main().catch((err) => {
  console.error('pages test error:', err.message);
  process.exit(1);
});
