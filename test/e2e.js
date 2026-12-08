'use strict';

/**
 * ทดสอบ end-to-end ด้วย Chrome จริง
 *  1. เปิดแอปทีวี (1920x1080) ที่ห้องทดสอบ
 *  2. เปิดหน้าเว็บมือถือ (390x844) ที่ห้องเดียวกัน
 *  3. กด "เริ่มเป็นไมค์" (ใช้ไมค์ปลอม + ไฟล์เสียง 440Hz ของ Chrome)
 *  4. ตรวจว่าทีวีเห็นไมค์ และมีสัญญาณเสียงมาถึงจริง
 *  5. เพิ่มเพลงจากมือถือ → ตรวจว่าคิวขึ้นที่ทีวี
 *  6. สั่งเล่น YouTube → ตรวจว่าเล่นได้
 *  7. บันทึกภาพหน้าจอลง shots/
 *
 * รัน: node test/e2e.js
 */

const path = require('path');
const fs = require('fs');
const os = require('os');
const { Browser, sleep } = require('./cdp');

const ROOT = path.join(__dirname, '..');
const SHOTS = path.join(ROOT, 'shots');
const ROOM = String(400000 + Math.floor(Math.random() * 90000));
const BASE = 'http://localhost:8787';
const SDP_MODE = process.env.SDP === '1';
const EXTRA = SDP_MODE ? '&sdp=1' : '';

const results = [];

function record(name, passed, detail) {
  results.push({ name, passed, detail });
  console.log(`${passed ? '  ok  ' : '  FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

/** สร้างไฟล์ WAV 440Hz ให้ Chrome ใช้เป็นไมค์ปลอม */
function makeToneWav() {
  const file = path.join(os.tmpdir(), 'karaoke-tone-48k.wav');
  const sampleRate = 48000;
  const seconds = 6;
  const samples = sampleRate * seconds;
  const buffer = Buffer.alloc(44 + samples * 2);

  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + samples * 2, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(samples * 2, 40);

  for (let i = 0; i < samples; i += 1) {
    const value = Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 0.4;
    buffer.writeInt16LE(Math.round(value * 32767), 44 + i * 2);
  }

  fs.writeFileSync(file, buffer);
  return file;
}

/** ค่า RMS ของไมค์ตัวแรกที่ทีวีได้รับ */
function tvRmsExpression() {
  return `(() => {
    const mic = window.__KARAOKE
      ? window.__KARAOKE.state.mics.values().next().value
      : null;
    if (!mic || !mic.analyser) return -1;
    const buf = new Float32Array(mic.analyser.fftSize);
    mic.analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i += 1) sum += buf[i] * buf[i];
    return Math.sqrt(sum / buf.length);
  })()`;
}

function tvRtcExpression() {
  return `(async () => {
    const call = window.__KARAOKE.state.calls.values().next().value;
    if (!call || !call.peerConnection) return 'no peerConnection';
    const pc = call.peerConnection;
    const tx = pc.getTransceivers().map((t) => ({
      mid: t.mid,
      dir: t.direction,
      cur: t.currentDirection,
      kind: t.receiver && t.receiver.track ? t.receiver.track.kind : null,
    }));
    const stats = await pc.getStats();
    let inbound = null;
    stats.forEach((r) => {
      if (r.type === 'inbound-rtp' && r.kind === 'audio') {
        inbound = { bytes: r.bytesReceived, packets: r.packetsReceived };
      }
    });
    return { tx, inbound, ice: pc.iceConnectionState, conn: pc.connectionState };
  })()`;
}

async function main() {
  const browser = new Browser();
  const tonePath = makeToneWav();

  await browser.start([
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    `--use-file-for-fake-audio-capture=${tonePath}`,
    '--autoplay-policy=no-user-gesture-required',
  ]);

  let tv;
  let phone;

  try {
    /* ---------------- TV ---------------- */
    tv = await browser.openPage({
      url: `${BASE}/app/?room=${ROOM}&debug=1&phone=https://karaoke-demo.netlify.app/${EXTRA}`,
      width: 1920,
      height: 1080,
    });

    const peerText = await tv.waitFor(
      `document.querySelector('#peer-state').textContent.includes('พร้อมรับไมค์')
        ? document.querySelector('#peer-state').textContent
        : ''`,
      { timeout: 30000 }
    );
    record('ทีวีเชื่อมต่อ signaling server', Boolean(peerText), peerText);

    record(
      'ทีวีมี WebRTC',
      (await tv.evaluate('Boolean(window.RTCPeerConnection)')) === true
    );
    record('สร้าง QR บนจอทีวี', (await tv.evaluate(`Boolean(document.querySelector('#qr svg'))`)) === true);

    const roomShown = await tv.evaluate(`document.querySelector('#room-code').textContent`);
    record('แสดงรหัสห้องตรงกัน', roomShown === ROOM, roomShown);

    await tv.screenshot(path.join(SHOTS, '01-tv-idle.png'));

    /* ---------------- Phone ---------------- */
    phone = await browser.openPage({
      url: `${BASE}/?room=${ROOM}&debug=1${EXTRA}`,
      width: 390,
      height: 844,
      mobile: true,
    });

    await phone.waitFor(
      `Boolean(window.__MIC && window.__MIC.state.peer && window.__MIC.state.peer.open)`,
      { timeout: 30000 }
    );
    record('มือถือเชื่อมต่อ signaling server', true);

    await phone.waitFor(`window.__MIC.state.connected === true`, { timeout: 30000 });
    record('มือถือเชื่อมต่อข้อมูลกับทีวี', true);

    await phone.evaluate(`document.querySelector('#start-btn').click()`, { userGesture: true });

    await tv.waitFor(`document.querySelectorAll('#mic-chips .chip').length > 0`, {
      timeout: 30000,
    });
    const chipCount = await tv.evaluate(`document.querySelectorAll('#mic-chips .chip').length`);
    record('ทีวีเห็นไมค์จากมือถือ', chipCount > 0, `${chipCount} ไมค์`);

    /* ---------------- Audio ---------------- */
    if (process.env.PROBE === '1') {
      const probe = await tv.evaluate(
        `(async () => {
          const mic = window.__KARAOKE.state.mics.values().next().value;
          if (!mic) return 'no mic';
          const track = mic.stream.getAudioTracks()[0];
          const measure = async (ctx, node, ms) => {
            const an = ctx.createAnalyser();
            an.fftSize = 1024;
            node.connect(an);
            await new Promise((r) => setTimeout(r, ms || 800));
            const b = new Float32Array(an.fftSize);
            an.getFloatTimeDomainData(b);
            let s = 0;
            for (let i = 0; i < b.length; i += 1) s += b[i] * b[i];
            return Math.sqrt(s / b.length);
          };
          const out = { muted: track.muted, state: track.readyState, ctx: mic.src.context.state };
          out.existing = await measure(mic.src.context, mic.gain, 800);
          try {
            const c1 = new AudioContext();
            out.freshSource = await measure(c1, c1.createMediaStreamSource(mic.stream), 900);
          } catch (e) { out.freshSourceErr = String(e); }
          try {
            const c2 = new AudioContext();
            out.wrapped = await measure(c2, c2.createMediaStreamSource(new MediaStream([track])), 900);
          } catch (e) { out.wrappedErr = String(e); }
          try {
            const el = document.createElement('audio');
            el.srcObject = mic.stream;
            el.muted = false;
            el.volume = 0.0001;
            document.body.appendChild(el);
            await el.play().catch(() => {});
            const c3 = new AudioContext();
            out.element = await measure(c3, c3.createMediaElementSource(el), 900);
          } catch (e) { out.elementErr = String(e); }
          return out;
        })()`,
        { awaitPromise: true }
      );
      console.log('  probe:', JSON.stringify(probe));
    }

    let rms = 0;
    for (let i = 0; i < 80; i += 1) {
      rms = await tv.evaluate(tvRmsExpression());
      if (rms > 0.001) break;
      await sleep(250);
    }

    if (!(rms > 0.001)) {
      const diag = {
        phoneRms: await phone.evaluate(`(() => {
          const a = window.__MIC.state.meter && window.__MIC.state.meter.analyser;
          if (!a) return -1;
          const b = new Float32Array(a.fftSize);
          a.getFloatTimeDomainData(b);
          let s = 0;
          for (let i = 0; i < b.length; i += 1) s += b[i] * b[i];
          return Math.sqrt(s / b.length);
        })()`),
        rtc: await tv.evaluate(tvRtcExpression(), { awaitPromise: true }),
        tvCtx: await tv.evaluate(
          `window.__KARAOKE.state.audio ? window.__KARAOKE.state.audio.ctx.state : 'none'`
        ),
      };
      console.log('  diag:', JSON.stringify(diag));
    }

    record('มีสัญญาณเสียงจากมือถือมาถึงทีวี', rms > 0.001, `rms=${Number(rms).toFixed(4)}`);

    if (SDP_MODE) {
      const sdpInfo = await phone.evaluate(`(() => {
        const call = window.__MIC.state.call;
        const pc = call && call.peerConnection;
        const sdp = pc && pc.localDescription ? pc.localDescription.sdp : '';
        return {
          ptime: /a=ptime:10/.test(sdp),
          minptime: /minptime=10/.test(sdp),
          length: sdp.length,
        };
      })()`);
      record(
        'SDP munging มีผล (ptime 10 ms)',
        sdpInfo.ptime && sdpInfo.minptime,
        JSON.stringify(sdpInfo)
      );
    }

    // ให้แท็บทีวีเป็น foreground เพื่อไม่ให้ timer ถูก throttle (พฤติกรรมของ Chrome)
    await tv.send('Page.bringToFront');
    await sleep(700);

    const jitterInfo = await tv.evaluate(`(() => {
      const call = window.__KARAOKE.state.calls.values().next().value;
      if (!call || !call.peerConnection) return { error: 'no peerConnection' };
      const pc = call.peerConnection;
      const receivers = pc.getReceivers();
      const receiver = receivers.find((r) => r.track && r.track.kind === 'audio');
      if (!receiver) return { error: 'no audio receiver', receivers: receivers.length };
      const before = receiver.jitterBufferTarget;
      let setError = null;
      try {
        receiver.jitterBufferTarget = 0.03;
      } catch (err) {
        setError = String(err);
      }
      return {
        inOperator: 'jitterBufferTarget' in receiver,
        before,
        after: receiver.jitterBufferTarget,
        playoutHint: 'playoutDelayHint' in receiver,
        setError,
        appSet: window.__KARAOKE.state.jitterSet,
        appError: window.__KARAOKE.state.jitterError || null,
        appDebug: window.__KARAOKE.state.jitterDebug || null,
        expected: Number(window.KARAOKE_CONFIG && window.KARAOKE_CONFIG.jitterBuffer),
      };
    })()`);

    record(
      'แอปตั้ง jitter buffer ตาม config',
      !jitterInfo.error &&
        typeof jitterInfo.appSet === 'number' &&
        Math.abs(jitterInfo.appSet - jitterInfo.expected) < 0.005,
      JSON.stringify({
        expected: jitterInfo.expected,
        applied: jitterInfo.appSet,
        error: jitterInfo.appError,
      })
    );

    const link = await tv
      .waitFor(
        `(() => {
          const mic = window.__KARAOKE.state.mics.values().next().value;
          if (!mic || !mic.net || mic.net.totalMs == null) return null;
          return {
            type: mic.net.type,
            rtt: mic.net.rttMs,
            buffer: mic.net.bufferMs,
            output: mic.net.outputMs,
            total: mic.net.totalMs,
            local: mic.net.local,
            remote: mic.net.remote,
          };
        })()`,
        { timeout: 20000 }
      )
      .catch(() => null);

    record(
      'อ่านเส้นทาง/ดีเลย์ได้ (host = LAN ตรง)',
      Boolean(link) && ['host', 'srflx', 'prflx', 'relay'].includes(link.type),
      JSON.stringify(link)
    );

    await tv.screenshot(path.join(SHOTS, '02-tv-with-mic.png'));
    await phone.screenshot(path.join(SHOTS, '03-phone-mic.png'));

    /* ---------------- Queue ---------------- */
    await phone.evaluate(
      `window.__MIC.send({ type: 'add', item: {
        id: 'dQw4w9WgXcQ',
        title: 'ทดสอบเพลงจากมือถือ',
        channel: 'Test Channel',
        duration: '3:33'
      }})`
    );

    await tv.waitFor(`window.__KARAOKE.state.queue.length === 1`, { timeout: 15000 });
    const queueTitle = await tv.evaluate(
      `document.querySelector('#queue .song') ? document.querySelector('#queue .song').textContent : ''`
    );
    record('เพลงจากมือถือเข้าคิวที่ทีวี', queueTitle === 'ทดสอบเพลงจากมือถือ', queueTitle);

    await sleep(800);
    await tv.screenshot(path.join(SHOTS, '04-tv-queue.png'));

    /* ---------------- YouTube ---------------- */
    await tv.evaluate(
      `window.__KARAOKE.play({ id: 'dQw4w9WgXcQ', title: 'ทดสอบเล่นวิดีโอ', channel: 'Test' })`
    );

    let playerState = -1;
    for (let i = 0; i < 40; i += 1) {
      playerState = await tv.evaluate(
        `window.__KARAOKE.state.playerReady ? window.__KARAOKE.state.player.getPlayerState() : -1`
      );
      if (playerState === 1 || playerState === 3) break;
      await sleep(400);
    }
    record(
      'YouTube เล่นได้ในแอปทีวี',
      playerState === 1 || playerState === 3,
      `playerState=${playerState}`
    );

    const mode = await tv.evaluate(`document.body.dataset.mode`);
    record('สลับเป็นโหมดกำลังเล่น', mode === 'playing', mode);

    await tv.send('Page.bringToFront');
    await sleep(6000);
    await tv.screenshot(path.join(SHOTS, '05-tv-playing.png'));

    record(
      'ไม่มี exception ในแอปทีวี',
      tv.exceptions.length === 0,
      tv.exceptions[0]
    );
    record(
      'ไม่มี exception ในหน้าเว็บมือถือ',
      phone.exceptions.length === 0,
      phone.exceptions[0]
    );
  } finally {
    browser.close();
  }

  const failed = results.filter((r) => !r.passed);
  console.log('');
  console.log(`สรุป: ผ่าน ${results.length - failed.length}/${results.length}`);
  if (failed.length) {
    console.log('ไม่ผ่าน:', failed.map((f) => f.name).join(', '));
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('E2E error:', err.message);
  process.exit(1);
});

