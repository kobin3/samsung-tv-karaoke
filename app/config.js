/*
 * ตั้งค่าก่อน build
 * ------------------------------------------------------------------
 * phoneBase : URL ของหน้าเว็บมือถือ (host ฟรี เช่น Netlify Drop / GitHub Pages)
 *             ต้องลงท้ายด้วย / เสมอ
 * micGain   : ความดังไมค์เริ่มต้น (0.0 - 2.0)
 * reverb    : ปริมาณรีเวิร์บ (0.0 - 1.0)
 * musicVol  : ความดังเพลง YouTube เริ่มต้น (0 - 100)
 */
window.KARAOKE_CONFIG = {
  phoneBase: 'https://kobin3.github.io/samsung-tv-karaoke/',
  micGain: 1.0,
  reverb: 0.18,
  musicVol: 85,
};
