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
async function getRewardSettings() {
  const { data, error } = await db.from("career_reward_settings").select("reward_code,reward_message,enabled,secret_code,wheel_prizes,wheel_prize_weights").eq("id", true).maybeSingle();
  if (error) throw error;
  return data ?? { reward_code: "", reward_message: "", enabled: false, secret_code: "", wheel_prizes: ["0 บาท", "10 บาท", "100 บาท", "โบนัสพิเศษ"], wheel_prize_weights: [0,0,0,1] };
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
  "{name} เป็นคนยังไง? ทำไมถึงคิดว่าเขาเป็นคนแบบนั้น? เล่าจากสิ่งที่คุณรู้จักหรือเคยพบเจอจริง"
];
const questionFor = (index: number, participant: string) => questions[index].replaceAll("{name}", participants[participant]);
function validateAnswer(value: string): string | null {
  return Array.from(String(value ?? "").trim()).length < 20 ? "minimum_20_characters" : null;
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
  const header = "🧭 <b>SECRETEZ — CAREER INVESTIGATION</b>\n━━━━━━━━━━━━━━━━━━━━\n👤 <b>ผู้เข้าร่วม:</b> " + escapeHtml(respondentName) + "\n📋 <b>แบบประเมิน:</b> ครบทั้ง 3 คน (3 คำถาม)\n🕒 <b>ส่งเมื่อ:</b> " + new Date().toLocaleString("th-TH", { timeZone: "Asia/Bangkok" }) + "\n━━━━━━━━━━━━━━━━━━━━\n";
  let current = header;
  for (let i = 0; i < answers.length; i++) {
    const person = participantOrder[i];
    const personHeading = "\n🎯 <b>ความคิดเห็นเกี่ยวกับ" + participants[person] + "</b>\n";
    const answerParts = splitTextSafely(String(answers[i]).trim(), 2400);
    for (let part = 0; part < answerParts.length; part++) {
      const questionHeading = part === 0 ? "<b>" + questionFor(0, person) + "</b>\n" : "<i>(คำตอบต่อเนื่อง)</i>\n";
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
async function telegramEvent(message: string) {
  const token = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
  const chatId = Deno.env.get("TELEGRAM_CHAT_ID") ?? "";
  if (!token || !chatId) throw new Error("Telegram is not configured");
  const response = await fetch("https://api.telegram.org/bot" + token + "/sendMessage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text: message, parse_mode: "HTML", disable_web_page_preview: true })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.ok) throw new Error("Telegram API " + response.status + ": " + String(result.description ?? "Unknown error"));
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
      if (!Array.isArray(answers) || answers.length !== 3 || answers.some((v: unknown) => typeof v !== "string" || !v.trim() || Array.from(v).length > 5000)) return out({ error: "all_three_answers_required" }, 400);
      const invalidAnswers = answers.map((answer: string, index: number) => ({ question: index + 1, reason: validateAnswer(answer) })).filter((item: { question: number; reason: string | null }) => item.reason !== null);
      if (invalidAnswers.length) return out({ error: "answer_quality_validation_failed", invalidAnswers }, 400);
      const { data, error } = await db.from("career_assessments").insert({ respondent_name: respondentName, answers }).select("id").single();
      if (error) throw error;
      try {
        await telegram(respondentName, answers);
        await db.from("career_assessments").update({ telegram_sent: true, telegram_error: null }).eq("id", data.id);
        const reward = await getRewardSettings();
        return out({ ok: true, assessmentId: data.id, telegramSent: true, reward: { enabled: reward.enabled && !!reward.reward_code, code: reward.enabled ? reward.reward_code : "", message: reward.reward_message } });
      } catch (e) {
        const message = e instanceof Error ? e.message : "delivery_error";
        await db.from("career_assessments").update({ telegram_sent: false, telegram_error: message }).eq("id", data.id);
        const reward = await getRewardSettings();
        return out({ ok: true, assessmentId: data.id, telegramSent: false, message: "บันทึกคำตอบแล้ว แต่ส่ง Telegram ไม่สำเร็จ", reward: { enabled: reward.enabled && !!reward.reward_code, code: reward.enabled ? reward.reward_code : "", message: reward.reward_message } }, 202);
      }
    }

    if (route === "cipher-stage" && req.method === "POST") {
      const assessmentId = String(body.assessmentId ?? "");
      const stage = Number(body.stage);
      const answer = String(body.answer ?? "").trim().toUpperCase().replace(/\s+/g, "");
      const stageAnswers = ["SECRET", "PRIZE", "BONUS", "SECRET", "PRIZE", "SECRET"];
      if (!/^[0-9a-f-]{36}$/i.test(assessmentId)) return out({ error: "invalid_assessment_id" }, 400);
      if (!Number.isInteger(stage) || stage < 1 || stage > 6) return out({ error: "invalid_stage" }, 400);
      const { data: assessment, error: assessmentError } = await db.from("career_assessments").select("id,cipher_stage").eq("id", assessmentId).maybeSingle();
      if (assessmentError) throw assessmentError;
      if (!assessment) return out({ error: "assessment_not_found" }, 404);
      const currentStage = Number(assessment.cipher_stage || 0);
      if (stage <= currentStage) return out({ ok: true, alreadyPassed: true, stage, currentStage, completed: currentStage >= 6 });
      if (stage !== currentStage + 1) return out({ error: "stage_locked", currentStage }, 409);
      if (answer !== stageAnswers[stage - 1]) return out({ error: "incorrect_answer" }, 403);
      const { data: updated, error: updateError } = await db.from("career_assessments").update({ cipher_stage: stage }).eq("id", assessmentId).eq("cipher_stage", currentStage).select("id,cipher_stage").maybeSingle();
      if (updateError) throw updateError;
      if (!updated) {
        const { data: latest, error: latestError } = await db.from("career_assessments").select("cipher_stage").eq("id", assessmentId).maybeSingle();
        if (latestError) throw latestError;
        const latestStage = Number(latest?.cipher_stage || 0);
        if (latestStage < stage) return out({ error: "stage_locked", currentStage: latestStage }, 409);
        return out({ ok: true, alreadyPassed: true, stage, currentStage: latestStage, completed: latestStage >= 6 });
      }
      return out({ ok: true, stage, currentStage: stage, completed: stage === 6 });
    }
    if (route === "secret-challenge" && req.method === "POST") {
      const assessmentId = String(body.assessmentId ?? "");
      if (!/^[0-9a-f-]{36}$/i.test(assessmentId)) return out({ error: "invalid_assessment_id" }, 400);
      const { data: assessment, error: assessmentError } = await db.from("career_assessments")
        .select("id,cipher_stage,secret_reward_claimed_at").eq("id", assessmentId).maybeSingle();
      if (assessmentError) throw assessmentError;
      if (!assessment) return out({ error: "assessment_not_found" }, 404);
      if (Number(assessment.cipher_stage || 0) < 6) return out({ error: "cipher_not_completed" }, 403);
      if (assessment.secret_reward_claimed_at) return out({ ok: true, reward: "100 บาท", alreadyClaimed: true });
      const { data, error } = await db.from("career_assessments").update({ secret_reward_claimed_at: new Date().toISOString() })
        .eq("id", assessmentId).is("secret_reward_claimed_at", null).select("id,respondent_name").maybeSingle();
      if (error) throw error;
      if (data) {
        const safeName = String(data.respondent_name || "ไม่ระบุชื่อ").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        let notificationSent = false;
        try {
          await telegramEvent("🏆 <b>SECRETEZ — SECRET REWARD WON</b>\n━━━━━━━━━━━━━━━━━━━━\n👤 <b>ผู้เล่น:</b> " + safeName + "\n💰 <b>รางวัล:</b> 100 บาท\n✅ <b>สถานะ:</b> ผ่านการถอดรหัสครบทั้ง 6 ด่าน\n📦 <b>ขั้นตอนถัดไป:</b> เตรียมมอบรางวัลให้ผู้เล่น\n🕒 <b>เวลา:</b> " + new Date().toLocaleString("th-TH", { timeZone: "Asia/Bangkok" }) + "\n━━━━━━━━━━━━━━━━━━━━\n<i>ระบบบันทึกการชนะแล้ว แต่ยังไม่ได้โอนเงินอัตโนมัติ</i>");
          notificationSent = true;
        } catch (notifyError) { console.error("[SECRETEZ TELEGRAM SECRET REWARD]", notifyError); }
        return out({ ok: true, reward: "100 บาท", alreadyClaimed: false, notificationSent });
      }
      return out({ ok: true, reward: "100 บาท", alreadyClaimed: true });
    }

    if (route === "wheel-unlock" && req.method === "POST") {
      const assessmentId = String(body.assessmentId ?? "");
      const secretCode = String(body.secretCode ?? "").trim();
      if (!/^[0-9a-f-]{36}$/i.test(assessmentId)) return out({ error: "invalid_assessment_id" }, 400);
      const settings = await getRewardSettings();
      if (!settings.secret_code || secretCode !== settings.secret_code) return out({ error: "invalid_secret_code" }, 403);
      const { data, error } = await db.from("career_assessments")
        .update({ wheel_unlocked_at: new Date().toISOString() })
        .eq("id", assessmentId)
        .is("wheel_unlocked_at", null)
        .select("id,wheel_bonus_spins,wheel_spins_used,wheel_unlocked_at")
        .maybeSingle();
      if (error) throw error;
      let record = data;
      if (!record) {
        const { data: existing, error: readError } = await db.from("career_assessments")
          .select("id,wheel_bonus_spins,wheel_spins_used,wheel_unlocked_at")
          .eq("id", assessmentId).maybeSingle();
        if (readError) throw readError;
        if (!existing) return out({ error: "assessment_not_found" }, 404);
        record = existing;
      }
      return out({
        ok: true,
        alreadyUnlocked: !data,
        prizes: Array.isArray(settings.wheel_prizes) ? settings.wheel_prizes : [],
        weights: Array.isArray(settings.wheel_prize_weights) && settings.wheel_prize_weights.length === (Array.isArray(settings.wheel_prizes) ? settings.wheel_prizes.length : 0) ? settings.wheel_prize_weights : (settings.wheel_prizes || []).map(() => 1),
        spinsRemaining: Math.max(0, 5 + Number(record.wheel_bonus_spins || 0) - Number(record.wheel_spins_used || 0))
      });
    }
    if (route === "wheel-spin" && req.method === "POST") {
      const assessmentId = String(body.assessmentId ?? "");
      const spinId = String(body.spinId ?? "");
      if (!/^[0-9a-f-]{36}$/i.test(assessmentId) || !/^[0-9a-f-]{36}$/i.test(spinId)) return out({ error: "invalid_spin_request" }, 400);
      const { data, error } = await db.rpc("consume_career_spin", {
        p_assessment_id: assessmentId,
        p_spin_id: spinId
      });
      if (error) throw error;
      if (!data?.ok) {
        const status = data?.error === "no_spins_remaining" ? 409 : data?.error === "assessment_not_found" ? 404 : 400;
        return out({ error: data?.error || "spin_failed" }, status);
      }
      if (Number(data.spinsRemaining) === 0 && data.replayed !== true) {
        try {
          const { data: player, error: playerError } = await db.from("career_assessments").select("respondent_name").eq("id", assessmentId).maybeSingle();
          if (playerError) throw playerError;
          const safeName = String(player?.respondent_name || "ไม่ระบุชื่อ").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
          await telegramEvent("🎡 <b>SECRETEZ — WHEEL COMPLETED</b>\n━━━━━━━━━━━━━━━━━━━━\n👤 <b>ผู้เล่น:</b> " + safeName + "\n🎯 <b>สถานะ:</b> หมุนวงล้อครบทุกสิทธิ์แล้ว\n🔐 <b>ขั้นตอนถัดไป:</b> ทำภารกิจถอดรหัส 6 ด่านให้ครบเพื่อปลดล็อกรางวัล 100 บาท\n🕒 <b>เวลา:</b> " + new Date().toLocaleString("th-TH", { timeZone: "Asia/Bangkok" }) + "\n━━━━━━━━━━━━━━━━━━━━");
        } catch (notifyError) { console.error("[SECRETEZ TELEGRAM WHEEL COMPLETED]", notifyError); }
      }
      return out(data);
    }
    if (route === "admin-login" && req.method === "POST") {
      const password = Deno.env.get("ADMIN_PASSWORD") ?? "";
      if (!password || String(body.password ?? "") !== password) return out({ error: "invalid_credentials" }, 401);
      return out({ token: await issueToken(), expiresIn: 28800 });
    }
    if (route.startsWith("admin-")) {
      if (!await isAdmin(req)) return out({ error: "admin_unauthorized" }, 401);
      if (route === "admin-reward-settings" && req.method === "GET") {
        const reward = await getRewardSettings();
        return out({ code: reward.reward_code, message: reward.reward_message, enabled: reward.enabled });
      }
      if (route === "admin-reward-settings" && req.method === "POST") {
        const code = String(body.code ?? "").trim().slice(0, 80);
        const message = String(body.message ?? "").trim().slice(0, 500);
        const enabled = body.enabled === true;
        if (enabled && code.length < 3) return out({ error: "reward_code_must_be_at_least_3_characters" }, 400);
        const { error } = await db.from("career_reward_settings").upsert({ id: true, reward_code: code, reward_message: message || "นำรหัสนี้ไปบอกภูผา กันเนอร์ หรือปลื้ม 1 ใน 3 คน หากตอบถูกจะได้รับโบนัสรางวัล", enabled, updated_at: new Date().toISOString() }, { onConflict: "id" });
        if (error) throw error;
        return out({ ok: true });
      }

      if (route === "admin-wheel-settings" && req.method === "GET") {
        const settings = await getRewardSettings();
        return out({
          secretCode: settings.secret_code || "",
          prizes: Array.isArray(settings.wheel_prizes) ? settings.wheel_prizes : [],
          weights: Array.isArray(settings.wheel_prize_weights) ? settings.wheel_prize_weights : [],
        });
      }
      if (route === "admin-wheel-settings" && req.method === "POST") {
        const secretCode = String(body.secretCode ?? "").trim().slice(0, 80);
        let prizes = Array.isArray(body.prizes)
          ? body.prizes.map((value: unknown) => String(value ?? "").trim()).filter((value: string) => value.length > 0)
          : [];
        let weights = Array.isArray(body.weights) ? body.weights.map((value: unknown) => Number(value)) : prizes.map(() => 1);
        for (const fixedPrize of ["0 บาท", "10 บาท", "100 บาท"]) { if (!prizes.includes(fixedPrize)) { prizes.push(fixedPrize); weights.push(0); } else { weights[prizes.indexOf(fixedPrize)] = 0; } }
        if (secretCode.length < 4) return out({ error: "secret_code_must_be_at_least_4_characters" }, 400);
        if (prizes.length < 2 || prizes.length > 16 || prizes.some((value: string) => value.length > 80)) {
          return out({ error: "wheel_requires_2_to_16_prizes_each_max_80_characters" }, 400);
        }
        if (weights.length !== prizes.length || weights.some((value: number) => !Number.isFinite(value) || value < 0 || value > 100000) || weights.every((value: number) => value === 0)) {
          return out({ error: "weights_must_match_prizes_and_include_a_positive_value" }, 400);
        }
        const current = await getRewardSettings();
        const { error } = await db.from("career_reward_settings").upsert({
          id: true,
          reward_code: current.reward_code || "",
          reward_message: current.reward_message || "",
          enabled: current.enabled === true,
          secret_code: secretCode,
          wheel_prizes: prizes,
          wheel_prize_weights: weights,
          updated_at: new Date().toISOString()
        }, { onConflict: "id" });
        if (error) throw error;
        return out({ ok: true });
      }
      if (route === "admin-wheel-grant" && req.method === "POST") {
        const id = String(body.id ?? "");
        const amount = Math.max(1, Math.min(20, Math.floor(Number(body.amount) || 1)));
        if (!/^[0-9a-f-]{36}$/i.test(id)) return out({ error: "invalid_assessment_id" }, 400);
        const { data: current, error: readError } = await db.from("career_assessments")
          .select("id,wheel_bonus_spins").eq("id", id).maybeSingle();
        if (readError) throw readError;
        if (!current) return out({ error: "assessment_not_found" }, 404);
        const { error } = await db.from("career_assessments")
          .update({ wheel_bonus_spins: Number(current.wheel_bonus_spins || 0) + amount })
          .eq("id", id);
        if (error) throw error;
        return out({ ok: true, bonusSpins: Number(current.wheel_bonus_spins || 0) + amount });
      }
      if (route === "admin-overview" && req.method === "GET") {
        const { data, error } = await db.from("career_assessments").select("id,respondent_name,answers,submitted_at,telegram_sent,telegram_error,wheel_unlocked_at,wheel_spins_used,wheel_bonus_spins,secret_reward_claimed_at").order("submitted_at", { ascending: false });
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