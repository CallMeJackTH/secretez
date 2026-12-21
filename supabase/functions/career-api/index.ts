import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const cors = {
  "Access-Control-Allow-Origin": "*",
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
const participants: Record<string,string> = { phupha: "ภูผา", gunner: "กันเนอร์", ploom: "ปลื้ม" };
const participantOrder = ["phupha", "gunner", "ploom"];
async function getNextParticipant() {
  const { data, error } = await db.from("career_submissions").select("participant");
  if (error) throw error;
  const completed = new Set((data ?? []).map(row => row.participant));
  return participantOrder.find(id => !completed.has(id)) ?? null;
}
const questions = [
  "ถ้าต้องอธิบายตัวตนของ {name} ทั้งบุคลิก นิสัย วิธีคิด และจุดเด่น คุณจะอธิบายว่าอย่างไร? ขอเหตุการณ์จริงที่แสดงให้เห็นชัดเจน",
  "คุณคิดว่า {name} ถนัดหรือสนใจอะไรเป็นพิเศษ และมีจุดแข็งหรือจุดที่ควรพัฒนาอะไรบ้าง? เล่าตัวอย่างจากสิ่งที่เคยเห็น",
  "ในอนาคตคุณคิดว่าอาชีพหรือสายงานแบบไหนเหมาะกับ {name} มากที่สุด เพราะอะไร? อธิบายโดยเชื่อมโยงกับนิสัย ความสามารถ ความสนใจ และยกหลักฐานประกอบ"
];
const questionFor = (index: number, participant: string) => questions[index].replaceAll("{name}", participants[participant]);
function splitTextSafely(value: string, maxCodePoints: number): string[] {
  const characters = Array.from(value);
  if (characters.length === 0) return ["—"];
  const parts: string[] = [];
  for (let offset = 0; offset < characters.length; offset += maxCodePoints) {
    parts.push(characters.slice(offset, offset + maxCodePoints).join(""));
  }
  return parts;
}

async function telegram(participant: string, respondentName: string, answers: string[]) {
  const token = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
  const chatId = Deno.env.get("TELEGRAM_CHAT_ID") ?? "";
  if (!token || !chatId) throw new Error("Telegram is not configured: set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID");
  const name = participants[participant];
  const makeHeader = () =>
    "🧭 <b>SECRETEZ — CAREER INVESTIGATION</b>\n" +
    "━━━━━━━━━━━━━━━━━━━━\n" +
    "👤 <b>ผู้เข้าร่วม:</b> " + escapeHtml(respondentName) + "\n" +
    "🎯 <b>บุคคลที่ประเมิน:</b> " + name + "\n" +
    "🕒 <b>ส่งเมื่อ:</b> " + new Date().toLocaleString("th-TH", { timeZone: "Asia/Bangkok" }) + "\n" +
    "📋 <b>จำนวนคำถาม:</b> " + answers.length + " ข้อ\n" +
    "━━━━━━━━━━━━━━━━━━━━\n";

  const escapeHtml = (value: string) =>
    value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  const messages: string[] = [];
  let current = makeHeader();

  for (let i = 0; i < answers.length; i++) {
    const answer = String(answers[i] ?? "").replace(/\r\n?/g, "\n").trim();
    const pieces = splitTextSafely(answer, 3000);
    for (let part = 0; part < pieces.length; part++) {
      const heading = part === 0
        ? "<b>" + String(i + 1).padStart(2, "0") + ". " + questionFor(i, participant) + "</b>\n"
        : "<i>(ต่อเนื่อง)</i>\n";
      const section = heading + escapeHtml(pieces[part]) + "\n\n";
      if (current.length + section.length > 3900) {
        messages.push(current);
        current = makeHeader();
        // Keep the question context when a long answer continues in a new Telegram message.
        if (part > 0) {
          current += "<b>" + String(i + 1).padStart(2, "0") + ". " + questionFor(i, participant) + "</b>\n";
        }
      }
      current += section;
    }
  }

  if (current.trim()) messages.push(current);
  for (const message of messages) {
    const response = await fetch("https://api.telegram.org/bot" + token + "/sendMessage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: message,
        parse_mode: "HTML",
        disable_web_page_preview: true
      })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.ok) {
      throw new Error("Telegram API " + response.status + ": " + String(result.description ?? "Unknown Telegram error"));
    }
  }
}
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const route = new URL(req.url).pathname.split("/").filter(Boolean).pop() ?? "";
  const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};
  try {
    if (route === "questions" && req.method === "GET") return out({ questions, participants, nextParticipant: await getNextParticipant() });
    if (route === "submit" && req.method === "POST") {
      const participant = String(body.participant ?? "");
      const answers = body.answers;
      const respondentName = String(body.respondentName ?? "").trim().slice(0, 80);
      if (!respondentName) return out({ error: "respondent_name_required" }, 400);
      if (!participants[participant]) return out({ error: "invalid_participant" }, 400);
      const nextParticipant = await getNextParticipant();
      if (participant !== nextParticipant) return out({ error: "wrong_submission_order", nextParticipant, nextParticipantName: nextParticipant ? participants[nextParticipant] : null }, 409);
      if (!Array.isArray(answers) || answers.length !== questions.length || answers.some((v: unknown) => typeof v !== "string" || !v.trim() || v.length > 5000)) return out({ error: "all_answers_required" }, 400);
      const { data, error } = await db.from("career_submissions").insert({ participant, respondent_name: respondentName, answers }).select("id").single();
      if (error?.code === "23505") return out({ error: "already_submitted" }, 409);
      if (error) throw error;
      try {
        await telegram(participant, respondentName, answers);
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
        const { data, error } = await db.from("career_submissions").select("id,participant,respondent_name,answers,submitted_at,telegram_sent,telegram_error");
        if (error) throw error;
        const order = new Map(participantOrder.map((id, index) => [id, index]));
        const submissions = (data ?? []).sort((a, b) => (order.get(a.participant) ?? 99) - (order.get(b.participant) ?? 99));
        return out({ participants, questions, submissions });
      }
      if (route === "admin-retry-telegram" && req.method === "POST") {
        const participant = String(body.participant ?? "");
        if (participant && !participants[participant]) return out({ error: "invalid_participant" }, 400);
        let query = db.from("career_submissions").select("id,participant,respondent_name,answers").eq("telegram_sent", false).order("submitted_at");
        if (participant) query = query.eq("participant", participant);
        const { data: pending, error: fetchError } = await query;
        if (fetchError) throw fetchError;
        const results = [];
        for (const row of pending ?? []) {
          try {
            await telegram(row.participant, row.respondent_name ?? "ไม่ระบุชื่อ", row.answers);
            const { error: updateError } = await db.from("career_submissions").update({ telegram_sent: true, telegram_error: null }).eq("id", row.id);
            if (updateError) throw updateError;
            results.push({ participant: row.participant, sent: true });
          } catch (e) {
            const message = e instanceof Error ? e.message : "delivery_error";
            await db.from("career_submissions").update({ telegram_sent: false, telegram_error: message }).eq("id", row.id);
            results.push({ participant: row.participant, sent: false, error: message });
          }
        }
        return out({ ok: true, attempted: results.length, sent: results.filter(x => x.sent).length, failed: results.filter(x => !x.sent).length, results });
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