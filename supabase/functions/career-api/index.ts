import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const origin = Deno.env.get("ALLOWED_ORIGIN") ?? "*";
const cors = {
  "Access-Control-Allow-Origin": origin,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-admin-jwt",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Vary": "Origin",
};
const out = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8" } });
const encoder = new TextEncoder();
const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
const unb64url = (value: string) => Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - value.length % 4) % 4)), c => c.charCodeAt(0));
async function key() {
  const secret = Deno.env.get("ADMIN_JWT_SECRET") ?? "";
  if (secret.length < 32) throw new Error("ADMIN_JWT_SECRET must be at least 32 characters");
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
async function issueToken() {
  const head = b64url(encoder.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const payload = b64url(encoder.encode(JSON.stringify({ sub: "secretez-career-admin", exp: Math.floor(Date.now()/1000)+8*3600 })));
  const input = head + "." + payload;
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await key(), encoder.encode(input)));
  return input + "." + b64url(sig);
}
async function isAdmin(req: Request) {
  try {
    const parts = (req.headers.get("x-admin-jwt") ?? "").split(".");
    if (parts.length !== 3) return false;
    const input = parts[0] + "." + parts[1];
    if (!await crypto.subtle.verify("HMAC", await key(), unb64url(parts[2]), encoder.encode(input))) return false;
    const p = JSON.parse(new TextDecoder().decode(unb64url(parts[1])));
    return p.sub === "secretez-career-admin" && p.exp > Math.floor(Date.now()/1000);
  } catch { return false; }
}
const participants: Record<string,string> = { phupha: "ภูผา", gunner: "Gunner", ploom: "Ploom" };
const questions = [
"ถ้าต้องอธิบายตัวตนของภูผาให้คนที่ไม่เคยรู้จักฟัง คุณจะอธิบายว่าอย่างไร?",
"นิสัยหรือพฤติกรรมอะไรของภูผาที่เห็นได้ชัดที่สุด? ยกตัวอย่างเหตุการณ์ประกอบ",
"เมื่อเจอปัญหาหรือเรื่องยาก ภูผามักคิดและลงมือแก้ไขอย่างไร?",
"คุณคิดว่าภูผามีความสามารถหรือจุดแข็งด้านใดมากที่สุด? เพราะอะไร?",
"ภูผามีข้อจำกัด จุดอ่อน หรือนิสัยใดที่อาจเป็นอุปสรรคต่อการทำงาน?",
"วิชา งานอดิเรก หรือกิจกรรมแบบใดที่ภูผาทำได้ดีหรือสนใจเป็นพิเศษ?",
"ภูผาทำงานคนเดียวหรือทำงานเป็นทีมได้ดีกว่า? อธิบายจากสิ่งที่สังเกต",
"ภูผาดูสนใจการสร้างสิ่งใหม่ การแก้ปัญหา การวางแผน/บริหาร หรือการค้นคว้ามากที่สุด? เพราะอะไร?",
"เมื่อเจอสถานการณ์กดดัน ผิดพลาด หรือไม่เป็นไปตามแผน ภูผามักตอบสนองอย่างไร?",
"สภาพแวดล้อมการทำงานแบบใดน่าจะเหมาะกับภูผา? เช่น อิสระสูง มีทีม มีเป้าหมายชัด หรือเปลี่ยนแปลงตลอดเวลา",
"อะไรดูเป็นแรงจูงใจสำคัญของภูผา? เช่น ความสำเร็จ รายได้ การช่วยเหลือคน ความท้าทาย หรือการได้สร้างผลงาน",
"จากสิ่งที่คุณรู้จัก คุณคิดว่าอาชีพใดเหมาะกับภูผามากที่สุด? อธิบายเหตุผล",
"มีหลักฐานหรือเหตุการณ์ใดที่ทำให้คุณคิดว่าอาชีพนั้นเหมาะกับภูผา?",
"คุณจินตนาการว่าภูผาจะทำงานหรือใช้ชีวิตอย่างไรในอีก 5–10 ปี?",
"ถ้าจะให้คำแนะนำเรื่องการเลือกอาชีพแก่ภูผาได้เพียงหนึ่งข้อ คุณจะบอกว่าอะไร?"
];
async function telegram(participant: string, answers: string[]) {
  const token = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
  const chatId = Deno.env.get("TELEGRAM_CHAT_ID") ?? "";
  if (!token || !chatId) throw new Error("Telegram is not configured: set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID");
  const name = participants[participant];
  let message = "🧭 <b>SECRETEZ — CAREER INVESTIGATION</b>\n";
  message += "━━━━━━━━━━━━━━━━━━━━\n";
  message += "👤 <b>ผู้ตอบ:</b> " + name + "\n";
  message += "🎯 <b>บุคคลที่ประเมิน:</b> ภูผา\n";
  message += "🕒 <b>ส่งเมื่อ:</b> " + new Date().toLocaleString("th-TH", { timeZone: "Asia/Bangkok" }) + "\n";
  message += "📋 <b>จำนวนคำถาม:</b> " + answers.length + " ข้อ\n";
  message += "━━━━━━━━━━━━━━━━━━━━\n";
  answers.forEach((answer, i) => {
    const safe = answer.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
    message += "\n<b>" + String(i+1).padStart(2,"0") + ". " + questions[i] + "</b>\n" + (safe || "—") + "\n";
  });
  if (message.length > 3900) message = message.slice(0, 3850) + "\n\n…ข้อความถูกตัดเพื่อให้ Telegram รับได้";
  const response = await fetch("https://api.telegram.org/bot" + token + "/sendMessage", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text: message, parse_mode: "HTML", disable_web_page_preview: true })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.ok) throw new Error("Telegram delivery failed");
}
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const route = new URL(req.url).pathname.split("/").filter(Boolean).pop() ?? "";
  const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};
  try {
    if (route === "questions" && req.method === "GET") return out({ questions, participants });
    if (route === "submit" && req.method === "POST") {
      const participant = String(body.participant ?? "");
      const answers = body.answers;
      if (!participants[participant]) return out({ error: "invalid_participant" }, 400);
      if (!Array.isArray(answers) || answers.length !== questions.length || answers.some((v: unknown) => typeof v !== "string" || !v.trim() || v.length > 5000)) return out({ error: "all_answers_required" }, 400);
      const { data, error } = await db.from("career_submissions").insert({ participant, answers });
      if (error?.code === "23505") return out({ error: "already_submitted" }, 409);
      if (error) throw error;
      try {
        await telegram(participant, answers);
        await db.from("career_submissions").update({ telegram_sent: true, telegram_error: null }).eq("id", data.id);
        return out({ ok: true, telegramSent: true });
      } catch (e) {
        const message = e instanceof Error ? e.message : "delivery_error";
        await db.from("career_submissions").update({ telegram_sent: false, telegram_error: message }).eq("id", data.id);
        return out({ ok: true, telegramSent: false, message: "บันทึกคำตอบแล้ว แต่ส่ง Telegram ไม่สำเร็จ กรุณาตรวจการตั้งค่า Bot Token และ Chat ID" }, 202);
      }
    }
    if (route === "admin-login" && req.method === "POST") {
      const password = Deno.env.get("ADMIN_PASSWORD") ?? "";
      if (!password || String(body.password ?? "") !== password) return out({ error: "invalid_credentials" }, 401);
      return out({ token: await issueToken(), expiresIn: 28800 });
    }
    if (route.startsWith("admin-")) {
      if (!await isAdmin(req)) return out({ error: "admin_unauthorized" }, 401);
      if (route === "admin-overview" && req.method === "GET") {
        const { data, error } = await db.from("career_submissions").select("id,participant,answers,submitted_at,telegram_sent,telegram_error").order("submitted_at");
        if (error) throw error;
        return out({ participants, questions, submissions: data ?? [] });
      }
      if (route === "admin-reset" && req.method === "POST") {
        const participant = String(body.participant ?? "");
        if (!participants[participant]) return out({ error: "invalid_participant" }, 400);
        const { error } = await db.from("career_submissions").delete().eq("participant", participant);
        if (error) throw error;
        return out({ ok: true });
      }
    }
    return out({ error: "not_found" }, 404);
  } catch (error) {
    console.error("[SECRETEZ CAREER API]", error);
    return out({ error: "internal_error" }, 500);
  }
});