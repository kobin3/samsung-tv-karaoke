'use strict';

/**
 * ทดสอบว่าเครื่องนี้ต่อ signaling server ของ PeerJS ได้
 * (แอปทีวีและมือถือต้องผ่านเน็ตนี้จึงจะเจอกันได้)
 *
 * รัน: npm run signal
 */

const id = `tvk-selftest-${Math.random().toString(36).slice(2, 10)}`;
const token = Math.random().toString(36).slice(2, 12);
const url = `wss://0.peerjs.com/peerjs?key=peerjs&id=${id}&token=${token}`;

console.log(`เชื่อมต่อ ${url}`);

let settled = false;

function finish(code, message) {
  if (settled) return;
  settled = true;
  console.log(message);
  process.exit(code);
}

const timer = setTimeout(() => {
  finish(2, 'RESULT: timeout — ต่อ signaling server ไม่ได้ (ตรวจไฟร์วอลล์/อินเทอร์เน็ต)');
}, 12000);

const ws = new WebSocket(url);

ws.onopen = () => {
  console.log('RESULT: OPEN — signaling server ใช้งานได้');
};

ws.onmessage = (event) => {
  const text = typeof event.data === 'string' ? event.data : '';
  console.log(`  ← ${text.slice(0, 160)}`);
  if (text.includes('OPEN')) {
    clearTimeout(timer);
    try {
      ws.close();
    } catch {
      /* ignore */
    }
    finish(0, 'RESULT: OK — ได้ ID จาก server แล้ว');
  }
};

ws.onerror = () => {
  clearTimeout(timer);
  finish(1, 'RESULT: error — เชื่อมต่อ signaling server ไม่สำเร็จ');
};

ws.onclose = () => {
  clearTimeout(timer);
  if (!settled) finish(1, 'RESULT: closed ก่อนได้ response');
};
