# TV Karaoke — แอปคาราโอเกะบน Samsung Tizen TV

> **deploy แล้ว:**
> - หน้าเว็บมือถือ → <https://kobin3.github.io/samsung-tv-karaoke/>
> - แอปทีวี (เวอร์ชันเว็บ) → <https://kobin3.github.io/samsung-tv-karaoke/tv/>
>
> ใช้ URL แรกเป็น `phoneBase` ใน `app/config.js`

## ⚡ ทางลัด: ลองก่อนโดยไม่ต้องติดตั้ง .wgt

เปิด **<https://kobin3.github.io/samsung-tv-karaoke/tv/>** ในเบราว์เซอร์ของทีวี
→ สแกน QR ด้วยมือถือ → ร้องได้เลย (ไม่ต้องมี Tizen Studio, ไม่ต้องเปิด Developer Mode)

ข้อจำกัด: ต้องพิมพ์ URL ด้วยรีโมททุกครั้ง, ไม่มีไอคอนในเมนู Apps, และรีโมทอาจเลื่อนโฟกัสได้จำกัด
ถ้าอยากได้ประสบการณ์เต็ม → ทำขั้นตอนที่ 2–3 เพื่อติดตั้งเป็นแอปจริง

คาราโอเกะที่ **ติดตั้งเป็นแอปอยู่ในทีวี** (ไม่ต้องมีคอมต่อ HDMI)
**มือถือเป็นไมค์** ผ่าน Wi-Fi บ้านเดียวกัน — เสียงวิ่ง P2P ระหว่างมือถือกับทีวี

> พัฒนาสำหรับ Samsung Neo QLED **QA65QN70FAKXXT** (2025, Tizen 9.0 / Chromium M120)
> แต่ใช้ได้กับทีวี Samsung ปี 2022 ขึ้นไป (web engine M85+) ที่เปิด Developer Mode ได้

---

## ทำไมต้องมี "หน้าเว็บมือถือ" แยกออกมา

สามข้อจำกัดที่กำหนดสถาปัตยกรรมนี้:

| ข้อจำกัด | ผลที่ตามมา |
|---|---|
| แอป Tizen **จับเสียงไมค์ไม่ได้** (ไม่มี API และไม่มีช่องต่อไมค์) | ต้องรับเสียงจากอุปกรณ์อื่น |
| แอป Tizen **เปิดพอร์ตเป็นเซิร์ฟเวอร์ไม่ได้** (native ก็ไม่ให้ listen TCP) | ทีวีเป็น relay เองไม่ได้ |
| `getUserMedia` บนมือถือ **บังคับ HTTPS** | หน้าเว็บมือถือต้อง host บน HTTPS |

จึงใช้ **PeerJS cloud** เป็นตัวจับคู่ (signaling) ฟรี แล้วให้เสียงวิ่ง **WebRTC P2P ใน LAN**
→ host หน้าเว็บมือถือแค่ **ครั้งเดียว** (ฟรี) หลังจากนั้นไม่ต้องมีคอมอีก

```
        ┌──────────────┐   WebRTC audio (LAN, P2P)   ┌──────────────┐
        │  ทีวี Samsung │ ◄─────────────────────────► │    มือถือ     │
        │  (แอป .wgt)   │                             │ (เว็บ static) │
        └──────┬───────┘                             └──────┬───────┘
               │  wss (แค่จับคู่)                            │
               └────────► 0.peerjs.com ◄────────────────────┘
                        (signaling ฟรี)
```

---

## เริ่มใช้งานเร็ว: เลือก 1 ใน 2 ทาง

| | **ทาง A — ไม่ต้องติดตั้ง/ไม่ต้องเซ็น** | **ทาง B — ติดตั้งเป็นแอป (.wgt)** |
|---|---|---|
| ต้องมี | แค่ GitHub Pages (ฟรี) | Tizen Studio + บัญชี Samsung Developer + DUID ทีวี |
| เปิดแอปทีวีที่ | `https://<user>.github.io/<repo>/tv/` ในเบราว์เซอร์ทีวี | เมนู **Apps** บนทีวี |
| ข้อดี | เริ่มได้ทันที ไม่ต้องสร้าง certificate | เปิดจากรีโมทได้เลย ไม่ต้องพิมพ์ URL |
| ข้อจำกัด | พิมพ์ URL ครั้งแรกด้วยรีโมท, มีแถบเบราว์เซอร์คั่น | เตรียมเครื่องมือ ~20 นาที |

> ทั้งสองทางใช้โค้ดชุดเดียวกัน — เลือกทางไหนก็ได้ ไม่ต้องแก้ไฟล์

## โครงสร้างโปรเจกต์

```
samsung-tv-karaoke/
├─ app/                 ← แอปทีวี (แพ็กเป็น .wgt)
│  ├─ config.xml        Tizen manifest
│  ├─ config.js         ⚠️ ใส่ URL หน้าเว็บมือถือที่นี่
│  ├─ index.html
│  ├─ app.js            PeerJS receiver + YouTube + คิว + มิกเซอร์
│  ├─ app.css
│  ├─ icon.png          512x423
│  └─ vendor/           peerjs.min.js, qrcode.js (ฝังมาให้ ไม่ต้องโหลด CDN)
├─ phone/               ← หน้าเว็บมือถือ (host ฟรีครั้งเดียว)
│  ├─ index.html
│  ├─ phone.js          ไมค์ + คิวเพลง
│  ├─ phone.css
│  └─ vendor/peerjs.min.js
├─ scripts/
│  ├─ build.ps1         แพ็ก + เซ็น .wgt
│  ├─ install.ps1       ติดตั้งลงทีวีผ่าน sdb
│  ├─ build-pages.js    ประกอบ dist/pages (phone ที่ / , app ที่ /tv/)
│  └─ make-icon.py      สร้างไอคอนใหม่
├─ test/
│  ├─ check.js          ตรวจความพร้อมของไฟล์
│  ├─ e2e.js            ทดสอบจริงด้วย Chrome (ไมค์ → ทีวี → คิว → YouTube)
│  ├─ pages.js          ทดสอบ artifact ของ GitHub Pages (ทั้ง / และ /tv/)
│  ├─ subpath.js        ทดสอบว่า phone/ ทำงานใต้ subpath
│  ├─ cdp.js            ตัวช่วย DevTools Protocol
│  └─ signaling.js      ทดสอบว่าต่อ PeerJS cloud ได้
├─ .github/workflows/
│  └─ pages.yml         deploy phone/ ขึ้น GitHub Pages
├─ dev-server.js        ใช้ทดสอบในบ้าน (ไม่ต้องใช้ตอนใช้งานจริง)
└─ shots/               ภาพหน้าจอจากการทดสอบ
```

---

## ขั้นตอนที่ 1 — host หน้าเว็บมือถือ (ครั้งเดียว)

หน้าเว็บมือถือต้องเป็น **HTTPS** ไม่งั้นเบราว์เซอร์จะไม่ให้ใช้ไมค์
โฟลเดอร์ `phone/` เป็น **static ล้วน** (ไม่มี build step, ไม่มี API) → host ที่ไหนก็ได้

### ตัวเลือก A: GitHub Pages (มากับ repo อยู่แล้ว)

โปรเจกต์นี้มี workflow [`pages.yml`](.github/workflows/pages.yml) ให้แล้ว —
มันรัน `scripts/build-pages.js` เพื่อประกอบ artifact เป็น:

```
/       ← หน้าเว็บมือถือ (phone/)
/tv/    ← แอปทีวี (app/) เปิดในเบราว์เซอร์ทีวีได้ทันที ไม่ต้องเซ็น
```

1. push โปรเจกต์ขึ้น GitHub (repo ต้อง **public** — Pages ฟรีใช้กับ private repo ไม่ได้)
2. เข้า **Settings → Pages → Build and deployment → Source** เลือก **GitHub Actions**
3. push ไฟล์ใน `phone/` หรือ `app/` ครั้งถัดไป (หรือกด **Run workflow** ด้วยมือ) → deploy อัตโนมัติ
4. ได้ 2 URL:
   - มือถือ: `https://<username>.github.io/<repo>/`
   - **ทีวี: `https://<username>.github.io/<repo>/tv/`** ← เปิดในเบราว์เซอร์ทีวี

> **แคช:** GitHub Pages เก็บไฟล์ไว้ ~10 นาที หลังอัปเดตโค้ดให้ bump `?v=` ใน `app/index.html`
> (และ `?v=` ท้าย URL ของทีวี) ถ้าเปิดแล้วยังเห็นของเก่า

> มีไฟล์ `phone/.nojekyll` กัน Jekyll ประมวลผลไฟล์โดยไม่จำเป็น

ถ้าอยากแยก repo เฉพาะหน้าเว็บ: เอา **เนื้อใน** `phone/` ไปวางที่ root ของ repo ใหม่
แล้วตั้ง Pages เป็น *Deploy from a branch* → `main` → `/ (root)`

### ตัวเลือก B: Netlify Drop (เร็วสุด ไม่ต้องมีบัญชี)

1. zip โฟลเดอร์ `phone/`
2. ลากไปวางที่ <https://app.netlify.com/drop>
3. ได้ URL เช่น `https://karaoke-abc123.netlify.app`

### ใส่ URL ที่ได้ลง config

```js
// app/config.js
window.KARAOKE_CONFIG = {
  phoneBase: 'https://username.github.io/samsung-tv-karaoke/',
  micGain: 1.0,
  reverb: 0.18,
  musicVol: 85,
};
```

> ต้องลงท้ายด้วย `/` และควรเป็น URL ของ **โฟลเดอร์ที่มี `index.html`** (ไม่ใช่ `/phone/`)
> ทางเลือกอื่น: Cloudflare Pages, Vercel, GitLab Pages — static HTTPS ทั้งหมดใช้ได้

---

## ขั้นตอนที่ 2 — build เป็น .wgt

### เตรียมเครื่องมือ (ครั้งเดียว)

1. ติดตั้ง **Tizen Studio** + ติดตั้ง package: *TV Extensions* และ *Certificate Extension*
2. เปิด **Certificate Manager** → `+` → **Samsung** → สร้าง **Author certificate**
   (ต้องล็อกอินบัญชี Samsung Developer — ฟรี) → สร้าง **Distributor certificate** (แบบ self)
   → ตั้งชื่อ profile เช่น `MyTV`

### แพ็ก

```powershell
npm run check                              # ตรวจไฟล์ + ไอคอน + syntax
.\scripts\build.ps1 -Profile MyTV          # ได้ dist/tv-karaoke.wgt (เซ็นแล้ว)
```

ถ้ายังไม่มี `tizen` CLI ใน PATH: เปิดโฟลเดอร์ `app/` ใน Tizen Studio
→ คลิกขวาโปรเจกต์ → **Build** → **Package**

---

## ขั้นตอนที่ 3 — ติดตั้งลงทีวี

> **ข้ามขั้นตอนที่ 2–3 ได้เลยถ้าเลือก “ทาง A”** — เปิด
> `https://<user>.github.io/<repo>/tv/` ในเบราว์เซอร์ทีวี
> แล้วไปขั้นตอนที่ 4 ต่อได้ทันที (ไม่ต้องมี Tizen Studio)
> ขั้นตอนนี้จำเป็นเฉพาะเมื่ออยากได้ไอคอนในเมนู Apps เท่านั้น

### 3.1 เปิด Developer Mode

1. บนทีวี เปิดแอป **Apps**
2. กด **`12345`** บนรีโมท → หน้า Developer Mode เปิดขึ้น
3. เปิดสวิตช์ **Developer mode**
4. ใส่ **IP ของคอมพิวเตอร์** ที่จะใช้ติดตั้ง
5. รีบูตทีวี (ปิด-เปิด)

> ต้องอยู่ LAN เดียวกัน และอย่าลืมให้ไฟร์วอลล์ Windows เปิดพอร์ต `26101`

### 3.2 ติดตั้ง

```powershell
.\scripts\install.ps1 -TvIp 192.168.1.42
```

หรือใน Tizen Studio: **Device Manager** → `+` ใส่ IP ทีวี → connect
→ คลิกขวาไฟล์ `.wgt` → **Install**

แอปจะโผล่ในเมนู **Apps** ชื่อ **TV Karaoke**

> **หมายเหตุ:** Developer Mode ต้องเปิดค้างไว้ ถ้าปิด/รีเซ็ตทีวีหรือมี firmware update
> แอปอาจหาย — ติดตั้งซ้ำได้ทุกเมื่อ

---

## ขั้นตอนที่ 4 — ใช้งาน

1. เปิดแอป **TV Karaoke** บนทีวี → จอจะแสดง **QR + รหัสห้อง 6 หลัก**
2. มือถือสแกน QR (หรือเปิด URL แล้วกรอกรหัสห้อง)
3. อนุญาตการใช้ไมโครโฟน → ตั้งชื่อ → กด **เริ่มเป็นไมค์**
4. แท็บ **คิวเพลง** → วางลิงก์ YouTube (หรือพิมพ์ชื่อเพลงให้ค้นหา) → **เพิ่ม**
5. ร้องได้เลย — เนื้อเพลงมาจากวิดีโอ YouTube

### ปุ่มบนรีโมท

| ปุ่ม | การทำงาน |
|---|---|
| **Enter** | เริ่มเพลงแรก / เล่น-หยุด |
| **→** | เพลงถัดไป |
| **←** | เริ่มเพลงใหม่ |
| **▲ / ▼** | เพิ่ม/ลดเสียงเพลง |
| **กลับ (Back)** | หยุดเพลง → กลับหน้าแรก / ออกจากแอป |
| **D** (คีย์บอร์ด) หรือ **Info** | หน้าต่าง Diagnostics |

### หน้า Diagnostics บอกอะไร

`RTCPeerConnection` มีไหม · สถานะ PeerJS · จำนวนไมค์ · สถานะ AudioContext ·
YouTube โหลดไหม · `phoneBase` ตั้งไว้หรือยัง

---

## ตั้งค่าที่ปรับได้ (`app/config.js`)

| ค่า | ความหมาย | ค่าเริ่มต้น |
|---|---|---|
| `phoneBase` | URL หน้าเว็บมือถือ (ต้องลงท้าย `/`) | *ต้องใส่เอง* |
| `micGain` | ความดังไมค์ (0–2) | `1.0` |
| `reverb` | ปริมาณรีเวิร์บ (0–1) | `0.18` |
| `musicVol` | ความดังเพลง YouTube (0–100) | `85` |
| `jitterBuffer` | บัฟเฟอร์เสียง WebRTC (วินาที) — เล็กไปจะสะดุด (ฟังเหมือน echo) | `0.10` |
| `echoGuard` | ตัวตัดเสียงหวีด/สะท้อนอัตโนมัติ (notch filter) | `true` |
| `gateDb` | ระดับตัดเสียงไกล (dBFS) — สูงขึ้น = รับเฉพาะเสียงใกล้ | `-42` |

> ระหว่างพรีวิวบนคอมพิวเตอร์สามารถใช้ `?phone=https://...` เพื่อ override โดยไม่แก้ไฟล์

---

## ดูดีเลย์ / เส้นทางการเชื่อมต่อ

มุมขวาบนของจอทีวีมีป้ายสถานะเส้นทาง เช่น **`LAN · 4 ms · ~230 ms รวม`**

| ป้าย | ความหมาย |
|---|---|
| **`LAN`** | ต่อกันตรงในวงเดียวกัน (host candidate) — ดีที่สุด ไม่ผ่านอินเทอร์เน็ต |
| **`P2P`** | ผ่าน NAT (srflx) — ยังเป็น P2P แต่ต้องพึ่ง STUN/router |
| **`RELAY`** | ผ่าน TURN ทางอินเทอร์เน็ต — ช้า ต้องแก้เครือข่าย |

### ตัวเลขแต่ละตัววัดจากอะไร

| ค่า | ดึงจาก WebRTC stats | ความหมาย |
|---|---|---|
| `4 ms` (RTT) | `candidate-pair.currentRoundTripTime` | เวลาไป-กลับของแพ็กเก็ต STUN ระหว่างมือถือกับทีวี — **เฉพาะ network** (ทางเดียว ≈ RTT/2) |
| `buffer 74 ms` | `inbound-rtp.jitterBufferDelay ÷ jitterBufferEmittedCount` | เวลาเฉลี่ยที่แพ็กเก็ตเสียงรอใน jitter buffer ก่อนเล่นออก |
| `output 155 ms` | `AudioContext.outputLatency` | ความหน่วงของ audio output ฝั่งทีวี/OS (ตัวใหญ่ที่สุดบนทีวี) |
| `base` | `AudioContext.baseLatency` | ความหน่วงพื้นฐานของ audio graph |
| `~230 ms รวม` | ผลรวมของทั้งหมด | ประมาณความหน่วงที่ได้ยิน (ยังไม่รวมลมเดินทาง ~3 ms/เมตร) |

**Auto-tune:** แอปลด buffer target ลง 10 ms ทุก ~4 วินาที ตราบใดที่ยังไม่มีเสียงขาด
(`concealed` ≈ 0%) และเพิ่มกลับ 30 ms ทันทีถ้าเริ่มขาด — ดูค่าปัจจุบันที่ Diagnostics

> Chrome เป็นผู้กำหนด buffer จริง ค่า `jitterBufferTarget` เป็นเพียง **เป้าหมาย/เพดาน**
> เน็ตดีมาก Chrome อาจใช้ต่ำกว่านั้นเอง (เช่น target 100 แต่ใช้จริง 74)

**วินิจฉัย:**
- ขึ้น `LAN` + RTT ต่ำ แต่ตัวเลขรวมยังสูง → ส่วนเกินมาจาก **audio pipeline ของทีวี** (เปิด Game Mode, ปิด Adaptive Sound)
- ขึ้น `P2P` หรือ `RELAY` → มือถือกับทีวีคนละวง (เช่น 2.4GHz/5GHz คนละ VLAN, guest network, AP isolation)

**Diagnostics (กด D)** แยกให้เห็นทุกส่วน:
```
Link (mic 1)              : host 192.168.1.7 → 192.168.1.42 · RTT 4 ms
  ↳ buffer 74 ms · output 155 ms · base 5 ms
  ↳ ประมาณความหน่วงที่ได้ยิน : ~236 ms
```
(`output` = `AudioContext.outputLatency` ที่ระบบรายงาน — ถ้าทีวีไม่รายงานจะเป็น `?`)

## เวอร์ชัน

เลข version แสดงที่ **มุมขวาล่างของจอทีวี** และในหน้า **Diagnostics** (กด **D**)
ส่วนหน้าเว็บมือถือแสดงมุมขวาบน — ใช้เช็กว่ารันโค้ดเวอร์ชันไหนอยู่ (สำคัญเพราะ GitHub Pages แคชไฟล์)

ต้องตรงกัน 3 ไฟล์ + cache-bust 2 ไฟล์ (มี `npm run check` ตรวจให้):

| ไฟล์ | ค่า |
|---|---|
| `app/version.js` | `window.KARAOKE_VERSION = '1.1.0'` |
| `phone/version.js` | `window.KARAOKE_VERSION = '1.1.0'` |
| `package.json` | `"version": "1.1.0"` |
| `app/index.html` + `phone/index.html` | `?v=1.1.0` |

เปลี่ยนทั้งหมดพร้อมกันด้วยคำสั่งเดียว:

```powershell
npm run bump 1.2.0
npm run check
```

## ทดสอบ

```powershell
npm run check       # ตรวจไฟล์, config.xml, ไอคอน, syntax
npm run signal      # ตรวจว่าต่อ PeerJS cloud ได้
npm run pages       # ประกอบ dist/pages (phone + tv) สำหรับ GitHub Pages
npm run test:pages  # ทดสอบ / และ /tv/ บน artifact เดียวกัน
npm run subpath     # ตรวจว่า phone/ ทำงานเมื่ออยู่ใต้ subpath
npm run live <url>  # ตรวจหน้าเว็บมือถือที่ deploy จริงแล้ว
npm run test:live-tv# ตรวจแอปทีวีที่ deploy จริง (/tv/)
npm run dev         # เปิด dev-server (ทดสอบในบ้าน)
npm run e2e         # ทดสอบ end-to-end ด้วย Chrome จริง (ต้องรัน npm run dev ก่อน)
```

`npm run e2e` จะเปิด Chrome headless 2 หน้า (ทีวี + มือถือ) ใช้ **ไมค์ปลอม** ของ Chrome
ยิงเสียง 440Hz เข้าไป แล้วตรวจว่า:

- ทีวีเชื่อม signaling + สร้าง QR + แสดงรหัสห้องถูก
- มือถือเชื่อมต่อและกด "เริ่มเป็นไมค์" ได้
- **มีเสียงมาถึงทีวีจริง** (วัด RMS จาก analyser)
- **jitter buffer ถูกตั้งเป็นค่าต่ำ** (แก้ดีเลย์)
- เพลงจากมือถือเข้าคิวที่ทีวี
- YouTube เล่นในแอปทีวีได้
- ไม่มี JS exception

ผลล่าสุด: **14/14 ผ่าน** — ภาพอยู่ใน `shots/`

### ภาพหน้าจอจากการทดสอบ

| หน้าจอทีวี (idle) | หน้าจอทีวี (กำลังเล่น) |
|---|---|
| ![idle](shots/01-tv-idle.png) | ![playing](shots/05-tv-playing.png) |

| มือถือ (เป็นไมค์) | คิวเพลงบนทีวี |
|---|---|
| ![phone](shots/03-phone-mic.png) | ![queue](shots/04-tv-queue.png) |

---

## แก้ปัญหา

### ตั้งระยะไมค์ (proximity gate)

บนมือถือ แท็บ **ไมค์** มีสไลเดอร์ **ระยะไมค์**:

| ตำแหน่ง | ระดับตัด | ผล |
|---|---|---|
| **รับไกล** (0) | −55 dB | รับเสียงรอบห้องมาก — เสี่ยง echo สูง |
| **ไกล** (25) | −44 dB | |
| **ปกติ** (55) | −30 dB | ค่าเริ่มต้น |
| **ใกล้** (75) | −21 dB | |
| **ชิดปากมาก** (100) | **−10 dB** | ตัดเกือบทุกอย่างที่ไม่ใช่เสียงใกล้ไมค์ |

ค่า slider จะถูกแปลงเป็นระดับตัดเสียง (dBFS) แล้วส่งไปที่ทีวีทันที และจำไว้ในเครื่อง

แอปยังปิด **AGC** บนมือถือแล้ว — เพราะ AGC จะเร่งเสียงทีวีที่อยู่ไกลให้ดังขึ้น (ต้นเหตุ echo หลัก)

### ปรับความหน่วงสด ๆ จากมือถือ

สไลเดอร์ **ความหน่วง (jitter buffer)** ปรับได้ **20–200 ms** (ค่าเริ่มต้น 50 ms):
- **20–30 ms** — เร็วสุดสำหรับการทดสอบ (เสี่ยงสะดุด/เสียงซ้ำ)
- **50 ms** — ค่าเริ่มต้น
- **100–200 ms** — Wi-Fi อ่อน

เปลี่ยนแล้วมีผลทันที ไม่ต้อง build/deploy ใหม่ — ค่าที่ใช้จริงดูได้ที่ป้ายมุมขวาบน/Diagnostics

### เสียงหวีด / สะท้อน (feedback)

แอปมี **Echo Guard** ตัดความถี่ที่กำลังหวีดอัตโนมัติ (notch filter สูงสุด 6 ตัวต่อไมค์)
ถ้ายังหวีด ให้ไล่ตามลำดับ:

0. **เลื่อนสไลเดอร์ไปทาง "ชิดปาก"** — ได้ผลเร็วที่สุด
1. **ระยะ** — คนร้องห่างทีวี 2–3 ม. และ **หันไมค์ให้หันหลังให้ทีวี** (ปากใกล้ไมค์ 5–10 ซม.)
2. **ลดเกน** — ลด `micGain` ใน `app/config.js` (ลอง 0.6–0.7) หรือกด **▼** ลดเสียงเพลง
3. **ปิดฟีเจอร์ทีวีที่เร่งเสียงห้อง** — Sound → *Active Voice Amplifier*, *Adaptive Sound*, *Auto Volume* = ปิด
4. **โหมดเสียง** — Sound Mode = **Standard** หรือ **Game** (อย่าใช้ Amplify)
5. **ซาวด์บาร์** — ต่อด้วย **HDMI eARC / Optical** ไม่ใช่ Bluetooth และวางไว้ข้างหน้าคนร้อง
6. **มือถือ** — อย่าวางชิดทีวีหรือบนโต๊ะที่สั่น

> ดูจำนวน notch ที่ทำงานอยู่ได้ในหน้า Diagnostics (กด **D**) — ถ้าขึ้น 6/6 แปลว่าห้องสะท้อนหนัก
> ต้องลดเกนหรือขยับตำแหน่ง

### เสียงดีเลย์ (ได้ยินเสียงตัวเองช้า)

แอปตั้ง **jitter buffer = 50 ms** ให้แล้ว (ค่าเดิมของ Chrome คือ 200–500 ms) ปรับได้ที่ `jitterBuffer`:

| ค่า | เหมาะกับ |
|---|---|
| `0.08` | Wi-Fi แรงมาก ต้องการหน่วงต่ำสุด |
| `0.10` | ค่าเริ่มต้น (สมดุล) |
| `0.15` | Wi-Fi อ่อน/มีเสียงสะดุด |

> **ถ้าเสียงสะดุดหรือได้ยินซ้ำ ๆ (ฟังเหมือน echo)** แปลว่า buffer เล็กเกินไป →
> เพิ่ม `jitterBuffer` เป็น `0.15`

ถ้ายังหน่วง:

0. **ดูป้ายมุมขวาบนก่อน** — ถ้าไม่ใช่ `LAN` แปลว่าสองเครื่องคนละวง/ผ่าน NAT
1. **Game Mode = On** (Picture → Expert Settings) — ลดการประมวลผลภาพ/เสียงของทีวี
   ซึ่งหน่วงเสียงได้ 100–200 ms
2. **Audio Delay = 0** — Sound → Expert Settings → Audio Delay (ถ้ารุ่นมี)
3. **Wi-Fi 5GHz** วงเดียวกับทีวี, ปิด VPN, ปิด Bluetooth ที่ไม่ใช้
4. **ปิดโหมดประหยัดพลังงาน** บนมือถือระหว่างร้อง
5. หลีกเลี่ยงการ mirror หน้าจอ — ทาง `/tv/` ไม่มีการ mirror อยู่แล้ว

### มือถือหาไม่เจอห้อง (`peer-unavailable`)
- รหัสห้องต้องตรงกับที่ทีวีแสดง (6 หลัก)
- ทีวีต้องออนไลน์ (มีอินเทอร์เน็ต) เพราะ signaling อยู่บนคลาวด์
- ลองปิด-เปิดแอปทีวีใหม่ (PeerJS จะสร้าง peer ใหม่)

### ไมค์ไม่ดัง
- ดูว่าในหน้า Diagnostics มี `Mics connected: 1` ไหม
- กดปุ่มใดก็ได้บนรีโมท 1 ครั้ง (ปลดล็อก autoplay ของเสียง)
- ตรวจว่ามือถือไม่ได้กด **ปิดเสียง** ไว้

### YouTube ไม่เล่น
- ทีวีต้องต่ออินเทอร์เน็ต (เป็นวิดีโอจาก YouTube โดยตรง)
- บางเพลงถูกจำกัดการ embed → ขึ้น toast แล้วข้ามไปเพลงถัดไป

### เซ็น .wgt ไม่ผ่าน
- ต้องสร้าง **Certificate Profile** ใน Tizen Studio ก่อน
- Author certificate ผูกกับบัญชี Samsung Developer + DUID ของทีวี

### หน้าเว็บมือถือเตือน certificate
- เกิดเฉพาะตอนใช้ `npm run dev` (self-signed) → กด **Advanced → Proceed**
- ถ้า host บน Netlify/GitHub Pages จะไม่มีปัญหา

### GitHub Actions ขึ้น "No artifacts named github-pages"
เป็น race ของ artifact API (ไม่ใช่โค้ดผิด) — ใน Actions กด **Re-run failed jobs**
หรือ `gh run rerun <run-id> --failed` (workflow มี sleep 6 วิกันไว้แล้ว แต่ยังเกิดได้นาน ๆ ครั้ง)

---

## ข้อจำกัดที่ควรรู้

- **ต้องมีอินเทอร์เน็ต** ทั้งทีวีและมือถือ (signaling + YouTube) — แม้เสียงจะวิ่งใน LAN
- **หน้าเว็บมือถืออยู่บน public URL** — ใครรู้ URL + เดารหัสห้อง 6 หลักได้ ก็เชื่อมเข้ามาเป็นไมค์ได้
  (เสียงวิ่ง P2P ไม่ผ่าน server แต่ยังเป็นช่องทางรบกวน) ถ้ากังวล:
  อย่าเผยแพร่ URL, เปลี่ยนรหัสห้องเป็นครั้งคราว (ล้างข้อมูลแอปทีวี) หรือเพิ่ม PIN
- **PeerJS cloud เป็นบริการสาธารณะ** ถ้าล่มสามารถเปลี่ยนเป็น signaling server ตัวเองได้
  (แก้ `config` ใน `new Peer(...)`)
- **1 ห้อง = 1 ทีวี**, รองรับไม่เกิน **8 ไมค์** พร้อมกัน
- **ลิขสิทธิ์เพลง**: แอปเล่นผ่าน YouTube embed ไม่ได้โฮสต์ไฟล์เพลงเอง
- **Developer Mode ต้องเปิดค้าง** ไม่งั้นแอปที่ sideload อาจไม่ทำงาน

---

## หมายเหตุการพัฒนา (สำคัญ)

ระหว่างทดสอบเจอ Bug ที่ต้องรู้: **Chrome/Tizen จะให้ `MediaStreamAudioSourceNode`
ที่เงียบสนิท** ถ้าสตรีมจาก WebRTC ยังไม่ถูก "เล่น" ผ่าน `<audio>` element

ทางแก้ที่ใช้ใน `app/app.js`:

```js
// 1) ให้ <audio> เล่นก่อน (volume ~0 ไม่ให้เสียงซ้อน)
const audioEl = document.createElement('audio');
audioEl.srcObject = stream;
audioEl.volume = 0.0001;
document.body.appendChild(audioEl);
audioEl.play().catch(() => {});

// 2) ค่อยดึงเสียงเข้ากราฟ WebAudio
const src = audio.ctx.createMediaStreamSource(stream);
```

ถ้าไม่ทำแบบนี้ analyser จะอ่านได้ `0.0000` ตลอด แม้ `inbound-rtp.bytesReceived`
จะเพิ่มขึ้นก็ตาม (เสียงมาถึงแล้วแต่ไม่เข้ากราฟ)

---

## ทางเลือกถ้าไม่อยากติดตั้งแอป

- **Stingray Karaoke** (แอป oficial บนทีวี) — ใช้มือถือเป็นไมค์ได้เหมือนกัน
  ฟรี 6 เดือนแรก แล้วฟรี ~5 เพลง/วัน
- เปิด `phone/` และ `app/` ผ่านเบราว์เซอร์ทีวี — ใช้ได้แต่ควบคุมด้วยรีโมทลำบาก
