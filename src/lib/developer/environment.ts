// Settings the app understands, reported only as configured / not configured. Values never leave the server.
export const SETTINGS: { name: string; purpose: string; required: boolean }[] = [
  { name: "NEXT_PUBLIC_SITE_URL", purpose: "URL หลักของเว็บ", required: true },
  { name: "NEXT_PUBLIC_SUPABASE_URL", purpose: "ปลายทาง Supabase", required: true },
  { name: "NEXT_PUBLIC_SUPABASE_ANON_KEY", purpose: "คีย์สาธารณะ Supabase", required: true },
  { name: "SUPABASE_SERVICE_ROLE_KEY", purpose: "งานฝั่งเซิร์ฟเวอร์", required: true },
  { name: "ADDITIONAL_SITE_ORIGINS", purpose: "โดเมนเพิ่มเติมระหว่างย้าย", required: false },
  { name: "INTEGRATION_VAULT_KEY", purpose: "เข้ารหัส API key ในศูนย์ AI", required: false },
  { name: "GEMINI_API_KEY", purpose: "ร่างข่าวด้วย AI", required: false },
  { name: "ANTHROPIC_API_KEY", purpose: "ผู้ให้บริการ AI สำรอง", required: false },
  { name: "OPENAI_API_KEY", purpose: "ผู้ให้บริการ AI สำรอง", required: false },
  { name: "OPENROUTER_API_KEY", purpose: "ผู้ให้บริการ AI สำรอง", required: false },
  { name: "INTEGRATION_JOBS_TOKEN", purpose: "ให้ timer ในเครื่องรันคิวงาน", required: false },
  { name: "GEMINI_MODEL_TEXT", purpose: "โมเดล AI", required: false },
  { name: "LINE_MESSAGING_CHANNEL_ACCESS_TOKEN", purpose: "ตอบข้อความ LINE", required: false },
  { name: "LINE_MESSAGING_CHANNEL_SECRET", purpose: "ตรวจลายเซ็น webhook", required: false },
  { name: "LINE_LOGIN_CHANNEL_ID", purpose: "เชื่อมบัญชี LINE", required: false },
  { name: "LINE_LOGIN_CHANNEL_SECRET", purpose: "เชื่อมบัญชี LINE", required: false },
  { name: "LINE_LOGIN_CALLBACK_URL", purpose: "callback ของ LINE Login", required: false },
];

export function environmentStatus(env: Record<string, string | undefined> = process.env) {
  return SETTINGS.map((s) => ({ ...s, configured: !!env[s.name]?.trim() }));
}
