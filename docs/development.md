# พัฒนาเว็บจากเครื่องของคุณ

## เริ่มครั้งแรก (Windows / macOS / Linux)
ต้องมี Git และ Node.js 22.18 ขึ้นไป (ต่ำกว่า 23)
```
git clone https://github.com/itprogramweb-lang/itwebnew.git
cd itwebnew
git switch candidate
npm ci
npm run dev:synthetic
```
เปิด `http://localhost:3100/login` บัญชีและรหัสผ่านทดสอบแสดงในหน้าต่างที่รัน
ไม่ต้องมี Docker, Supabase หรือค่าลับของ production

ฐานข้อมูลสร้างจากไฟล์ใน `supabase/` ทุกครั้ง (RLS ทำงานจริง) ข้อมูลเป็นตัวอย่างและหายเมื่อปิด

ข้อจำกัดของตัวจำลอง: ไม่มี embedded relation ใน `select()`, ไม่มี realtime, ล็อกอินถือว่าผ่าน MFA แล้ว,
ไม่มีบริการ LINE/Gemini/Telegram จริง และไม่มี broker ของเซิร์ฟเวอร์ ผ่านที่นี่จึงยังต้องรอ CI

## ลำดับงานประจำ (ทุกเครื่องใช้กฎเดียวกัน: HP, Acer หรือเครื่องอื่น)
1. `git switch candidate && git pull` แล้ว `git switch -c feat/ชื่องาน`
2. แก้โค้ด แล้ว `npm test` และ `npm run lint`
3. push และเปิด Pull Request เข้า `candidate` → รอ CI (`verify`) ผ่าน → เจ้าของ merge
4. หลัง merge ระบบจำแนกความเสี่ยงเอง (ดูผลและเหตุผลที่หน้า Dashboard → ศูนย์ควบคุมเซิร์ฟเวอร์ → **Deploy**)
   - **Auto Deploy**: ทุกไฟล์ที่เปลี่ยนอยู่ในกลุ่มความเสี่ยงต่ำ — รูปใน `public/` (png/jpg/webp/gif/avif/ico),
     CSS ใต้ `src/` ที่ไม่มี `url()`/`@import`, และข้อความ/หน้าตาใน `src/frontend/public/`, `src/components/ui/`,
     `src/components/Footer.tsx` และหน้า public ใต้ `src/app/` ที่ไม่เพิ่ม import ใหม่ และไม่เพิ่มโค้ดที่เรียกข้อมูล
     (`fetch`, `supabase`, `process.env`, `useEffect`, `dangerouslySetInnerHTML`, form action ฯลฯ)
   - **ต้องอนุมัติ**: อย่างอื่นทั้งหมด เช่น SQL/RLS/migration, auth/MFA/สิทธิ์, API/server action, `src/lib`,
     dependency/lockfile, build config, workflow/CI, ตัวจำแนกความเสี่ยงเอง, ศูนย์ควบคุมเซิร์ฟเวอร์/Integration,
     ไฟล์ที่ลบหรือเปลี่ยนชื่อ, SVG และไฟล์ที่ไม่รู้จัก — มีไฟล์เสี่ยงไฟล์เดียวทั้ง release ต้องอนุมัติ
   - **Blocked**: CI ไม่ผ่าน, พบค่าที่หน้าตาเหมือน secret, artifact ไม่ตรงกับ commit
5. ถ้าต้องอนุมัติ: หน้า Deploy มีปุ่ม **ไปยังหน้าอนุมัติบน GitHub** ที่เปิด run ของรายการนั้นโดยตรง
   ต้องเข้าสู่ระบบด้วยบัญชี GitHub เจ้าของของสาขา (อีเมล IT) → Review deployments → `candidate-release` → Approve and deploy
6. ระบบ build, ทดสอบใน staging, สลับ release, ตรวจสุขภาพ, ย้อนกลับเองเมื่อไม่ผ่าน และ sync ไปเครื่องสำรอง (~10 นาที)
7. ถ้า deploy ล้ม: production ยังเป็นเวอร์ชันเดิม ดูสาเหตุที่หน้า Deploy (บันทึกการ Deploy ถาวร) แก้ใน branch ใหม่แล้วเปิด PR
   ต้องการย้อนเวอร์ชัน: เปิด PR ที่ revert แล้วทำตามขั้นปกติ หรือใช้ปุ่ม Rollback ในหน้า Deploy (ไม่ย้อนฐานข้อมูล)

ตัวจำแนกที่ตัดสินจริงอยู่บนเซิร์ฟเวอร์ (root) ไม่ใช่ไฟล์ใน repo: `scripts/release_risk.py` เป็นสำเนาที่ CI ใช้เลือกเส้นทางเท่านั้น
PR ที่แก้ตัวจำแนกหรือ workflow จึงต้องอนุมัติเสมอ

## ตั้งค่า LINE / Brevo / SMTP
Dashboard → Integration Studio → **ตั้งค่าการเชื่อมต่อ** (ต้องเป็น Super Admin และยืนยันตัวตนซ้ำ) กรอกค่าในหน้าเว็บ ไม่ต้อง SSH
ค่าลับถูกเข้ารหัสและไม่แสดงกลับ ปุ่มทดสอบไม่ส่งข้อความหรืออีเมลถึงใคร Gemini ตั้งที่ “API Keys และ Vault”
SMTP (อีเมลรีเซ็ตรหัสผ่าน): บันทึก → ทดสอบ (ทดสอบจากเซิร์ฟเวอร์) → เปิดใช้งาน → ตั้งช่วงบำรุงรักษาที่ศูนย์บำรุงรักษา →
“นำไปใช้กับ Supabase Auth” ระบบสร้าง container auth ใหม่เฉพาะตัวเดียวและคืนค่าเดิมเองถ้าไม่ผ่าน ไม่ต้องแก้ ENV ด้วยมือ

## เปลี่ยนฐานข้อมูล
1. เพิ่มไฟล์ `supabase/roundNN_ชื่อ.sql` แบบเพิ่มอย่างเดียว ให้โค้ดเวอร์ชันก่อนยังทำงานได้ และรันซ้ำได้
2. เพิ่มชื่อไฟล์ท้ายรายการใน `supabase/migrations.json`
3. `npm run db:check` (ฐานข้อมูลในเครื่อง) CI จะรันซ้ำกับ PostgreSQL 17 จริง
4. คำสั่งที่ทำข้อมูลหาย (`drop table/column`, `truncate`) จะไม่ผ่านเทสต์ จนกว่าจะใส่ `-- destructive-reviewed: เหตุผล`
5. หลัง merge: **สำรองข้อมูลและตรวจสำเร็จก่อน** แล้วรันใน Supabase Studio ด้วยตัวเอง ระบบไม่รันให้อัตโนมัติ
6. การย้อนเว็บ (rollback) ไม่ย้อนฐานข้อมูล

## Preview บนเซิร์ฟเวอร์พัฒนา (Linux)
```
npm run preview -- <commit หรือ branch> --hours 2
```
รัน revision นั้นใน sandbox ที่ไม่มีเครือข่าย ไม่เห็นโฟลเดอร์ผู้ใช้และค่าลับ จำกัด CPU/RAM/เวลา ใช้ข้อมูลสังเคราะห์
เปิดได้ที่ `http://127.0.0.1:3200` ของเครื่องนั้น (จากเครื่องอื่นให้ทำ SSH tunnel พอร์ต 3200 และ 3201)
มีได้ครั้งละหนึ่ง preview ต้องใช้ dependency ชุดเดียวกับ checkout ที่สั่งรัน และต้องมี `bwrap` กับ `systemd --user`

## ตัวเปิดเครื่องมือสำหรับ Windows (`tools/windows/ITWEB-Tools.ps1`)
ต้องมี OpenSSH Client ของ Windows
```
powershell -ExecutionPolicy Bypass -File .\tools\windows\ITWEB-Tools.ps1 -User <ผู้ใช้ SSH> -Server <ที่อยู่เซิร์ฟเวอร์> -SiteUrl <URL เว็บ>
```
เปิด SSH tunnel (ถามรหัสผ่านในหน้าต่าง ssh เอง ไม่เก็บรหัส ไม่ปิดการตรวจ host key) แล้วเปิด Supabase Studio, Operations Center,
Cockpit, GitHub, เว็บไซต์ หรือ preview ถ้าพอร์ตถูกใช้อยู่จะไม่แย่งใช้ เพิ่ม `-DryRun` เพื่อดูคำสั่งโดยไม่เชื่อมต่อ
Studio และ Operations Center ยังถามรหัสของระบบเอง Cockpit ใช้ใบรับรอง self-signed ให้ตรวจ fingerprint ก่อน trust
