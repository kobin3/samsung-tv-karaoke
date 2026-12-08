'use strict';

/**
 * ตรวจแอปทีวีที่ deploy จริง (เช่น https://user.github.io/repo/tv/)
 *
 * รัน: node test/live-tv.js https://kobin3.github.io/samsung-tv-karaoke/tv/
 */

const path = require('path');
const { Browser } = require('./cdp');

const target = process.argv[2] || 'https://kobin3.github.io/samsung-tv-karaoke/tv/';
const url = `${target.replace(/\/+$/, '')}/?room=778899&debug=1`;

(async () => {
  const browser = new Browser();
  await browser.start();

  let failed = false;
  try {
    const page = await browser.openPage({ url, width: 1920, height: 1080 });

    const peerText = await page
      .waitFor(
        `document.querySelector('#peer-state').textContent.includes('พร้อมรับไมค์')
          ? document.querySelector('#peer-state').textContent : ''`,
        { timeout: 30000 }
      )
      .catch(() => '');

    const info = await page.evaluate(`(() => ({
      qr: Boolean(document.querySelector('#qr svg')),
      phoneUrl: document.querySelector('#phone-url').textContent,
      room: document.querySelector('#room-code').textContent,
      peerjs: typeof window.Peer,
      webrtc: Boolean(window.RTCPeerConnection),
    }))()`);

    console.log(JSON.stringify({ url, peerText, ...info, exceptions: page.exceptions }, null, 2));

    if (!peerText) {
      console.log('FAIL: ไม่ได้เชื่อม PeerJS');
      failed = true;
    }
    if (!info.qr) {
      console.log('FAIL: ไม่มี QR');
      failed = true;
    }
    if (page.exceptions.length) {
      console.log('FAIL: มี exception');
      failed = true;
    }

    await page.screenshot(path.join(__dirname, '..', 'shots', '07-live-tv.png'));
  } finally {
    browser.close();
  }

  if (failed) process.exit(1);
  console.log('ok  แอปทีวีบน URL จริงทำงานได้');
})();
