'use strict';

/* ==========================================================================
   TV Karaoke — Tizen TV app
   สถาปัตยกรรม: PeerJS (signaling สาธารณะ) + WebRTC audio (P2P ใน LAN)
   ทีวี = ตัวรับเสียง + เล่น YouTube + ถือคิวเพลง
   ========================================================================== */

(function () {
  /* ------------------------------------------------------------------ */
  /* Utilities                                                           */
  /* ------------------------------------------------------------------ */

  const $ = (sel, root) => (root || document).querySelector(sel);

  const CFG = window.KARAOKE_CONFIG || {};
  const VERSION = window.KARAOKE_VERSION || 'dev';

  // ?phone=https://... ใช้สำหรับพรีวิว/ทดสอบ โดยไม่ต้องแก้ config.js
  const QUERY = new URLSearchParams(window.location.search);
  const PHONE_BASE = String(QUERY.get('phone') || CFG.phoneBase || '').trim();
  const HAS_PHONE_BASE =
    PHONE_BASE.length > 0 && !PHONE_BASE.includes('YOUR-KARAOKE-PHONE');

  // ?sdp=1 หรือ config.sdpLowLatency → เปิดทดลอง SDP munging
  const SDP_LOW_LATENCY = CFG.sdpLowLatency === true || QUERY.get('sdp') === '1';

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  let toastTimer = null;
  function toast(message) {
    const el = $('#toast');
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  /* ------------------------------------------------------------------ */
  /* State                                                               */
  /* ------------------------------------------------------------------ */

  const STORE = {
    get(key, fallback) {
      try {
        const raw = localStorage.getItem(`tvk.${key}`);
        return raw == null ? fallback : JSON.parse(raw);
      } catch {
        return fallback;
      }
    },
    set(key, value) {
      try {
        localStorage.setItem(`tvk.${key}`, JSON.stringify(value));
      } catch {
        /* ignore */
      }
    },
  };

  function newRoomCode() {
    return String(Math.floor(100000 + Math.random() * 900000));
  }

  const state = {
    room: (() => {
      const saved = STORE.get('room', '');
      if (/^\d{6}$/.test(String(saved))) return String(saved);
      const fresh = newRoomCode();
      STORE.set('room', fresh);
      return fresh;
    })(),
    peer: null,
    peerState: 'idle', // idle | connecting | ok | error
    conns: new Map(), // peerId -> DataConnection
    mics: new Map(), // peerId -> { name, gain, analyser, src, stream, el }
    queue: Array.isArray(STORE.get('queue', [])) ? STORE.get('queue', []) : [],
    now: null,
    player: null,
    playerReady: false,
    playerPromise: null,
    audio: null,
    mode: 'idle',
    volume: clamp(Number(CFG.musicVol ?? 85), 0, 100),
    gateDb: Number(CFG.gateDb ?? -42),
    jitterTarget: clamp(Number(CFG.jitterBuffer ?? 0.1), 0, 0.5),
    diagOpen: false,
    restarting: false,
    calls: new Map(),
  };

  const ROOM_OVERRIDE = QUERY.get('room');
  if (ROOM_OVERRIDE && /^\d{6}$/.test(ROOM_OVERRIDE)) state.room = ROOM_OVERRIDE;

  /* ------------------------------------------------------------------ */
  /* Audio engine                                                        */
  /* ------------------------------------------------------------------ */
  function makeImpulse(ctx, seconds, decay) {
    const rate = ctx.sampleRate;
    const length = Math.max(1, Math.floor(rate * seconds));
    const buffer = ctx.createBuffer(2, length, rate);
    for (let ch = 0; ch < 2; ch += 1) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < length; i += 1) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay);
      }
    }
    return buffer;
  }

  function ensureAudio() {
    if (state.audio) {
      if (state.audio.ctx.state === 'suspended') {
        state.audio.ctx.resume().catch(() => {});
      }
      return state.audio;
    }

    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;

    const ctx = new Ctx({ sampleRate: 48000, latencyHint: 'interactive' });

    const master = ctx.createGain();
    master.gain.value = 1;

    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -6;
    limiter.knee.value = 8;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.18;

    master.connect(limiter);
    limiter.connect(ctx.destination);

    const convolver = ctx.createConvolver();
    convolver.buffer = makeImpulse(ctx, 1.7, 2.6);

    const wet = ctx.createGain();
    wet.gain.value = clamp(Number(CFG.reverb ?? 0.18), 0, 1);
    convolver.connect(wet);
    wet.connect(master);

    state.audio = { ctx, master, limiter, convolver, wet };
    return state.audio;
  }

  /* ---------------- Echo / feedback guard ---------------- */

  const ECHO_GUARD = CFG.echoGuard !== false;
  const NOTCH_COUNT = 6;

  /**
   * ธนาคารตัวกรองแบบแคบ (peaking) ใช้ตัดความถี่ที่กำลังหวีด
   * ทำงานเหมือน feedback suppressor ในเครื่องคาราโอเกะ
   */
  function makeNotchBank(ctx) {
    const filters = [];
    for (let i = 0; i < NOTCH_COUNT; i += 1) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'peaking';
      filter.frequency.value = 1000;
      filter.Q.value = 18;
      filter.gain.value = 0;
      filter.__freq = 0;
      filter.__until = 0;
      if (i > 0) filters[i - 1].connect(filter);
      filters.push(filter);
    }
    return {
      filters,
      input: filters[0],
      output: filters[filters.length - 1],
      candidate: null,
    };
  }

  function assignNotch(bank, freq, ctx) {
    const now = performance.now();
    let target = bank.filters.find((f) => f.gain.value > -1);
    if (!target) {
      target = bank.filters.reduce((a, b) => (a.__until <= b.__until ? a : b));
    }
    target.frequency.setTargetAtTime(freq, ctx.currentTime, 0.02);
    target.Q.value = 18;
    target.gain.setTargetAtTime(-16, ctx.currentTime, 0.05);
    target.__freq = freq;
    target.__until = now + 9000;
  }

  function releaseNotches(bank, ctx) {
    const now = performance.now();
    for (const filter of bank.filters) {
      if (!filter.__until || now <= filter.__until) continue;
      filter.gain.setTargetAtTime(0, ctx.currentTime, 0.5);
      if (filter.gain.value > -1) {
        filter.__freq = 0;
        filter.__until = 0;
        filter.gain.value = 0;
      }
    }
  }

  /** ตรวจว่ามีเสียงหวีด (peak แคบและดังผิดปกติ) แล้วตัดด้วย notch */
  function suppressHowl(mic) {
    if (!ECHO_GUARD || !mic.notch || !mic.bins) return;

    const { analyser, bins, notch, ctx } = mic;
    analyser.getFloatFrequencyData(bins);

    const binHz = ctx.sampleRate / 2 / bins.length;
    const from = Math.max(1, Math.floor(150 / binHz));
    const to = Math.min(bins.length - 4, Math.floor(8000 / binHz));

    let bestValue = -Infinity;
    let bestIndex = -1;
    for (let i = from; i < to; i += 1) {
      if (bins[i] > bestValue) {
        bestValue = bins[i];
        bestIndex = i;
      }
    }

    let howlFreq = 0;
    if (bestIndex > 0 && bestValue > -42) {
      const left = Math.max(
        bins[bestIndex - 3] || -120,
        bins[bestIndex - 2] || -120,
        bins[bestIndex - 1] || -120
      );
      const right = Math.max(
        bins[bestIndex + 1] || -120,
        bins[bestIndex + 2] || -120,
        bins[bestIndex + 3] || -120
      );
      if (bestValue - Math.max(left, right) > 9) {
        howlFreq = bestIndex * binHz;
      }
    }

    const now = performance.now();

    if (howlFreq) {
      const cand = notch.candidate;
      if (cand && Math.abs(cand.freq - howlFreq) < 80 && now - cand.at < 1600) {
        cand.freq = (cand.freq + howlFreq) / 2;
        cand.count += 1;
        cand.at = now;
      } else {
        notch.candidate = { freq: howlFreq, count: 1, at: now };
      }

      if (notch.candidate && notch.candidate.count >= 3) {
        assignNotch(notch, notch.candidate.freq, ctx);
        notch.candidate = null;
      }
    }

    releaseNotches(notch, ctx);
  }

  function activeNotches() {
    let count = 0;
    for (const mic of state.mics.values()) {
      if (!mic.notch) continue;
      for (const filter of mic.notch.filters) {
        if (filter.gain.value < -1) count += 1;
      }
    }
    return count;
  }

  /**
   * ลด jitter buffer ของ WebRTC → ลดดีเลย์
   * (Chrome 111+ / Tizen web engine M120 รองรับ)
   */
  function tuneReceiver(peerId) {
    const call = state.calls.get(peerId);
    const pc = call && call.peerConnection;
    if (!pc || typeof pc.getReceivers !== 'function') {
      state.jitterDebug = { at: Date.now(), reason: 'no pc', hasCall: Boolean(call) };
      return;
    }

    const receivers = pc.getReceivers();
    state.jitterDebug = {
      at: Date.now(),
      receivers: receivers.length,
      kinds: receivers.map((r) => (r.track ? r.track.kind : null)),
    };

    const mic = state.mics.get(peerId);
    const base = clamp(Number(CFG.jitterBuffer ?? 0.1), 0.03, 0.5);
    const target = clamp(mic && mic.tune ? mic.tune : base, 0.03, 0.5);

    for (const receiver of pc.getReceivers()) {
      if (!receiver.track || receiver.track.kind !== 'audio') continue;
      if (receiver.jitterBufferTarget === target) {
        state.jitterSet = target;
        continue;
      }
      try {
        // ห้ามตั้ง playoutDelayHint หลังตัวนี้ เพราะจะรีเซ็ตกลับเป็นอัตโนมัติ
        receiver.jitterBufferTarget = target;
        state.jitterSet = target;
      } catch (err) {
        state.jitterError = String(err && err.message ? err.message : err);
      }
    }
  }

  /* ---------------- Link stats (latency / path) ---------------- */

  const CANDIDATE_LABEL = { host: 'LAN', srflx: 'P2P', prflx: 'P2P', relay: 'RELAY' };

  function micNetLines() {
    const lines = [];
    let index = 1;
    for (const mic of state.mics.values()) {
      const net = mic.net;
      if (!net) {
        lines.push(`Link (mic ${index})              : กำลังวัด…`);
      } else {
        lines.push(
          `Link (mic ${index})              : ${net.type} ${net.local || '?'} → ${net.remote || '?'}` +
            ` · RTT ${net.rttMs == null ? '?' : net.rttMs} ms`
        );
        lines.push(
          `  ↳ buffer ${net.bufferMs == null ? '?' : net.bufferMs} ms` +
            ` · output ${net.outputMs == null ? '?' : net.outputMs} ms` +
            ` · base ${net.baseMs == null ? '?' : net.baseMs} ms`
        );
        lines.push(
          `  ↳ buffer target ${net.tuneTarget == null ? '?' : net.tuneTarget} ms` +
            ` · concealed ${net.concealedRate == null ? '?' : (net.concealedRate * 100).toFixed(2)}%`
        );
        lines.push(
          `  ↳ ประมาณความหน่วงที่ได้ยิน : ~${net.totalMs == null ? '?' : net.totalMs} ms`
        );
      }
      index += 1;
    }
    if (!lines.length) lines.push('Link                        : ไม่มีไมค์');
    return lines;
  }

  function renderLinkBadge() {
    const el = $('#link-badge');
    if (!el) return;

    let worst = null;
    for (const mic of state.mics.values()) {
      if (!mic.net) continue;
      const score = (mic.net.type === 'relay' ? 1000 : 0) + (mic.net.rttMs || 0);
      if (!worst || score > worst.score) worst = { ...mic.net, score };
    }

    if (!worst) {
      el.classList.add('hidden');
      return;
    }

    const label = CANDIDATE_LABEL[worst.type] || String(worst.type).toUpperCase();
    const parts = [label];
    if (typeof worst.rttMs === 'number') parts.push(`${worst.rttMs} ms`);
    if (typeof worst.totalMs === 'number' && worst.totalMs > 0) {
      parts.push(`~${worst.totalMs} ms รวม`);
    } else if (typeof worst.bufferMs === 'number') {
      parts.push(`buf ${worst.bufferMs}`);
    }

    el.textContent = parts.join(' · ');
    el.classList.remove('hidden', 'good', 'warn', 'bad');

    const total = worst.totalMs || 0;
    if (worst.type === 'relay' || (worst.rttMs || 0) > 120 || total > 260) el.classList.add('bad');
    else if (worst.type !== 'host' || (worst.rttMs || 0) > 40 || total > 150) el.classList.add('warn');
    else el.classList.add('good');
  }

  async function pollLinkStats() {
    for (const [peerId, call] of state.calls) {
      const pc = call && call.peerConnection;
      const mic = state.mics.get(peerId);
      if (!pc || !mic) continue;

      let stats;
      try {
        stats = await pc.getStats();
      } catch {
        continue;
      }

      const byId = new Map();
      stats.forEach((r) => byId.set(r.id, r));

      let pair = null;
      stats.forEach((r) => {
        if (r.type !== 'candidate-pair') return;
        if (r.nominated) pair = r;
        else if (!pair && (r.selected || r.state === 'succeeded')) pair = r;
      });

      let type = 'unknown';
      let local = '';
      let remote = '';
      let rttMs = null;

      if (pair) {
        const l = byId.get(pair.localCandidateId);
        const r = byId.get(pair.remoteCandidateId);
        type = (l && l.candidateType) || 'unknown';
        local = (l && (l.address || l.ip)) || '';
        remote = (r && (r.address || r.ip)) || '';
        if (typeof pair.currentRoundTripTime === 'number') {
          rttMs = Math.round(pair.currentRoundTripTime * 1000);
        }
      }

      let bufferMs = null;
      let lost = 0;
      let concealed = 0;
      let totalSamples = 0;

      stats.forEach((r) => {
        if (r.type !== 'inbound-rtp' || r.kind !== 'audio') return;
        if (r.jitterBufferEmittedCount) {
          bufferMs = Math.round((r.jitterBufferDelay / r.jitterBufferEmittedCount) * 1000);
        }
        lost = r.packetsLost || 0;
        concealed = r.concealedSamples || 0;
        totalSamples = r.totalSamplesReceived || 0;
      });

      // ---- auto-tune jitter buffer: เน็ตดีลดลง / มีเสียงขาดเพิ่มขึ้น ----
      const baseTarget = clamp(Number(CFG.jitterBuffer ?? 0.1), 0.03, 0.5);
      let tune = mic.tune || baseTarget;
      let concealedRate = null;

      if (mic.prevSamples && totalSamples > mic.prevSamples.total) {
        const dConcealed = concealed - mic.prevSamples.concealed;
        const dTotal = totalSamples - mic.prevSamples.total;
        concealedRate = dTotal > 0 ? dConcealed / dTotal : 0;

        if (concealedRate > 0.004) {
          tune = Math.min(0.25, tune + 0.03);
          mic.cleanTicks = 0;
        } else {
          mic.cleanTicks = (mic.cleanTicks || 0) + 1;
          if (mic.cleanTicks >= 2) {
            tune = Math.max(0.04, tune - 0.01);
            mic.cleanTicks = 0;
          }
        }
        mic.tune = tune;
      }
      mic.prevSamples = { concealed, total: totalSamples };

      // ความหน่วงฝั่งทีวี (audio output ของ Tizen/ระบบปฏิบัติการ)
      const ctx = state.audio && state.audio.ctx;
      const baseMs =
        ctx && typeof ctx.baseLatency === 'number' && ctx.baseLatency > 0
          ? Math.round(ctx.baseLatency * 1000)
          : null;
      const outputMs =
        ctx && typeof ctx.outputLatency === 'number' && ctx.outputLatency > 0
          ? Math.round(ctx.outputLatency * 1000)
          : null;

      const totalMs = Math.round(
        (rttMs || 0) / 2 + (bufferMs || 0) + (outputMs || 0) + (baseMs || 0)
      );

      mic.net = {
        type,
        local,
        remote,
        rttMs,
        bufferMs,
        lost,
        baseMs,
        outputMs,
        totalMs,
        tuneTarget: Math.round(tune * 1000),
        concealedRate,
        at: Date.now(),
      };
    }

    renderLinkBadge();
  }

  function addMic(peerId, stream) {
    const audio = ensureAudio();
    if (!audio) return;
    if (state.mics.has(peerId)) removeMic(peerId);

    // ต้องให้ <audio> เล่นก่อนเสมอ
    // ไม่งั้น Chrome/Tizen จะให้ MediaStreamAudioSourceNode ที่เงียบสนิท
    const audioEl = document.createElement('audio');
    audioEl.srcObject = stream;
    audioEl.autoplay = true;
    audioEl.playsInline = true;
    audioEl.volume = 0.0001;
    audioEl.style.display = 'none';
    document.body.appendChild(audioEl);

    const started = audioEl.play();
    if (started && typeof started.catch === 'function') started.catch(() => {});

    const src = audio.ctx.createMediaStreamSource(stream);
    const highpass = audio.ctx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = 90;

    const gain = audio.ctx.createGain();
    gain.gain.value = clamp(Number(CFG.micGain ?? 1), 0, 2);

    const analyser = audio.ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.65;
    const bins = new Float32Array(analyser.frequencyBinCount);

    const notch = makeNotchBank(audio.ctx);

    // ประตูเสียง (proximity gate): รับเฉพาะเสียงที่ดังพอ = คนที่อยู่ใกล้ไมค์
    const gate = audio.ctx.createGain();
    gate.gain.value = 1;

    const send = audio.ctx.createGain();
    send.gain.value = 1;

    src.connect(highpass);
    highpass.connect(notch.input);
    notch.output.connect(gate);
    gate.connect(gain);
    gain.connect(audio.master);
    gain.connect(send);
    send.connect(audio.convolver);
    // วัดระดับก่อนเกต เพื่อให้มิเตอร์/ตัวตัดเสียงยังทำงานตอนเกตปิด
    notch.output.connect(analyser);

    state.mics.set(peerId, {
      src,
      highpass,
      gain,
      gate,
      gateDb: Number(CFG.gateDb ?? -42),
      gateOn: true,
      gateUntil: 0,
      analyser,
      bins,
      notch,
      ctx: audio.ctx,
      send,
      stream,
      audioEl,
      name: 'ไมค์',
      el: null,
    });
  }

  function attachMic(peerId, stream) {
    addMic(peerId, stream);
    renderMics();
    broadcastMics();
    unlockAudio();

    // ลด jitter buffer หลัง SDP นิ่งแล้ว
    setTimeout(() => tuneReceiver(peerId), 300);
    setTimeout(() => tuneReceiver(peerId), 1500);
  }

  /**
   * ปลดล็อกเสียงเมื่อมีการกดปุ่มบนรีโมท
   * เบราว์เซอร์/Tizen ไม่อนุญาตให้เล่นเสียงก่อนมี user gesture
   */
  function unlockAudio() {
    const audio = ensureAudio();
    if (audio && audio.ctx.state === 'suspended') {
      audio.ctx.resume().catch(() => {});
    }
    for (const mic of state.mics.values()) {
      if (!mic.audioEl) continue;
      const started = mic.audioEl.play();
      if (started && typeof started.catch === 'function') started.catch(() => {});
    }
  }

  function removeMic(peerId) {
    const mic = state.mics.get(peerId);
    if (!mic) return;
    try {
      mic.src.disconnect();
      mic.highpass.disconnect();
      mic.gain.disconnect();
      mic.send.disconnect();
      if (mic.gate) mic.gate.disconnect();
      if (mic.notch) {
        mic.notch.input.disconnect();
        mic.notch.output.disconnect();
      }
    } catch {
      /* ignore */
    }
    try {
      if (mic.audioEl) {
        mic.audioEl.pause();
        mic.audioEl.srcObject = null;
        mic.audioEl.remove();
      }
    } catch {
      /* ignore */
    }
    state.mics.delete(peerId);
  }

  function setMicGain(value) {
    const gain = clamp(value, 0, 2);
    for (const mic of state.mics.values()) {
      mic.gain.gain.value = gain;
    }
  }

  /* ------------------------------------------------------------------ */
  /* PeerJS                                                              */
  /* ------------------------------------------------------------------ */

  function peerIdFor(room) {
    return `tvk1-${room}-tv`;
  }

  function setPeerBadge(kind, text) {
    const el = $('#peer-state');
    if (!el) return;
    el.className = `peer-state${kind ? ' ' + kind : ''}`;
    el.textContent = text;
  }

  /* ---------------- SDP munging (ลด algorithmic delay ของ Opus) ---------------- */

  /**
   * แก้ SDP ก่อน setLocalDescription:
   *  - ptime/maxptime = 10 ms (จาก 20) → ลด packetization delay ~10 ms
   *  - stereo=0 (เสียงไมค์เป็น mono อยู่แล้ว ลด overhead)
   *  - usedtx=0 (กันเสียงหายตอนเงียบ)
   */
  function lowLatencySdp(sdp) {
    let out = sdp;

    out = out.replace(/a=fmtp:(\d+)([^\r\n]*)/g, (line, pt, rest) => {
      if (!/useinbandfec|minptime|usedtx|stereo=/.test(rest)) return line;

      let params = rest.trim();
      params = params.replace(/minptime=\d+/, 'minptime=10');
      if (!/minptime=/.test(params)) params += ';minptime=10';
      params = params
        .replace(/stereo=\d+/, 'stereo=0')
        .replace(/sprop-stereo=\d+/, 'sprop-stereo=0');
      params = params.replace(/usedtx=\d+/, 'usedtx=0');
      if (!/usedtx=/.test(params)) params += ';usedtx=0';

      return `a=fmtp:${pt} ${params}`;
    });

    out = out.replace(/a=ptime:\d+/g, 'a=ptime:10');
    out = out.replace(/a=maxptime:\d+/g, 'a=maxptime:10');

    if (!/a=ptime:10/.test(out)) {
      out = out.replace(/(a=(?:sendrecv|sendonly|recvonly|inactive)\r?\n)/g, '$1a=ptime:10\r\n');
    }

    return out;
  }

  function startPeer() {
    if (typeof window.Peer === 'undefined') {
      setPeerBadge('err', 'ไม่พบ PeerJS');
      return;
    }

    if (state.peer) {
      try {
        state.peer.destroy();
      } catch {
        /* ignore */
      }
      state.peer = null;
    }

    state.peerState = 'connecting';
    setPeerBadge('', 'กำลังเชื่อมต่อ server…');

    let peer;
    try {
      peer = new window.Peer(peerIdFor(state.room), {
        debug: 0,
        config: {
          iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
        },
      });
    } catch (err) {
      state.peerState = 'error';
      setPeerBadge('err', 'สร้าง Peer ไม่ได้');
      return;
    }

    state.peer = peer;

    peer.on('open', (id) => {
      state.peerState = 'ok';
      setPeerBadge('ok', 'พร้อมรับไมค์');
      renderDiag();
      console.log('[peer] open', id);
    });

    peer.on('call', (call) => {
      if (SDP_LOW_LATENCY && call.options) call.options.sdpTransform = lowLatencySdp;
      state.calls.set(call.peer, call);
      try {
        call.answer(); // รับเสียงอย่างเดียว ไม่ส่งอะไรกลับ
      } catch (err) {
        console.warn('[peer] answer failed', err);
      }

      call.on('stream', (stream) => {
        console.log('[peer] stream from', call.peer);
        attachMic(call.peer, stream);
      });

      const drop = () => {
        removeMic(call.peer);
        renderMics();
      };
      call.on('close', drop);
      call.on('error', drop);
    });

    peer.on('connection', (conn) => {
      state.conns.set(conn.peer, conn);

      conn.on('open', () => {
        sendTo(conn, {
          type: 'state',
          room: state.room,
          queue: state.queue,
          now: state.now,
          mics: micNames(),
        });
        broadcastMics();
      });

      conn.on('data', (data) => {
        try {
          handlePhoneMessage(conn, data);
        } catch (err) {
          console.warn('[peer] phone message error', err);
        }
      });

      const drop = () => {
        state.conns.delete(conn.peer);
      };
      conn.on('close', drop);
      conn.on('error', drop);
    });

    peer.on('disconnected', () => {
      setPeerBadge('', 'ขาดการเชื่อมต่อ กำลังต่อใหม่…');
      try {
        peer.reconnect();
      } catch {
        /* ignore */
      }
    });

    peer.on('close', () => {
      state.peerState = 'idle';
      setPeerBadge('', 'ปิดการเชื่อมต่อ');
    });

    peer.on('error', (err) => {
      const type = err && err.type ? err.type : 'unknown';
      console.warn('[peer] error', type, err);

      if (type === 'unavailable-id') {
        // รหัสห้องชนกับคนอื่น → สุ่มใหม่
        setPeerBadge('err', 'รหัสห้องซ้ำ กำลังสุ่มใหม่…');
        state.room = newRoomCode();
        STORE.set('room', state.room);
        renderRoom();
        setTimeout(startPeer, 800);
        return;
      }

      if (type === 'peer-unavailable') {
        return; // มือถือพิมพ์รหัสผิด ไม่ใช่ปัญหาของทีวี
      }

      if (type === 'network' || type === 'server-error' || type === 'socket-error') {
        state.peerState = 'error';
        setPeerBadge('err', 'ต่อ server ไม่ได้ (ตรวจอินเทอร์เน็ต)');
        return;
      }

      setPeerBadge('err', `ข้อผิดพลาด: ${type}`);
    });
  }

  function sendTo(conn, payload) {
    try {
      if (conn && conn.open) conn.send(payload);
    } catch (err) {
      console.warn('[peer] send failed', err);
    }
  }

  function broadcast(payload) {
    for (const conn of state.conns.values()) sendTo(conn, payload);
  }

  function micNames() {
    return [...state.mics.entries()].map(([peerId, mic]) => ({
      peerId,
      name: mic.name,
    }));
  }

  function broadcastMics() {
    broadcast({ type: 'mics', mics: micNames() });
  }

  /* ------------------------------------------------------------------ */
  /* Messages from phone                                                 */
  /* ------------------------------------------------------------------ */

  function sanitizeItem(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const id = String(raw.id || '').trim();
    if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return null;
    return {
      id,
      title: String(raw.title || 'ไม่ทราบชื่อเพลง').slice(0, 160),
      channel: String(raw.channel || '').slice(0, 120),
      duration: String(raw.duration || '').slice(0, 16),
      by: String(raw.by || '').slice(0, 24),
    };
  }

  function handlePhoneMessage(conn, msg) {
    if (!msg || typeof msg !== 'object') return;

    switch (msg.type) {
      case 'hello':
      case 'name': {
        const mic = state.mics.get(conn.peer);
        if (mic) {
          mic.name = String(msg.name || 'ไมค์').slice(0, 20);
          renderMics();
          broadcastMics();
        }
        break;
      }

      case 'add': {
        const item = sanitizeItem(msg.item);
        if (!item) return;
        if (state.queue.length >= 40) state.queue.shift();
        state.queue.push(item);
        persistQueue();
        renderQueue();
        broadcastState();
        toast(`เพิ่มเพลง: ${item.title}`);
        break;
      }

      case 'remove': {
        const index = Number(msg.index);
        if (Number.isInteger(index) && index >= 0 && index < state.queue.length) {
          state.queue.splice(index, 1);
          persistQueue();
          renderQueue();
          broadcastState();
        }
        break;
      }

      case 'play': {
        const index = Number(msg.index);
        if (Number.isInteger(index) && index >= 0 && index < state.queue.length) {
          playIndex(index);
        }
        break;
      }

      case 'reaction': {
        floatEmoji(String(msg.emoji || '👏').slice(0, 4));
        break;
      }

      case 'control': {
        if (msg.action === 'next') nextSong();
        else if (msg.action === 'pause') togglePlay(true);
        else if (msg.action === 'play') togglePlay(false);
        else if (msg.action === 'toggle') togglePlay();
        break;
      }

      case 'request-state': {
        sendTo(conn, {
          type: 'state',
          room: state.room,
          queue: state.queue,
          now: state.now,
          mics: micNames(),
        });
        break;
      }

      case 'jitter': {
        state.jitterTarget = clamp(Number(msg.value), 0, 0.5);
        for (const peerId of state.calls.keys()) {
          try {
            tuneReceiver(peerId);
          } catch {
            /* ignore */
          }
        }
        break;
      }

      case 'gate': {
        // 0 = รับไกล (−55 dB) … 100 = ชิดปากมาก (−10 dB)
        const value = clamp(Number(msg.value), 0, 100);
        const threshold = -55 + value * 0.45;
        state.gateDb = threshold;
        const mic = state.mics.get(conn.peer);
        if (mic) mic.gateDb = threshold;
        break;
      }

      default:
        break;
    }
  }

  function broadcastState() {
    broadcast({
      type: 'state',
      room: state.room,
      queue: state.queue,
      now: state.now,
      mics: micNames(),
    });
  }

  function persistQueue() {
    STORE.set('queue', state.queue.slice(0, 40));
  }

  /* ------------------------------------------------------------------ */
  /* YouTube player                                                      */
  /* ------------------------------------------------------------------ */

  function ensurePlayer() {
    if (state.player && state.playerReady) return Promise.resolve(state.player);
    if (state.playerPromise) return state.playerPromise;

    state.playerPromise = new Promise((resolve, reject) => {
      let settled = false;

      const create = () => {
        if (settled) return;
        try {
          state.player = new window.YT.Player('yt', {
            width: '100%',
            height: '100%',
            videoId: '',
            playerVars: {
              autoplay: 1,
              controls: 0,
              disablekb: 1,
              modestbranding: 1,
              rel: 0,
              playsinline: 1,
              iv_load_policy: 3,
              origin: window.location.origin,
            },
            events: {
              onReady: () => {
                state.playerReady = true;
                state.player.setVolume(state.volume);
                settled = true;
                resolve(state.player);
              },
              onStateChange: onPlayerState,
              onError: onPlayerError,
            },
          });
        } catch (err) {
          settled = true;
          reject(err);
        }
      };

      if (window.YT && window.YT.Player) {
        create();
        return;
      }

      window.onYouTubeIframeAPIReady = create;

      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.onerror = () => {
        settled = true;
        reject(new Error('โหลด YouTube ไม่ได้'));
      };
      document.head.appendChild(script);

      setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error('YouTube ใช้เวลานานเกินไป'));
        }
      }, 15000);
    }).catch((err) => {
      state.playerPromise = null;
      throw err;
    });

    return state.playerPromise;
  }

  const YT_ENDED = 0;
  const YT_PLAYING = 1;
  const YT_PAUSED = 2;

  function onPlayerState(event) {
    if (event.data === YT_ENDED) nextSong();
    if (event.data === YT_PLAYING) {
      document.body.dataset.mode = 'playing';
      state.mode = 'playing';
    }
  }

  function onPlayerError(event) {
    console.warn('[yt] error', event.data);
    toast('เพลงนี้เล่นไม่ได้ — ข้ามไปเพลงถัดไป');
    setTimeout(nextSong, 1400);
  }

  function playVideo(item) {
    $('#now-title').textContent = item.title || 'กำลังเล่น';
    setMode('playing');

    ensurePlayer()
      .then((player) => {
        player.loadVideoById(item.id);
        player.setVolume(state.volume);
        player.playVideo();
      })
      .catch(() => {
        toast('เปิด YouTube ไม่ได้ — ตรวจอินเทอร์เน็ตของทีวี');
      });
  }

  function playIndex(index) {
    const item = state.queue[index];
    if (!item) return;
    state.queue.splice(index, 1);
    state.now = item;
    persistQueue();
    renderQueue();
    playVideo(item);
    broadcastState();
  }

  function nextSong() {
    if (state.queue.length) {
      playIndex(0);
      return;
    }
    stopPlayback();
  }

  function stopPlayback() {
    if (state.player && state.playerReady) {
      try {
        state.player.stopVideo();
      } catch {
        /* ignore */
      }
    }
    state.now = null;
    $('#now-title').textContent = 'พร้อมร้อง';
    setMode('idle');
    broadcastState();
  }

  function togglePlay(forcePause) {
    if (!state.player || !state.playerReady) {
      if (state.queue.length) playIndex(0);
      return;
    }
    if (!state.now) {
      if (state.queue.length) playIndex(0);
      return;
    }
    const shouldPause = typeof forcePause === 'boolean'
      ? forcePause
      : state.player.getPlayerState() === YT_PLAYING;
    if (shouldPause) state.player.pauseVideo();
    else state.player.playVideo();
  }

  /* ------------------------------------------------------------------ */
  /* UI                                                                  */
  /* ------------------------------------------------------------------ */

  function setMode(mode) {
    state.mode = mode;
    document.body.dataset.mode = mode;
    renderHints();
  }

  function renderHints() {
    const hints = $('#hints');
    if (state.mode === 'playing') {
      hints.textContent =
        'Enter เล่น/หยุด · ▸ เพลงถัดไป · ◂ เริ่มเพลงใหม่ · ▲▼ เสียง · กลับ ออก';
    } else {
      hints.textContent =
        'มือถือสแกน QR เพื่อเป็นไมค์ · Enter เริ่มเพลงแรก · ▲▼ เลื่อนคิว · กลับ ออก';
    }
  }

  function renderRoom() {
    $('#room-code').textContent = state.room;
    renderQr();
  }

  function renderQr() {
    const qrBox = $('#qr');
    const urlEl = $('#phone-url');

    if (!HAS_PHONE_BASE) {
      qrBox.innerHTML = '';
      urlEl.textContent = 'ยังไม่ได้ตั้งค่า URL หน้าเว็บมือถือ (app/config.js)';
      return;
    }

    const url = `${PHONE_BASE.replace(/\/+$/, '')}/?room=${state.room}`;

    try {
      if (typeof window.qrcode === 'function') {
        const qr = window.qrcode(0, 'M');
        qr.addData(url);
        qr.make();
        qrBox.innerHTML = qr.createSvgTag({ cellSize: 8, margin: 0, scalable: true });
      }
    } catch (err) {
      console.warn('[qr] render failed', err);
      qrBox.innerHTML = '';
    }

    urlEl.textContent = url.replace(/^https?:\/\//, '');
  }

  function renderQueue() {
    const list = $('#queue');
    const empty = $('#queue-empty');
    list.innerHTML = '';

    $('#queue-count').textContent = String(state.queue.length);

    if (!state.queue.length) {
      empty.classList.remove('hidden');
      return;
    }
    empty.classList.add('hidden');

    state.queue.slice(0, 6).forEach((item, index) => {
      const li = document.createElement('li');
      if (index === 0) li.className = 'next';
      li.innerHTML = `
        <span class="idx">${index === 0 ? '▶' : index + 1}</span>
        <span class="meta">
          <span class="song">${escapeHtml(item.title)}</span>
          <span class="by">${escapeHtml(item.channel || item.by || '')}</span>
        </span>
        <span class="dur">${escapeHtml(item.duration || '')}</span>`;
      list.appendChild(li);
    });

    if (state.queue.length > 6) {
      const li = document.createElement('li');
      li.style.background = 'transparent';
      li.style.border = 'none';
      li.innerHTML = `<span class="idx">+${state.queue.length - 6}</span>
        <span class="meta"><span class="by">เพลงที่เหลือในคิว</span></span>`;
      list.appendChild(li);
    }
  }

  function renderMics() {
    const box = $('#mic-chips');
    box.innerHTML = '';

    for (const [peerId, mic] of state.mics) {
      const chip = document.createElement('div');
      chip.className = 'chip';
      chip.innerHTML = `<span class="chip-name">${escapeHtml(mic.name)}</span>
        <span class="chip-meter"><i></i></span>`;
      box.appendChild(chip);
      mic.el = chip.querySelector('i');
    }
  }

  function levelLoop() {
    const now = performance.now();

    for (const mic of state.mics.values()) {
      if (!mic.analyser) continue;

      const buffer = new Float32Array(mic.analyser.fftSize);
      mic.analyser.getFloatTimeDomainData(buffer);
      let sum = 0;
      for (let i = 0; i < buffer.length; i += 1) sum += buffer[i] * buffer[i];
      const rms = Math.sqrt(sum / buffer.length);

      if (mic.el) mic.el.style.width = `${Math.min(100, rms * 420).toFixed(1)}%`;

      // proximity gate — เปิดเฉพาะเมื่อมีเสียงดังพอ (คนใกล้ไมค์)
      if (mic.gate) {
        const db = 20 * Math.log10(rms + 1e-9);
        if (db > mic.gateDb + 4) mic.gateUntil = now + 160;
        const shouldOpen = db > mic.gateDb - 2 || now < mic.gateUntil;

        if (shouldOpen !== mic.gateOn) {
          mic.gateOn = shouldOpen;
          mic.gate.gain.setTargetAtTime(
            shouldOpen ? 1 : 0.00005,
            mic.ctx.currentTime,
            shouldOpen ? 0.006 : 0.035
          );
        }
      }
    }
    requestAnimationFrame(levelLoop);
  }

  function floatEmoji(emoji) {
    const el = document.createElement('div');
    el.className = 'emoji';
    el.textContent = emoji;
    el.style.left = `${8 + Math.random() * 84}%`;
    el.style.animationDelay = `${Math.random() * 0.25}s`;
    $('#fx').appendChild(el);
    setTimeout(() => el.remove(), 3200);
  }

  function updateProgress() {
    if (state.mode !== 'playing' || !state.player || !state.playerReady) return;
    try {
      const current = state.player.getCurrentTime() || 0;
      const total = state.player.getDuration() || 0;
      const pct = total > 0 ? clamp((current / total) * 100, 0, 100) : 0;
      $('#progress-bar').style.width = `${pct}%`;
    } catch {
      /* ignore */
    }
  }

  /* ------------------------------------------------------------------ */
  /* Diagnostics                                                         */
  /* ------------------------------------------------------------------ */

  function renderDiag() {
    if (!state.diagOpen) return;
    const lines = [
      'TV KARAOKE — DIAGNOSTICS',
      '─────────────────────────────',
      `Version                    : ${VERSION}`,
      `WebRTC (RTCPeerConnection) : ${window.RTCPeerConnection ? 'YES' : 'NO'}`,
      `Web Audio API              : ${window.AudioContext || window.webkitAudioContext ? 'YES' : 'NO'}`,
      `Tizen runtime              : ${window.tizen ? 'YES' : 'NO (browser)'}`,
      '',
      `Room code                  : ${state.room}`,
      `Peer ID                    : ${peerIdFor(state.room)}`,
      `Peer state                 : ${state.peerState}`,
      `Data connections           : ${state.conns.size}`,
      `Mics connected             : ${state.mics.size}`,
      `Mic gain                   : ${Number(CFG.micGain ?? 1).toFixed(2)}`,
      `Jitter buffer target       : ${Math.round(state.jitterTarget * 1000)} ms`,
      `Echo guard                 : ${ECHO_GUARD ? `on (${activeNotches()} notch)` : 'off'}`,
      `SDP low-latency            : ${SDP_LOW_LATENCY ? 'on (Opus 10 ms)' : 'off'}`,
      `Gate threshold             : ${Math.round(state.gateDb)} dB`,
      ...micNetLines(),
      `AudioContext               : ${state.audio ? state.audio.ctx.state : 'not created'}`,
      '',
      `YouTube API                : ${window.YT && window.YT.Player ? 'loaded' : 'not loaded'}`,
      `Player ready               : ${state.playerReady ? 'YES' : 'NO'}`,
      `Now playing                : ${state.now ? state.now.title : '—'}`,
      `Queue length               : ${state.queue.length}`,
      '',
      `Phone base URL             : ${HAS_PHONE_BASE ? PHONE_BASE : '(ยังไม่ได้ตั้งค่าใน config.js)'}`,
      '',
      'กด D หรือ Info อีกครั้งเพื่อปิด',
    ];
    $('#diag').textContent = lines.join('\n');
  }

  function toggleDiag() {
    state.diagOpen = !state.diagOpen;
    $('#diag').classList.toggle('hidden', !state.diagOpen);
    renderDiag();
  }

  /* ------------------------------------------------------------------ */
  /* Remote / keyboard                                                   */
  /* ------------------------------------------------------------------ */

  function registerTvKeys() {
    try {
      const device = window.tizen && window.tizen.tvinputdevice;
      if (!device || !device.registerKey) return;
      const keys = [
        'MediaPlayPause',
        'MediaPlay',
        'MediaPause',
        'MediaStop',
        'MediaFastForward',
        'MediaRewind',
        'Info',
        'ColorF0Red',
        'VolumeUp',
        'VolumeDown',
      ];
      keys.forEach((key) => {
        try {
          device.registerKey(key);
        } catch {
          /* บางรุ่นไม่มีปุ่มนี้ */
        }
      });
    } catch {
      /* ไม่ใช่ทีวี */
    }
  }

  function exitApp() {
    try {
      if (window.tizen && window.tizen.application) {
        window.tizen.application.getCurrentApplication().exit();
        return;
      }
    } catch {
      /* ignore */
    }
    window.close();
  }

  function onKeyDown(event) {
    const key = event.keyCode;

    unlockAudio();

    // ปิด diagnostics ก่อน
    if (state.diagOpen) {
      if (key === 10009 || key === 27 || key === 68 || key === 457) {
        toggleDiag();
      }
      event.preventDefault();
      return;
    }

    if (key === 68) { // D
      toggleDiag();
      return;
    }

    if (key === 10009) { // Back
      if (state.mode === 'playing') stopPlayback();
      else exitApp();
      return;
    }

    if (key === 13 || key === 415) { // Enter / Play
      if (state.mode === 'playing') togglePlay();
      else if (state.queue.length) playIndex(0);
      return;
    }

    if (key === 19 || key === 179) { // Pause / PlayPause
      togglePlay();
      return;
    }

    if (key === 39) { // Right → เพลงถัดไป
      if (state.mode === 'playing') nextSong();
      return;
    }

    if (key === 37) { // Left → เริ่มเพลงใหม่
      if (state.player && state.playerReady) {
        try {
          state.player.seekTo(0, true);
        } catch {
          /* ignore */
        }
      }
      return;
    }

    if (key === 38) { // Up → เพิ่มเสียง
      state.volume = clamp(state.volume + 5, 0, 100);
      if (state.player && state.playerReady) state.player.setVolume(state.volume);
      toast(`เสียงเพลง ${state.volume}%`);
      return;
    }

    if (key === 40) { // Down → ลดเสียง
      state.volume = clamp(state.volume - 5, 0, 100);
      if (state.player && state.playerReady) state.player.setVolume(state.volume);
      toast(`เสียงเพลง ${state.volume}%`);
      return;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Boot                                                                */
  /* ------------------------------------------------------------------ */

  function boot() {
    const badge = $('#app-version');
    if (badge) badge.textContent = `v${VERSION}`;

    renderRoom();
    renderQueue();
    renderMics();
    renderHints();
    registerTvKeys();
    setPeerBadge('', 'กำลังเชื่อมต่อ server…');

    startPeer();
    requestAnimationFrame(levelLoop);
    setInterval(updateProgress, 400);

    // งานเบา ๆ ทุก 250ms: ตัดเสียงหวีด + ยืนยันค่า jitter buffer
    setInterval(() => {
      for (const mic of state.mics.values()) {
        try {
          suppressHowl(mic);
        } catch {
          /* ignore */
        }
      }
      for (const peerId of state.calls.keys()) {
        try {
          tuneReceiver(peerId);
        } catch {
          /* ignore */
        }
      }
    }, 250);

    // วัดเส้นทาง/ดีเลย์ทุก 2 วินาที
    setInterval(pollLinkStats, 2000);

    document.addEventListener('keydown', onKeyDown);

    document.addEventListener('visibilitychange', () => {
      if (document.hidden && state.audio) {
        state.audio.ctx.suspend().catch(() => {});
      } else if (!document.hidden && state.audio) {
        state.audio.ctx.resume().catch(() => {});
      }
    });

    window.addEventListener('beforeunload', () => {
      try {
        if (state.peer) state.peer.destroy();
      } catch {
        /* ignore */
      }
    });

    // ถ้าเปิดในเบราว์เซอร์ (ไม่ใช่ทีวี) ให้แสดง diag ได้ด้วยคีย์ D
    if (!HAS_PHONE_BASE) {
      toast('ตั้งค่า phoneBase ใน app/config.js ก่อนใช้งานจริง');
    }

    if (QUERY.get('debug') === '1') {
      window.__KARAOKE = {
        state,
        play(item) { state.now = item; playVideo(item); },
        add(item) { handlePhoneMessage({ peer: 'debug', open: true, send() {} }, { type: 'add', item }); },
        next: nextSong,
        stop: stopPlayback,
      };
      console.log('[debug] hooks enabled');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
