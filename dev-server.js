'use strict';

/**
 * dev-server.js — ใช้เฉพาะตอนพัฒนา/ทดสอบในบ้าน
 * ไม่ต้องใช้ตอนใช้งานจริง (แอปทีวี + หน้าเว็บมือถือที่ host ไว้ทำงานกันเอง)
 *
 *   http://<LAN-IP>:8787/app/   → พรีวิวแอปทีวีในเบราว์เซอร์คอม
 *   https://<LAN-IP>:8443/      → หน้าเว็บมือถือ (ทดสอบไมค์บนมือถือ)
 */

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const selfsigned = require('selfsigned');

const ROOT = __dirname;
const PORT_HTTP = Number(process.env.PORT || 8787);
const PORT_HTTPS = Number(process.env.PORT_TLS || 8443);
const DATA = path.join(ROOT, 'data');

fs.mkdirSync(DATA, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.xml': 'application/xml; charset=utf-8',
};

function lanIps() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const net of list || []) {
      if (net.family === 'IPv4' && !net.internal) out.push(net.address);
    }
  }
  return out;
}

function cert() {
  const keyPath = path.join(DATA, 'dev-key.pem');
  const certPath = path.join(DATA, 'dev-cert.pem');

  if (fs.existsSync(keyPath) && fs.existsSync(certPath)) {
    return { key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) };
  }

  const altNames = [
    { type: 2, value: 'localhost' },
    { type: 7, ip: '127.0.0.1' },
    ...lanIps().map((ip) => ({ type: 7, ip })),
  ];

  const pems = selfsigned.generate([{ name: 'commonName', value: 'karaoke-dev' }], {
    days: 3650,
    keySize: 2048,
    algorithm: 'sha256',
    extensions: [
      { name: 'basicConstraints', cA: true },
      { name: 'subjectAltName', altNames },
    ],
  });

  fs.writeFileSync(keyPath, pems.private);
  fs.writeFileSync(certPath, pems.cert);
  return { key: pems.private, cert: pems.cert };
}

function serve(res, filePath) {
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('ไม่พบไฟล์');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

function handler(req, res) {
  const pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);

  if (pathname === '/favicon.ico') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (pathname === '/app' || pathname.startsWith('/app/')) {
    const tail = pathname === '/app' ? '' : pathname.slice('/app/'.length);
    const rel = tail === '' ? 'index.html' : tail;
    const target = path.normalize(path.join(ROOT, 'app', rel));
    serve(res, target.startsWith(path.join(ROOT, 'app')) ? target : path.join(ROOT, 'app', 'index.html'));
    return;
  }

  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const target = path.normalize(path.join(ROOT, 'phone', rel));
  serve(res, target.startsWith(path.join(ROOT, 'phone')) ? target : path.join(ROOT, 'phone', 'index.html'));
}

const ips = lanIps();

http.createServer(handler).listen(PORT_HTTP, '0.0.0.0', () => {
  console.log(`\n  TV app preview : http://localhost:${PORT_HTTP}/app/`);
  for (const ip of ips) console.log(`                   http://${ip}:${PORT_HTTP}/app/`);
});

const tls = cert();
https.createServer(tls, handler).listen(PORT_HTTPS, '0.0.0.0', () => {
  console.log(`\n  Phone app      : https://localhost:${PORT_HTTPS}/`);
  for (const ip of ips) console.log(`                   https://${ip}:${PORT_HTTPS}/`);
  console.log('\n  Self-signed cert: on the phone tap "Advanced" > "Proceed".\n');
});
