# พัฒนาเว็บจากเครื่องของคุณ

## เริ่มครั้งแรก (Windows / macOS / Linux)
ต้องมี Git และ Node.js 22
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

## ลำดับงานประจำ
1. `git switch -c feat/ชื่องาน` จาก `candidate` ล่าสุด
2. แก้โค้ด แล้ว `npm test` และ `npm run lint`
3. push และเปิด Pull Request เข้า `candidate`
4. รอ CI (`verify`) ผ่าน → ตรวจ → merge → อนุมัติ `candidate-release`
5. ระบบ deploy, ตรวจสุขภาพ, ย้อนกลับเมื่อไม่ผ่าน และ sync ไปเครื่องสำรองเอง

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
