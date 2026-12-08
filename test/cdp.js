'use strict';

/**
 * ตัวช่วยเล็ก ๆ สำหรับควบคุม Chrome ผ่าน DevTools Protocol
 * ใช้ใน test/e2e.js และ test/dom-check.js
 */

const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];

const CHROME = CHROME_CANDIDATES.find((p) => fs.existsSync(p));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function request(url, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method }, (res) => {
      let data = '';
      res.on('data', (chunk) => {
        data += chunk;
      });
      res.on('end', () => {
        try {
          resolve(data ? JSON.parse(data) : {});
        } catch {
          resolve({ raw: data });
        }
      });
    });
    req.on('error', reject);
    req.end();
  });
}

class Page {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.logs = [];
    this.exceptions = [];

    this.ready = new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = () => reject(new Error('CDP websocket error'));
    });

    this.ws.onmessage = (event) => {
      const raw = typeof event.data === 'string' ? event.data : Buffer.from(event.data).toString();
      const msg = JSON.parse(raw);

      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
        return;
      }

      if (msg.method === 'Runtime.consoleAPICalled') {
        this.logs.push({
          type: msg.params.type,
          text: msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '),
        });
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        const details = msg.params.exceptionDetails;
        this.exceptions.push(details.exception?.description || details.text || 'exception');
      }
    };
  }

  send(method, params = {}, timeout = 25000) {
    const id = (this.id += 1);
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`CDP timeout: ${method}`));
        }
      }, timeout);
    });
  }

  async evaluate(expression, options = {}) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: Boolean(options.awaitPromise),
      userGesture: Boolean(options.userGesture),
    });

    if (result.exceptionDetails) {
      const text = result.exceptionDetails.exception?.description || result.exceptionDetails.text;
      throw new Error(`evaluate failed: ${text}`);
    }
    return result.result.value;
  }

  async waitFor(expression, { timeout = 25000, interval = 350 } = {}) {
    const started = Date.now();
    let last = null;

    while (Date.now() - started < timeout) {
      try {
        last = await this.evaluate(expression);
        if (last) return last;
      } catch (err) {
        last = String(err.message);
      }
      await sleep(interval);
    }
    throw new Error(`waitFor timeout: ${expression} (last=${JSON.stringify(last)})`);
  }

  async screenshot(file) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from(data, 'base64'));
  }
}

class Browser {
  constructor() {
    this.port = 9300 + Math.floor(Math.random() * 400);
    this.profile = path.join(os.tmpdir(), `karaoke-cdp-${Date.now()}`);
    this.proc = null;
  }

  async start(extraArgs = []) {
    if (!CHROME) throw new Error('ไม่พบ Chrome/Edge สำหรับทดสอบ');

    this.proc = spawn(
      CHROME,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--remote-allow-origins=*',
        ...extraArgs,
        `--remote-debugging-port=${this.port}`,
        `--user-data-dir=${this.profile}`,
        'about:blank',
      ],
      { stdio: 'ignore' }
    );

    for (let i = 0; i < 80; i += 1) {
      try {
        const version = await request(`http://127.0.0.1:${this.port}/json/version`);
        if (version && version.webSocketDebuggerUrl) return this;
      } catch {
        /* ยังไม่ขึ้น */
      }
      await sleep(250);
    }
    throw new Error('เปิด Chrome ไม่สำเร็จ');
  }

  async openPage({ url, width = 1280, height = 800, mobile = false }) {
    const target = await request(
      `http://127.0.0.1:${this.port}/json/new?${encodeURIComponent('about:blank')}`,
      'PUT'
    );

    const page = new Page(target.webSocketDebuggerUrl);
    await page.ready;
    await page.send('Page.enable');
    await page.send('Runtime.enable');
    await page.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile,
    });

    // ให้อนิเมชันไม่ถูก throttle และภาพนิ่งเสถียร
    await page.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    });

    await page.send('Page.navigate', { url });
    await sleep(1800);

    return page;
  }

  close() {
    try {
      if (this.proc) this.proc.kill();
    } catch {
      /* ignore */
    }
    try {
      fs.rmSync(this.profile, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

module.exports = { Browser, Page, sleep, CHROME };

