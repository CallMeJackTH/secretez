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
async function getRewardSettings() {\n  const { data, error } = await db.from("career_reward_settings").select("reward_code,reward_message,enabled").eq("id", true).maybeSingle();\n  if (error) throw error;\n  return data ?? { reward_code: "", reward_message: "", enabled: false };\n}\nconst participants: Record<string,string> = { phupha: "ภูผา", gunner: "กันเนอร์", ploom: "ปลื้ม" };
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
function validateAnswer(value: string): string | null {
  const text = String(value ?? "").trim();
  const chars = Array.from(text);
  if (chars.length < 50) return "minimum_50_characters";
  const meaningful = Array.from(text.normalize("NFKC").replace(/[\s\p{P}\p{S}]/gu, ""));
  if (meaningful.length < 35) return "too_little_meaningful_text";
  const normalized = meaningful.map(c => c.toLocaleLowerCase());
  if (new Set(normalized).size < 10) return "too_few_unique_characters";
  const counts = new Map<string, number>();
  for (const c of normalized) counts.set(c, (counts.get(c) ?? 0) + 1);
  if (Math.max(...counts.values()) / normalized.length > 0.45) return "excessive_character_repetition";
  const compact = normalized.join("");
  if (/(.)\1{7,}/u.test(compact)) return "repeated_character_run";
  if (/(.{2,12})\1{3,}/u.test(compact)) return "repeated_phrase";
  return null;
}
function splitTextSafely(value: string, maxCodePoints: number): string[] {
  const characters = Array.from(value);
  if (characters.length === 0) return ["—"];
  const parts: string[] = [];
  for (let offset = 0; offset < characters.length; offset += maxCodePoints) {
    parts.push(characters.slice(offset, offset + maxCodePoints).join(""));
  }
  return parts;
}

async function telegram(respondentName: string, answers: string[]) {
  const token = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
  const chatId = Deno.env.get("TELEGRAM_CHAT_ID") ?? "";
  if (!token || !chatId) throw new Error("Telegram is not configured");
  const escapeHtml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const chunks: string[] = [];
  const header = "🧭 <b>SECRETEZ — CAREER INVESTIGATION</b>\n━━━━━━━━━━━━━━━━━━━━\n👤 <b>ผู้เข้าร่วม:</b> " + escapeHtml(respondentName) + "\n📋 <b>แบบประเมิน:</b> ครบทั้ง 3 คน (9 คำถาม)\n🕒 <b>ส่งเมื่อ:</b> " + new Date().toLocaleString("th-TH", { timeZone: "Asia/Bangkok" }) + "\n━━━━━━━━━━━━━━━━━━━━\n";
  let current = header;
  for (let i = 0; i < answers.length; i++) {
    const person = participantOrder[Math.floor(i / 3)];
    const questionIndex = i % 3;
    const personHeading = questionIndex === 0 ? "\n🎯 <b>ความคิดเห็นเกี่ยวกับ" + participants[person] + "</b>\n" : "";
    const answerParts = splitTextSafely(String(answers[i]).trim(), 2400);
    for (let part = 0; part < answerParts.length; part++) {
      const questionHeading = part === 0 ? "<b>" + String(questionIndex + 1).padStart(2, "0") + ". " + questionFor(questionIndex, person) + "</b>\n" : "<i>(คำตอบต่อเนื่อง)</i>\n";
      const section = (part === 0 ? personHeading : "") + questionHeading + escapeHtml(answerParts[part]) + "\n\n";
      if (current.length + section.length > 3900) { chunks.push(current); current = header; }
      current += section;
    }
  }
  if (current.trim()) chunks.push(current);
  for (const message of chunks) {
    const response = await fetch("https://api.telegram.org/bot" + token + "/sendMessage", { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({chat_id:chatId,text:message,parse_mode:"HTML",disable_web_page_preview:true}) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.ok) throw new Error("Telegram API " + response.status + ": " + String(result.description ?? "Unknown error"));
  }
}
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const route = new URL(req.url).pathname.split("/").filter(Boolean).pop() ?? "";
  const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};
  try {
    if (route === "questions" && req.method === "GET") return out({ questions, participants });
    if (route === "submit" && req.method === "POST") {
      const respondentName = String(body.respondentName ?? "").trim().slice(0, 80);
      const answers = body.answers;
      if (!respondentName) return out({ error: "respondent_name_required" }, 400);
      if (!Array.isArray(answers) || answers.length !== 9 || answers.some((v: unknown) => typeof v !== "string" || !v.trim() || Array.from(v).length > 5000)) return out({ error: "all_nine_answers_required" }, 400);
      const invalidAnswers = answers.map((answer: string, index: number) => ({ question: index + 1, reason: validateAnswer(answer) })).filter((item: { question: number; reason: string | null }) => item.reason !== null);
      if (invalidAnswers.length) return out({ error: "answer_quality_validation_failed", invalidAnswers }, 400);
      const { data, error } = await db.from("career_assessments").insert({ respondent_name: respondentName, answers }).select("id").single();
      if (error) throw error;
      try {
        await telegram(respondentName, answers);
        await db.from("career_assessments").update({ telegram_sent: true, telegram_error: null }).eq("id", data.id);
        const reward = await getRewardSettings();\n        return out({ ok: true, telegramSent: true, reward: { enabled: reward.enabled && !!reward.reward_code, code: reward.enabled ? reward.reward_code : "", message: reward.reward_message } });
      } catch (e) {
        const message = e instanceof Error ? e.message : "delivery_error";
        await db.from("career_assessments").update({ telegram_sent: false, telegram_error: message }).eq("id", data.id);
        const reward = await getRewardSettings();\n        return out({ ok: true, telegramSent: false, message: "บันทึกคำตอบแล้ว แต่ส่ง Telegram ไม่สำเร็จ", reward: { enabled: reward.enabled && !!reward.reward_code, code: reward.enabled ? reward.reward_code : "", message: reward.reward_message } }, 202);
      }
    }
    if (route === "admin-login" && req.method === "POST") {
      const password = Deno.env.get("ADMIN_PASSWORD") ?? "";
      if (!password || String(body.password ?? "") !== password) return out({ error: "invalid_credentials" }, 401);
      return out({ token: await issueToken(), expiresIn: 28800 });
    }
    if (route.startsWith("admin-")) {
      if (!await isAdmin(req)) return out({ error: "admin_unauthorized" }, 401);
      if (route === "admin-reward-settings" && req.method === "GET") {\n        const reward = await getRewardSettings();\n        return out({ code: reward.reward_code, message: reward.reward_message, enabled: reward.enabled });\n      }\n      if (route === "admin-reward-settings" && req.method === "POST") {\n        const code = String(body.code ?? "").trim().slice(0, 80);\n        const message = String(body.message ?? "").trim().slice(0, 500);\n        const enabled = body.enabled === true;\n        if (enabled && code.length < 3) return out({ error: "reward_code_must_be_at_least_3_characters" }, 400);\n        const { error } = await db.from("career_reward_settings").upsert({ id: true, reward_code: code, reward_message: message || "นำรหัสนี้ไปบอกภูผา กันเนอร์ หรือปลื้ม 1 ใน 3 คน หากตอบถูกจะได้รับโบนัสรางวัล", enabled, updated_at: new Date().toISOString() }, { onConflict: "id" });\n        if (error) throw error;\n        return out({ ok: true });\n      }\n      if (route === "admin-overview" && req.method === "GET") {
        const { data, error } = await db.from("career_assessments").select("id,respondent_name,answers,submitted_at,telegram_sent,telegram_error").order("submitted_at", { ascending: false });
        if (error) throw error;
        return out({ participants, questions, submissions: data ?? [] });
      }
      if (route === "admin-retry-telegram" && req.method === "POST") {
        const { data: pending, error } = await db.from("career_assessments").select("id,respondent_name,answers").eq("telegram_sent", false).order("submitted_at");
        if (error) throw error;
        const results = [];
        for (const row of pending ?? []) {
          try {
            await telegram(row.respondent_name, row.answers);
            const { error: updateError } = await db.from("career_assessments").update({ telegram_sent: true, telegram_error: null }).eq("id", row.id);
            if (updateError) throw updateError;
            results.push({ id: row.id, respondent_name: row.respondent_name, sent: true });
          } catch (e) {
            const message = e instanceof Error ? e.message : "delivery_error";
            await db.from("career_assessments").update({ telegram_error: message }).eq("id", row.id);
            results.push({ id: row.id, respondent_name: row.respondent_name, sent: false, error: message });
          }
        }
        return out({ ok: true, attempted: results.length, sent: results.filter(x => x.sent).length, failed: results.filter(x => !x.sent).length, results });
      }
      if (route === "admin-reset" && req.method === "POST") {
        const id = String(body.id ?? "");
        if (!id) return out({ error: "assessment_id_required" }, 400);
        const { error } = await db.from("career_assessments").delete().eq("id", id);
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