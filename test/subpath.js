'use strict';

/**
 * ตรวจว่า phone/ ทำงานได้เมื่อถูกเสิร์ฟจาก "subpath"
 * (จำลอง GitHub Pages แบบ project site: https://user.github.io/<repo>/)
 *
 * รัน: node test/subpath.js
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { Browser, sleep } = require('./cdp');

const PHONE = path.join(__dirname, '..', 'phone');
const PORT = 8899;
const BASE = '/karaoke-repo'; // สมมติชื่อ repo

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const missing = [];

const server = http.createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);

  if (pathname === '/favicon.ico') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (!pathname.startsWith(`${BASE}/`)) {
    missing.push(pathname);
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
    return;
  }

  const rel = pathname.slice(BASE.length + 1) || 'index.html';
  const file = path.normalize(path.join(PHONE, rel));

  if (!file.startsWith(PHONE) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    missing.push(pathname);
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
    return;
  }

  res.writeHead(200, {
    'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
  });
  fs.createReadStream(file).pipe(res);
});

async function main() {
  await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));

  const browser = new Browser();
  await browser.start();

  let page;
  try {
    page = await browser.openPage({
      url: `http://127.0.0.1:${PORT}${BASE}/?room=123456&debug=1`,
      width: 390,
      height: 844,
      mobile: true,
    });

    await sleep(2200);

    const info = await page.evaluate(`(() => ({
      phoneJsLoaded: Boolean(window.__MIC),
      peerjsLoaded: typeof window.Peer,
      joinHidden: document.querySelector('#join').classList.contains('hidden'),
      roomLabel: document.querySelector('#room-label').textContent,
      status: document.querySelector('#status').textContent,
      bodyBg: getComputedStyle(document.body).backgroundColor,
      cssOk: getComputedStyle(document.querySelector('.logo')).letterSpacing,
    }))()`);

    console.log('หน้าเว็บ:', JSON.stringify(info, null, 2));

    const failures = [];
    if (!info.phoneJsLoaded) failures.push('phone.js ไม่ทำงาน');
    if (info.peerjsLoaded !== 'function') failures.push('peerjs ไม่ถูกโหลด');
    if (info.bodyBg !== 'rgb(8, 8, 14)') failures.push(`CSS ไม่ถูกโหลด (bg=${info.bodyBg})`);
    if (page.exceptions.length) failures.push(`exception: ${page.exceptions[0]}`);
    if (missing.length) failures.push(`404: ${missing.join(', ')}`);

    console.log('');
    if (failures.length) {
      console.log('FAIL:', failures.join(' | '));
      process.exitCode = 1;
    } else {
      console.log(`ok  โหลดจาก subpath ${BASE}/ ได้ครบ (เหมือน GitHub Pages project site)`);
    }
  } finally {
    browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error('subpath test error:', err.message);
  process.exit(1);
});
