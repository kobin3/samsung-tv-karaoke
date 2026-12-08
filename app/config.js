/*
 * ตั้งค่าก่อน build
 * ------------------------------------------------------------------
 * phoneBase    : URL ของหน้าเว็บมือถือ (host ฟรี เช่น GitHub Pages / Netlify Drop)
 *                ต้องลงท้ายด้วย / เสมอ
 * micGain      : ความดังไมค์เริ่มต้น (0.0 - 2.0)
 * reverb       : ปริมาณรีเวิร์บ (0.0 - 1.0)
 * musicVol     : ความดังเพลง YouTube เริ่มต้น (0 - 100)
 * jitterBuffer : ขนาดบัฟเฟอร์เสียงของ WebRTC (วินาที) — ยิ่งเล็กยิ่งหน่วงน้อย
 *                0.02 = เร็วสุด (เสี่ยงเสียงกระตุก), 0.05 = สมดุล, 0.12 = เน็ตไม่ดี
 * echoGuard    : เปิดตัวตัดเสียงหวีด/สะท้อนอัตโนมัติ (notch filter)
 */
window.KARAOKE_CONFIG = {
  phoneBase: 'https://kobin3.github.io/samsung-tv-karaoke/',
  micGain: 1.0,
  reverb: 0.18,
  musicVol: 85,
  jitterBuffer: 0.05,
  echoGuard: true,
};
