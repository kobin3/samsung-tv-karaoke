'use strict';

/**
 * เปลี่ยนเลข version พร้อมกันทุกที่ (กันลืม)
 *
 * รัน: npm run bump 1.2.0
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const version = String(process.argv[2] || '').trim();

if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error('ใช้งาน: npm run bump <major.minor.patch>   เช่น npm run bump 1.2.0');
  process.exit(1);
}

function read(relative) {
  return fs.readFileSync(path.join(ROOT, relative), 'utf8');
}

function write(relative, content) {
  fs.writeFileSync(path.join(ROOT, relative), content);
  console.log(`  updated ${relative}`);
}

/* 1. app/version.js + phone/version.js */
for (const file of ['app/version.js', 'phone/version.js']) {
  const next = read(file).replace(
    /KARAOKE_VERSION\s*=\s*'[^']*'/,
    `KARAOKE_VERSION = '${version}'`
  );
  write(file, next);
}

/* 2. package.json */
const pkgPath = path.join(ROOT, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
pkg.version = version;
fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
console.log('  updated package.json');

/* 3. cache-bust ?v= ใน HTML */
for (const file of ['app/index.html', 'phone/index.html']) {
  const next = read(file).replace(/\?v=[0-9][0-9.]*/g, `?v=${version}`);
  write(file, next);
}

console.log(`\nเวอร์ชันใหม่: ${version}`);
console.log('ตรวจด้วย: npm run check');
