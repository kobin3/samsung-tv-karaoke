'use strict';

/* ==========================================================================
   Karaoke Mic — หน้าเว็บมือถือ (static, host ฟรี)
   ทำงานคู่กับแอปทีวีผ่าน PeerJS + WebRTC (เสียงวิ่ง P2P ใน LAN)
   ========================================================================== */

(function () {
  const $ = (sel) => document.querySelector(sel);
  const TV_PREFIX = 'tvk1-';

  // ?sdp=1 → ทดลอง SDP munging (Opus 10 ms, mono, ปิด DTX)
  const SDP_LOW_LATENCY = (() => {
    try {
      return new URLSearchParams(window.location.search).get('sdp') === '1';
    } catch {
      return false;
    }
  })();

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

  const S = {
    room: '',
    peer: null,
    peerId: '',
    conn: null,
    call: null,
    stream: null,
    muted: false,
    connected: false,
    queue: [],
    now: null,
    name: (() => {
      try {
        return localStorage.getItem('karaoke.name') || '';
      } catch {
        return '';
      }
    })(),
    retryTimer: null,
    wakeLock: null,
    rc: null,
    meter: null,
    sens: (() => {
      try {
        const raw = localStorage.getItem('karaoke.sens');
        if (raw === null) return 55;
        const saved = Number(raw);
        return Number.isFinite(saved) && saved >= 0 && saved <= 100 ? saved : 55;
      } catch {
        return 55;
      }
    })(),
    jitter: (() => {
      try {
        const raw = localStorage.getItem('karaoke.jitter');
        if (raw === null) return 0.05;
        const saved = Number(raw);
        return Number.isFinite(saved) && saved >= 0 && saved <= 0.5 ? saved : 0.05;
      } catch {
        return 0.05;
      }
    })(),
    lowLatency: (() => {
      try {
        return localStorage.getItem('karaoke.lowlat') === '1';
      } catch {
        return false;
      }
    })(),
  };

  /* ------------------------------------------------------------------ */
  /* UI helpers                                                          */
  /* ------------------------------------------------------------------ */

  function status(kind, text) {
    const el = $('#status');
    el.className = `status${kind ? ' ' + kind : ''}`;
    el.textContent = text;
  }

  let toastTimer = null;
  function toast(message) {
    const el = $('#toast');
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
  }

  function formatSeconds(seconds) {
    const total = Number(seconds);
    if (!Number.isFinite(total) || total <= 0) return '';
    const m = Math.floor(total / 60);
    const s = Math.floor(total % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /* ------------------------------------------------------------------ */
  /* PeerJS                                                              */
  /* ------------------------------------------------------------------ */

  function tvId() {
    return `${TV_PREFIX}${S.room}-tv`;
  }

  function initPeer() {
    if (typeof window.Peer === 'undefined') {
      status('err', 'ไม่พบ PeerJS');
      return;
    }

    if (S.peer) {
      try {
        S.peer.destroy();
      } catch {
        /* ignore */
      }
    }

    status('', 'กำลังเชื่อมต่อ…');

    S.peer = new window.Peer(undefined, {
      debug: 0,
      config: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] },
    });

    S.peer.on('open', (id) => {
      S.peerId = id;
      connectToTv();
    });

    S.peer.on('disconnected', () => {
      status('', 'ขาดการเชื่อมต่อ กำลังต่อใหม่…');
      try {
        S.peer.reconnect();
      } catch {
        /* ignore */
      }
    });

    S.peer.on('close', () => {
      status('err', 'ปิดการเชื่อมต่อ');
    });

    S.peer.on('error', (err) => {
      const type = err && err.type ? err.type : 'unknown';
      console.warn('[peer] error', type, err);

      if (type === 'peer-unavailable') {
        status('err', 'ไม่พบทีวีในห้องนี้');
        toast('ตรวจรหัสห้องให้ตรงกับที่ขึ้นบนทีวี');
        return;
      }

      if (type === 'network' || type === 'server-error' || type === 'socket-error') {
        status('err', 'ต่อ server ไม่ได้');
        return;
      }

      if (type === 'browser-incompatible') {
        status('err', 'เบราว์เซอร์ไม่รองรับ WebRTC');
        return;
      }

      status('err', `ผิดพลาด: ${type}`);
    });
  }

  function connectToTv() {
    if (!S.peer || !S.peer.open) return;

    clearTimeout(S.retryTimer);

    const conn = S.peer.connect(tvId(), { reliable: true });
    S.conn = conn;

    conn.on('open', () => {
      S.connected = true;
      status('ok', 'เชื่อมต่อทีวีแล้ว');
      send({ type: 'hello', name: S.name || defaultName() });
      send({ type: 'request-state' });
      send({ type: 'gate', value: S.sens });
      send({ type: 'jitter', value: S.jitter });
    });

    conn.on('data', handleTvMessage);

    conn.on('close', () => {
      S.connected = false;
      status('', 'หลุดจากทีวี กำลังต่อใหม่…');
      scheduleReconnect();
    });

    conn.on('error', () => {
      scheduleReconnect();
    });
  }

  function scheduleReconnect() {
    clearTimeout(S.retryTimer);
    S.retryTimer = setTimeout(() => {
      if (!document.hidden) connectToTv();
    }, 2500);
  }

  function send(payload) {
    try {
      if (S.conn && S.conn.open) S.conn.send(payload);
    } catch (err) {
      console.warn('[send] failed', err);
    }
  }

  function defaultName() {
    return 'ไมค์';
  }

  /* ------------------------------------------------------------------ */
  /* Messages from TV                                                    */
  /* ------------------------------------------------------------------ */

  function handleTvMessage(msg) {
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'state') {
      if (Array.isArray(msg.queue)) S.queue = msg.queue;
      S.now = msg.now || null;
      renderQueue();
      renderNow();
      return;
    }

    if (msg.type === 'mics') {
      // ไม่ได้ใช้บนมือถือ แต่กัน error ไว้
      return;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Microphone                                                          */
  /* ------------------------------------------------------------------ */

  async function startMic() {
    if (S.stream) return;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      status('err', 'เบราว์เซอร์ไม่ให้ใช้ไมค์');
      toast('ต้องเปิดหน้านี้ผ่าน HTTPS เท่านั้น');
      return;
    }

    if (!S.peer || !S.peer.open) {
      toast('ยังไม่เชื่อมต่อทีวี — รอสักครู่แล้วลองใหม่');
      return;
    }

    const btn = $('#start-btn');
    btn.disabled = true;
    btn.textContent = 'กำลังเปิดไมค์…';

    try {
      const stream = await navigator.mediaDevices.getUserMedia(micConstraints());

      S.stream = stream;

      S.call = S.peer.call(tvId(), stream, SDP_LOW_LATENCY ? { sdpTransform: lowLatencySdp } : undefined);
      S.call.on('error', (err) => {
        console.warn('[call] error', err);
        toast('ส่งเสียงไม่สำเร็จ');
      });

      attachMeter(stream);
      requestWakeLock();

      btn.classList.add('hidden');
      $('#mute-btn').classList.remove('hidden');
      $('#ring').classList.add('listening');
      status('ok', 'กำลังส่งเสียง');
      toast('เริ่มเป็นไมค์แล้ว 🎤');

      send({ type: 'hello', name: S.name || defaultName() });
    } catch (err) {
      console.error(err);
      btn.disabled = false;
      btn.textContent = 'เริ่มเป็นไมค์';

      const name = err && err.name ? err.name : '';
      if (name === 'NotAllowedError') {
        toast('คุณปฏิเสธการใช้ไมค์ — อนุญาตในการตั้งค่าเว็บ');
      } else if (name === 'NotFoundError') {
        toast('ไม่พบไมโครโฟนในเครื่องนี้');
      } else {
        toast('เปิดไมค์ไม่สำเร็จ');
      }
      status('err', 'ไมค์ไม่ทำงาน');
    }
  }

  function toggleMute() {
    if (!S.stream) return;
    S.muted = !S.muted;
    S.stream.getAudioTracks().forEach((track) => {
      track.enabled = !S.muted;
    });
    const btn = $('#mute-btn');
    btn.textContent = S.muted ? 'เปิดเสียง' : 'ปิดเสียง';
    btn.classList.toggle('primary', S.muted);
    btn.classList.toggle('ghost', !S.muted);
    status(S.muted ? '' : 'ok', S.muted ? 'ปิดเสียงอยู่' : 'กำลังส่งเสียง');
  }

  function attachMeter(stream) {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      const ctx = new Ctx();
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});

      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.7;
      src.connect(analyser);

      const buffer = new Float32Array(analyser.fftSize);
      const ring = $('#ring');

      const loop = () => {
        analyser.getFloatTimeDomainData(buffer);
        let sum = 0;
        for (let i = 0; i < buffer.length; i += 1) sum += buffer[i] * buffer[i];
        const rms = Math.sqrt(sum / buffer.length);
        const level = Math.min(1, rms * 5.5);
        ring.style.setProperty('--level', level.toFixed(3));
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);

      S.meter = { ctx, src, analyser };
    } catch (err) {
      console.warn('[meter] failed', err);
    }
  }

  async function requestWakeLock() {
    try {
      if ('wakeLock' in navigator) {
        S.wakeLock = await navigator.wakeLock.request('screen');
      }
    } catch {
      /* ไม่เป็นไร */
    }
  }

  /* ------------------------------------------------------------------ */
  /* Queue                                                               */
  /* ------------------------------------------------------------------ */

  function renderQueue() {
    $('#q-count').textContent = String(S.queue.length);
    const list = $('#q-list');
    const empty = $('#q-empty');

    list.innerHTML = '';

    if (!S.queue.length) {
      empty.classList.remove('hidden');
      return;
    }
    empty.classList.add('hidden');

    S.queue.forEach((item, index) => {
      const li = document.createElement('li');
      li.className = 'q-item';
      li.innerHTML = `
        <span class="n">${index + 1}</span>
        <span class="q-meta">
          <span class="q-title">${escapeHtml(item.title)}</span>
          <span class="q-sub">${escapeHtml(item.channel || item.by || '')}</span>
        </span>
        <button class="q-play" data-play="${index}">เล่นเลย</button>
        <button class="q-btn" data-remove="${index}" aria-label="ลบ">✕</button>`;
      list.appendChild(li);
    });
  }

  function renderNow() {
    const card = $('#now-card');
    if (S.now && S.now.title) {
      card.classList.remove('hidden');
      $('#now-title').textContent = S.now.title;
    } else {
      card.classList.add('hidden');
    }
  }

  /* ------------------------------------------------------------------ */
  /* YouTube helpers                                                     */
  /* ------------------------------------------------------------------ */

  function parseVideoId(input) {
    const text = String(input || '').trim();
    if (/^[A-Za-z0-9_-]{11}$/.test(text)) return text;
    const match = text.match(
      /(?:v=|\/shorts\/|youtu\.be\/|\/embed\/|\/live\/|\/v\/)([A-Za-z0-9_-]{11})/
    );
    return match ? match[1] : null;
  }

  async function lookupTitle(id) {
    const watchUrl = `https://www.youtube.com/watch?v=${id}`;
    try {
      const res = await fetch(
        `https://noembed.com/embed?url=${encodeURIComponent(watchUrl)}`,
        { signal: AbortSignal.timeout(6000) }
      );
      if (res.ok) {
        const json = await res.json();
        if (json && json.title) {
          return { title: json.title, channel: json.author_name || '' };
        }
      }
    } catch {
      /* ลองตัวถัดไป */
    }

    try {
      const res = await fetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`,
        { signal: AbortSignal.timeout(6000) }
      );
      if (res.ok) {
        const json = await res.json();
        if (json && json.title) {
          return { title: json.title, channel: json.author_name || '' };
        }
      }
    } catch {
      /* ignore */
    }

    return { title: `YouTube ${id}`, channel: '' };
  }

  const PIPED_INSTANCES = [
    'https://pipedapi.kavin.rocks',
    'https://pipedapi.adminforge.de',
    'https://pipedapi.reallyaweso.me',
  ];

  const INVIDIOUS_INSTANCES = ['https://inv.nadeko.net', 'https://invidious.nerdvpn.de'];

  async function searchRemote(query) {
    const q = encodeURIComponent(query);

    for (const base of PIPED_INSTANCES) {
      try {
        const res = await fetch(`${base}/search?q=${q}&filter=music_songs`, {
          signal: AbortSignal.timeout(6000),
        });
        if (!res.ok) continue;
        const json = await res.json();
        const items = (json.items || [])
          .filter((it) => it.url && String(it.url).includes('v='))
          .map((it) => {
            const id = String(it.url).split('v=')[1].slice(0, 11);
            return {
              id,
              title: it.title || '',
              channel: it.uploaderName || '',
              duration: formatSeconds(it.duration),
            };
          })
          .filter((it) => /^[A-Za-z0-9_-]{11}$/.test(it.id));

        if (items.length) return items;
      } catch {
        /* ลองตัวถัดไป */
      }
    }

    for (const base of INVIDIOUS_INSTANCES) {
      try {
        const res = await fetch(
          `${base}/api/v1/search?q=${q}&type=video`,
          { signal: AbortSignal.timeout(6000) }
        );
        if (!res.ok) continue;
        const json = await res.json();
        const items = (Array.isArray(json) ? json : [])
          .map((it) => ({
            id: it.videoId,
            title: it.title || '',
            channel: it.author || '',
            duration: formatSeconds(it.lengthSeconds),
          }))
          .filter((it) => /^[A-Za-z0-9_-]{11}$/.test(it.id));

        if (items.length) return items;
      } catch {
        /* ลองตัวถัดไป */
      }
    }

    return [];
  }

  function renderResults(items) {
    const box = $('#results');
    const note = $('#search-note');
    box.innerHTML = '';

    if (!items.length) return;

    note.classList.add('hidden');

    items.slice(0, 12).forEach((item) => {
      const row = document.createElement('div');
      row.className = 'result';
      row.innerHTML = `
        <img src="https://i.ytimg.com/vi/${item.id}/mqdefault.jpg" alt="" loading="lazy">
        <span class="r-meta">
          <span class="r-title">${escapeHtml(item.title)}</span>
          <span class="r-sub">${escapeHtml(item.channel)}${item.duration ? ' · ' + item.duration : ''}</span>
        </span>
        <span class="r-add">＋</span>`;
      row.addEventListener('click', () => {
        addSong(item);
        row.remove();
      });
      box.appendChild(row);
    });
  }

  function addSong(item) {
    send({
      type: 'add',
      item: {
        id: item.id,
        title: item.title,
        channel: item.channel || '',
        duration: item.duration || '',
        by: S.name || defaultName(),
      },
    });
    toast('ส่งเข้าคิวแล้ว');
  }

  /* ------------------------------------------------------------------ */
  /* Input handling                                                      */
  /* ------------------------------------------------------------------ */

  async function handleAdd() {
    const input = $('#song-input');
    const raw = input.value.trim();
    if (!raw) return;

    const directId = parseVideoId(raw);
    if (directId) {
      input.value = '';
      toast('กำลังดึงชื่อเพลง…');
      const info = await lookupTitle(directId);
      addSong({ id: directId, title: info.title, channel: info.channel, duration: '' });
      return;
    }

    const note = $('#search-note');
    note.classList.remove('hidden');
    note.textContent = 'กำลังค้นหา…';

    const items = await searchRemote(raw);

    if (!items.length) {
      note.textContent =
        'ค้นหาอัตโนมัติไม่สำเร็จ — เปิด YouTube แล้วคัดลอกลิงก์มาวางในช่องนี้แทน';
      return;
    }

    note.textContent = `ผลลัพธ์ ${items.length} รายการ — แตะเพื่อเพิ่มเข้าคิว`;
    renderResults(items);
  }

  function sensText(value) {
    if (value < 25) return 'รับไกล';
    if (value < 50) return 'ไกล';
    if (value < 75) return 'ปกติ';
    if (value < 90) return 'ใกล้';
    return 'ชิดปากมาก';
  }

  function applySens(value) {
    S.sens = value;
    const label = $('#sens-label');
    if (label) label.textContent = sensText(value);
    try {
      localStorage.setItem('karaoke.sens', String(value));
    } catch {
      /* ignore */
    }
    send({ type: 'gate', value });
  }

  function applyJitter(value) {
    const next = Math.min(0.2, Math.max(0.01, Number(value) || 0.05));
    S.jitter = next;

    try {
      localStorage.setItem('karaoke.jitter', String(next));
    } catch {
      /* ignore */
    }

    const slider = $('#jitter');
    if (slider) slider.value = String(next);

    const label = $('#jit-label');
    if (label) label.textContent = `${Math.round(next * 1000)} ms`;

    send({ type: 'jitter', value: next });
  }

  function micConstraints() {
    const low = S.lowLatency;
    return {
      audio: {
        // โหมดหน่วงต่ำ: ปิด AEC/NS (ประหยัด ~10-25 ms แต่ echo จะมากขึ้น)
        echoCancellation: !low,
        noiseSuppression: !low,
        // ปิด AGC เสมอ: ไม่งั้นมือถือจะดึงเสียงทีวีที่อยู่ไกลให้ดังขึ้น
        autoGainControl: false,
        channelCount: 1,
      },
      video: false,
    };
  }

  function renderLowLatency() {
    const btn = $('#lowlat');
    if (!btn) return;
    btn.classList.toggle('on', S.lowLatency);
    btn.textContent = S.lowLatency ? 'โหมดหน่วงต่ำ: เปิด' : 'โหมดหน่วงต่ำ: ปิด';
  }

  async function toggleLowLatency() {
    S.lowLatency = !S.lowLatency;

    try {
      localStorage.setItem('karaoke.lowlat', S.lowLatency ? '1' : '0');
    } catch {
      /* ignore */
    }
    renderLowLatency();

    if (!S.stream) {
      toast(S.lowLatency ? 'จะใช้โหมดหน่วงต่ำเมื่อเริ่มไมค์' : 'ปิดโหมดหน่วงต่ำแล้ว');
      return;
    }

    try {
      const next = await navigator.mediaDevices.getUserMedia(micConstraints());
      const track = next.getAudioTracks()[0];

      const sender =
        S.call && S.call.peerConnection
          ? S.call.peerConnection.getSenders().find((s) => s.track && s.track.kind === 'audio')
          : null;

      if (sender) await sender.replaceTrack(track);

      S.stream.getTracks().forEach((t) => t.stop());
      S.stream = next;
      if (S.muted) track.enabled = false;

      if (S.meter) {
        try {
          S.meter.src.disconnect();
          S.meter.ctx.close();
        } catch {
          /* ignore */
        }
      }
      attachMeter(next);

      toast(
        S.lowLatency
          ? 'เปิดโหมดหน่วงต่ำ (เสียงอาจมี noise/echo มากขึ้น)'
          : 'กลับโหมดปกติแล้ว'
      );
    } catch (err) {
      console.error(err);
      toast('สลับโหมดไม่สำเร็จ');
    }
  }

  function switchTab(tab) {
    document.querySelectorAll('.tab').forEach((el) => {
      el.classList.toggle('active', el.dataset.tab === tab);
    });
    $('#tab-mic').classList.toggle('hidden', tab !== 'mic');
    $('#tab-queue').classList.toggle('hidden', tab !== 'queue');
  }

  /* ------------------------------------------------------------------ */
  /* Join flow                                                           */
  /* ------------------------------------------------------------------ */

  function joinRoom(code) {
    const clean = String(code || '').trim();
    if (!/^\d{6}$/.test(clean)) {
      toast('รหัสห้องต้องเป็นตัวเลข 6 หลัก');
      return;
    }

    S.room = clean;

    try {
      const url = new URL(window.location.href);
      url.searchParams.set('room', clean);
      history.replaceState(null, '', url.toString());
    } catch {
      /* ignore */
    }

    $('#join').classList.add('hidden');
    $('#app').classList.remove('hidden');
    $('#tabs').classList.remove('hidden');
    $('#room-label').textContent = clean;

    initPeer();
  }

  /* ------------------------------------------------------------------ */
  /* Init                                                                */
  /* ------------------------------------------------------------------ */

  function bindEvents() {
    $('#join-btn').addEventListener('click', () => {
      joinRoom($('#room-input').value);
    });

    $('#room-input').addEventListener('keydown', (event) => {
      if (event.key === 'Enter') joinRoom($('#room-input').value);
    });

    $('#room-input').addEventListener('input', (event) => {
      event.target.value = event.target.value.replace(/\D/g, '').slice(0, 6);
    });

    document.querySelectorAll('.tab').forEach((el) => {
      el.addEventListener('click', () => switchTab(el.dataset.tab));
    });

    $('#start-btn').addEventListener('click', startMic);
    $('#mute-btn').addEventListener('click', toggleMute);
    $('#lowlat').addEventListener('click', toggleLowLatency);
    $('#add-btn').addEventListener('click', handleAdd);

    $('#sens').addEventListener('input', (event) => {
      applySens(Number(event.target.value));
    });

    $('#jitter').addEventListener('input', (event) => {
      applyJitter(event.target.value);
    });

    $('#song-input').addEventListener('keydown', (event) => {
      if (event.key === 'Enter') handleAdd();
    });

    $('#name-input').addEventListener('input', (event) => {
      S.name = event.target.value.slice(0, 20);
      try {
        localStorage.setItem('karaoke.name', S.name);
      } catch {
        /* ignore */
      }
      send({ type: 'name', name: S.name || defaultName() });
    });

    $('#q-list').addEventListener('click', (event) => {
      const playIndex = event.target.getAttribute('data-play');
      const removeIndex = event.target.getAttribute('data-remove');

      if (playIndex != null) {
        send({ type: 'play', index: Number(playIndex) });
      }
      if (removeIndex != null) {
        send({ type: 'remove', index: Number(removeIndex) });
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        requestWakeLock();
        if (!S.connected) connectToTv();
      }
    });
  }

  function boot() {
    const versionEl = document.querySelector('#app-version');
    if (versionEl) versionEl.textContent = `v${window.KARAOKE_VERSION || 'dev'}`;

    bindEvents();

    const params = new URLSearchParams(window.location.search);
    const room = (params.get('room') || '').trim();

    if (S.name) $('#name-input').value = S.name;

    const sensEl = $('#sens');
    if (sensEl) {
      sensEl.value = String(S.sens);
      const label = $('#sens-label');
      if (label) label.textContent = sensText(S.sens);
    }

    const jitSlider = $('#jitter');
    if (jitSlider) jitSlider.value = String(S.jitter);
    const jitLabel = $('#jit-label');
    if (jitLabel) jitLabel.textContent = `${Math.round(S.jitter * 1000)} ms`;

    renderLowLatency();

    const secure = window.isSecureContext ||
      location.hostname === 'localhost' ||
      location.hostname === '127.0.0.1';

    if (!secure) {
      status('err', 'ต้องเปิดผ่าน HTTPS');
    }

    if (params.get('debug') === '1') {
      window.__MIC = {
        state: S,
        send,
        startMic,
      };
      console.log('[debug] mic hooks enabled');
    }

    if (/^\d{6}$/.test(room)) {
      $('#room-input').value = room;
      joinRoom(room);
    } else {
      $('#join').classList.remove('hidden');
      status('', 'ยังไม่เข้าร่วมห้อง');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
