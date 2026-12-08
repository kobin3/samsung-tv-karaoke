'use strict';

/**
 * ประกอบไฟล์สำหรับ GitHub Pages
 *
 *   dist/pages/           ← หน้าเว็บมือถือ (phone/)
 *   dist/pages/tv/        ← แอปทีวี (app/) เปิดในเบราว์เซอร์ทีวีได้เลย
 *
 * รัน: node scripts/build-pages.js
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'dist', 'pages');
const PHONE = path.join(ROOT, 'phone');
const APP = path.join(ROOT, 'app');

function copyDir(from, to, skip = []) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (skip.includes(entry.name)) continue;
    const src = path.join(from, entry.name);
    const dest = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(src, dest, skip);
    else fs.copyFileSync(src, dest);
  }
}

if (!fs.existsSync(PHONE) || !fs.existsSync(APP)) {
  throw new Error('ไม่พบโฟลเดอร์ phone/ หรือ app/');
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

// หน้าเว็บมือถืออยู่ที่ root
copyDir(PHONE, OUT);

// แอปทีวีอยู่ที่ /tv/
copyDir(APP, path.join(OUT, 'tv'));

const list = [];
(function walk(dir, prefix = '') {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = path.posix.join(prefix, entry.name);
    if (entry.isDirectory()) walk(path.join(dir, entry.name), rel);
    else list.push(rel);
  }
})(OUT);

console.log(`built dist/pages (${list.length} files)`);
for (const file of list.sort()) console.log(`  ${file}`);
console.log('');
console.log('  phone : /');
console.log('  tv app: /tv/');
