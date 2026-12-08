'use strict';

/**
 * ตรวจความพร้อมของโปรเจกต์ก่อนแพ็ก/ติดตั้ง
 * รัน: npm run check
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');

let failures = 0;
let warnings = 0;

function ok(message) {
  console.log(`  ok    ${message}`);
}

function fail(message) {
  failures += 1;
  console.log(`  FAIL  ${message}`);
}

function warn(message) {
  warnings += 1;
  console.log(`  warn  ${message}`);
}

function checkFile(relative) {
  const full = path.join(ROOT, relative);
  if (fs.existsSync(full) && fs.statSync(full).isFile()) {
    ok(relative);
    return true;
  }
  fail(`ไม่พบไฟล์ ${relative}`);
  return false;
}

/* ---------------------------------------------------------------- */

console.log('\n[1] ไฟล์จำเป็น');
const required = [
  'app/config.xml',
  'app/index.html',
  'app/app.js',
  'app/app.css',
  'app/config.js',
  'app/version.js',
  'app/icon.png',
  'app/vendor/peerjs.min.js',
  'app/vendor/qrcode.js',
  'phone/index.html',
  'phone/phone.js',
  'phone/phone.css',
  'phone/version.js',
  'phone/vendor/peerjs.min.js',
  'scripts/build.ps1',
  'scripts/install.ps1',
  'dev-server.js',
];
required.forEach(checkFile);

/* ---------------------------------------------------------------- */

console.log('\n[2] config.xml');
const configPath = path.join(ROOT, 'app', 'config.xml');
if (fs.existsSync(configPath)) {
  const xml = fs.readFileSync(configPath, 'utf8');
  const rules = [
    ['<content src="index.html"/>', 'content src'],
    ['tizen:application', 'tizen:application'],
    ['tizen:profile name="tv"', 'profile tv'],
    ['privilege/internet', 'internet privilege'],
    ['access origin="*"', 'access origin'],
    ['icon.png', 'icon reference'],
  ];
  for (const [needle, label] of rules) {
    if (xml.includes(needle)) ok(label);
    else fail(`config.xml ขาด ${label}`);
  }

  const appId = xml.match(/tizen:application id="([^"]+)"/);
  if (appId) {
    const [packageId, appName] = appId[1].split('.');
    if (packageId && packageId.length === 10) ok(`package id = ${packageId}`);
    else fail(`package id ต้องยาว 10 ตัวอักษร (พบ "${packageId}")`);
    if (appName) ok(`app name = ${appName}`);
    else fail('app id ต้องอยู่ในรูป package.app');
  }
}

/* ---------------------------------------------------------------- */

console.log('\n[3] ไอคอน 512x423');
const iconPath = path.join(ROOT, 'app', 'icon.png');
if (fs.existsSync(iconPath)) {
  const buffer = fs.readFileSync(iconPath);
  const isPng = buffer.slice(1, 4).toString() === 'PNG';
  if (!isPng) {
    fail('icon.png ไม่ใช่ PNG');
  } else {
    const width = buffer.readUInt32BE(16);
    const height = buffer.readUInt32BE(20);
    if (width === 512 && height === 423) ok(`icon ${width}x${height}`);
    else warn(`icon เป็น ${width}x${height} (Tizen TV แนะนำ 512x423)`);
  }
}

/* ---------------------------------------------------------------- */

console.log('\n[4] ไวยากรณ์ JavaScript');
const scripts = [
  'app/app.js',
  'phone/phone.js',
  'dev-server.js',
];
for (const script of scripts) {
  try {
    execFileSync(process.execPath, ['--check', path.join(ROOT, script)], {
      stdio: 'pipe',
    });
    ok(script);
  } catch (err) {
    fail(`${script}: ${String(err.stderr || err.message).split('\n')[0]}`);
  }
}

/* ---------------------------------------------------------------- */

console.log('\n[5] ไฟล์ที่ HTML อ้างถึง');
for (const page of ['app/index.html', 'phone/index.html']) {
  const full = path.join(ROOT, page);
  if (!fs.existsSync(full)) continue;
  const html = fs.readFileSync(full, 'utf8');
  const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)]
    .map((m) => m[1])
    .filter((ref) => !/^(https?:)?\/\//.test(ref) && !ref.startsWith('data:'));

  const missing = refs.filter((ref) => {
    const target = path.resolve(path.dirname(full), ref.split('?')[0]);
    return !fs.existsSync(target);
  });

  if (missing.length === 0) ok(`${page} (${refs.length} refs)`);
  else fail(`${page} ขาด: ${missing.join(', ')}`);
}

/* ---------------------------------------------------------------- */

console.log('\n[6] การตั้งค่า');
const cfgPath = path.join(ROOT, 'app', 'config.js');
if (fs.existsSync(cfgPath)) {
  const cfg = fs.readFileSync(cfgPath, 'utf8');
  if (cfg.includes('YOUR-KARAOKE-PHONE')) {
    warn('ยังไม่ได้ใส่ phoneBase จริงใน app/config.js (QR จะไม่ทำงาน)');
  } else {
    ok('phoneBase ถูกตั้งค่าแล้ว');
  }
}

/* ---------------------------------------------------------------- */

console.log('\n[7] เลขเวอร์ชัน');

function readVersion(relative) {
  try {
    const text = fs.readFileSync(path.join(ROOT, relative), 'utf8');
    const match = text.match(/KARAOKE_VERSION\s*=\s*['"]([^'"]+)['"]/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

const appVersion = readVersion('app/version.js');
const phoneVersion = readVersion('phone/version.js');
const packageVersion = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')
).version;

if (appVersion && appVersion === phoneVersion && appVersion === packageVersion) {
  ok(`version ตรงกันทั้ง 3 ไฟล์: ${appVersion}`);
} else {
  fail(
    `version ไม่ตรงกัน — app=${appVersion} phone=${phoneVersion} package=${packageVersion}`
  );
}

for (const page of ['app/index.html', 'phone/index.html']) {
  const html = fs.readFileSync(path.join(ROOT, page), 'utf8');
  const tags = [...html.matchAll(/\?v=([^"']+)/g)].map((m) => m[1]);

  if (!tags.length) {
    warn(`${page} ไม่มี ?v= cache-bust`);
  } else if (tags.every((tag) => tag === appVersion)) {
    ok(`${page} cache-bust = v${appVersion}`);
  } else {
    fail(`${page} ใช้ ?v= ไม่ตรงกับ version: ${[...new Set(tags)].join(', ')}`);
  }
}

/* ---------------------------------------------------------------- */

console.log('');
if (failures) {
  console.log(`สรุป: FAIL ${failures} รายการ, warn ${warnings} รายการ`);
  process.exit(1);
}
console.log(`สรุป: ผ่านทั้งหมด (warn ${warnings} รายการ)`);
