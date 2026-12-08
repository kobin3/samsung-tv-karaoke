/*
 * ตั้งค่าก่อน build
 * ------------------------------------------------------------------
 * phoneBase    : URL ของหน้าเว็บมือถือ (host ฟรี เช่น GitHub Pages / Netlify Drop)
 *                ต้องลงท้ายด้วย / เสมอ
 * micGain      : ความดังไมค์เริ่มต้น (0.0 - 2.0)
 * reverb       : ปริมาณรีเวิร์บ (0.0 - 1.0) — มากไปจะฟังเหมือนเสียงสะท้อน
 * musicVol     : ความดังเพลง YouTube เริ่มต้น (0 - 100)
 * jitterBuffer : บัฟเฟอร์เสียงของ WebRTC (วินาที) — เล็กไปจะสะดุด (ฟังเหมือน echo)
 *                0.08-0.10 = แนะนำสำหรับ Wi-Fi บ้าน, 0.15 = Wi-Fi อ่อน
 * echoGuard    : ตัวตัดเสียงหวีดอัตโนมัติ (notch filter)
 * gateDb       : ระดับตัดเสียงไกล (dBFS) — สูงขึ้น (เช่น -30) = รับเฉพาะเสียงใกล้มาก
 */
window.KARAOKE_CONFIG = {
  phoneBase: 'https://kobin3.github.io/samsung-tv-karaoke/',
  micGain: 1.0,
  reverb: 0.12,
  musicVol: 85,
  jitterBuffer: 0.05,
  echoGuard: true,
  gateDb: -42,
  // ทดลอง SDP munging (Opus 10 ms, mono, ปิด DTX) — ผลตอบแทนน้อย ~10 ms
  sdpLowLatency: false,
};
