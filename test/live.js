'use strict';

/**
 * ตรวจหน้าเว็บมือถือที่ deploy จริงแล้ว (เช่น GitHub Pages)
 *
 * รัน: node test/live.js https://user.github.io/repo/
 */

const { Browser, sleep } = require('./cdp');

const target = process.argv[2];

if (!target) {
  console.error('ใช้: node test/live.js <url>');
  process.exit(1);
}

const url = target.includes('?') ? target : `${target.replace(/\/+$/, '')}/?room=123456&debug=1`;

(async () => {
  const browser = new Browser();
  await browser.start();

  try {
    const page = await browser.openPage({ url, width: 390, height: 844, mobile: true });
    await sleep(2500);

    const info = await page.evaluate(`(() => ({
      url: location.href,
      secure: window.isSecureContext,
      phoneJs: Boolean(window.__MIC),
      peerjs: typeof window.Peer,
      status: document.querySelector('#status') ? document.querySelector('#status').textContent : null,
      bodyBg: getComputedStyle(document.body).backgroundColor,
    }))()`);

    console.log(JSON.stringify(info, null, 2));

    const failures = [];
    if (!info.secure) failures.push('ไม่ใช่ secure context (getUserMedia จะใช้ไม่ได้)');
    if (!info.phoneJs) failures.push('phone.js ไม่ทำงาน');
    if (info.peerjs !== 'function') failures.push('peerjs ไม่ถูกโหลด');
    if (info.bodyBg !== 'rgb(8, 8, 14)') failures.push(`CSS ไม่ถูกโหลด (bg=${info.bodyBg})`);
    if (page.exceptions.length) failures.push(`exception: ${page.exceptions[0]}`);

    console.log('');
    if (failures.length) {
      console.log('FAIL:', failures.join(' | '));
      process.exitCode = 1;
    } else {
      console.log('ok  หน้าเว็บ live ทำงานครบ (HTTPS + JS + CSS)');
    }
  } finally {
    browser.close();
  }
})().catch((err) => {
  console.error('live test error:', err.message);
  process.exit(1);
});
