'use strict';

/* ตรวจแอปทีวีที่ deploy บน GitHub Pages (/tv/) */

const { Browser, sleep } = require('./cdp');

const url = process.argv[2] || 'https://kobin3.github.io/samsung-tv-karaoke/tv/';

(async () => {
  const browser = new Browser();
  await browser.start();

  try {
    const page = await browser.openPage({ url, width: 1920, height: 1080 });
    await sleep(4000);

    const info = await page.evaluate(`(() => {
      const q = (s) => document.querySelector(s);
      return {
        secure: window.isSecureContext,
        webrtc: Boolean(window.RTCPeerConnection),
        peerjs: typeof window.Peer,
        qrcode: typeof window.qrcode,
        qrSvg: Boolean(q('#qr') && q('#qr').querySelector('svg')),
        room: q('#room-code') ? q('#room-code').textContent : null,
        peer: q('#peer-state') ? q('#peer-state').textContent : null,
        phoneUrl: q('#phone-url') ? q('#phone-url').textContent : null,
        bodyMode: document.body.dataset.mode,
      };
    })()`);

    console.log(JSON.stringify(info, null, 2));

    const failures = [];
    if (!info.secure) failures.push('ไม่ใช่ secure context');
    if (!info.webrtc) failures.push('ไม่มี WebRTC');
    if (info.peerjs !== 'function') failures.push('peerjs ไม่โหลด');
    if (!info.qrSvg) failures.push('QR ไม่ขึ้น');
    if (!/พร้อมรับไมค์/.test(info.peer || '')) failures.push(`peer: ${info.peer}`);
    if (page.exceptions.length) failures.push(`exception: ${page.exceptions[0]}`);

    await page.screenshot('shots/06-tv-browser.png');

    console.log('');
    console.log(failures.length ? `FAIL: ${failures.join(' | ')}` : 'ok  แอปทีวีเวอร์ชันเว็บทำงานครบ');
    if (failures.length) process.exitCode = 1;
  } finally {
    browser.close();
  }
})().catch((err) => {
  console.error('tv web check error:', err.message);
  process.exit(1);
});
