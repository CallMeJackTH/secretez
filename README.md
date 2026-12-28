# SECRETEZ — Career Investigation

A private three-participant career and personality observation study focused on PhuPha.

## Participants
- `phupha` — PhuPha (self-assessment)
- `gunner` — Gunner
- `ploom` — Ploom

Each participant has one open-ended question (three answers total): what PhuPha, Gunner, and Ploom are like, and why the respondent sees them that way. The site saves local drafts, requires a final review, and accepts one final submission per participant. Admin can inspect all responses, compare answers question by question, export JSON/CSV, and reset an individual participant.

## Stack
- Static HTML/CSS/JavaScript on Vercel (`public/`)
- Supabase Postgres + Edge Function (`career-api`)
- Telegram Bot delivery from the Edge Function only
- RLS enabled; submissions are not exposed to browser clients

## Supabase
Project ref: `apjoutzwhwyqcjnodezv`

The `career_submissions` table is created by migration `20261221_career_investigation`. It stores the final answer set, submission time, and Telegram delivery status. Participant is unique to prevent duplicate submissions.

The Edge Function `career-api` is deployed. Configure these secrets in Supabase Dashboard → Edge Functions → Secrets:

| Name | Purpose |
|---|---|
| `ADMIN_PASSWORD` | Admin login password (use a strong password) |
| `ADMIN_JWT_SECRET` | Random secret, at least 32 characters |
| `TELEGRAM_BOT_TOKEN` | Token from @BotFather |
| `TELEGRAM_CHAT_ID` | Destination chat/group ID |
| `ALLOWED_ORIGIN` | Exact production site origin |

Supabase automatically provides `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Never expose the service role key or Telegram token in browser code or commit them to GitHub.

Function endpoint:
`https://apjoutzwhwyqcjnodezv.supabase.co/functions/v1/career-api`

## Routes
- `/` — participant questionnaire
- `/admin` — private admin console

## Telegram message format
One separate formatted message is sent per participant after final submission. It includes the participant name, subject, timestamp, and all three answers, one per person. If Telegram is not configured or delivery fails, the submission remains saved and the admin console shows it as pending.

## Deploy
Connect `CallMeJackTH/secretez` to Vercel with project root at repository root, no build command, and output directory `public`. Ensure the `/admin` rewrite in `vercel.json` remains enabled.

After the production domain is known, set `ALLOWED_ORIGIN` in Supabase to that exact origin.

## Notes
- Drafts are stored in the participant's current browser/device.
- Final submissions are stored server-side and cannot be changed by participants.
- Admin reset deletes only the selected participant's submission and permits that participant to submit again.
- Career suggestions should distinguish repeated observations, single-person opinions, conflicting evidence, and unknowns. They are exploratory guidance, not a guaranteed prediction.
