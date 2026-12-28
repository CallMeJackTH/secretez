# SECRETEZ

A private, three-person perspective questionnaire about PhuPha, Gunner, and Ploom.

## Participant experience

- Human-check flow: two image challenges followed by the short fishing interaction.
- The respondent enters their name.
- Five timed multiple-choice logic riddles appear before the main questions; each has an 8-second countdown. A wrong answer or timeout restarts the five-riddle challenge.
- Exactly three open-ended answers: one question about each person.
- Each answer must contain at least 20 characters.
- Drafts are saved in the respondent's current browser/device.
- A final review appears before submission.
- One submission sends all three answers to the configured Telegram chat.
- The existing secret reward and prize-wheel experience remains available after submission.

## Stack

- Static HTML, CSS, and JavaScript in `public/`
- Vercel hosting; output directory: `public`
- Supabase Postgres and Edge Function: `career-api`
- Telegram messages are sent server-side by the Edge Function only.

## Supabase project

Project ref: `apjoutzwhwyqcjnodezv`

The live Edge Function uses:
- `career_assessments` for respondent submissions and wheel state
- `career_reward_settings` for reward code, wheel secret code, and prize configuration

The repository also contains older Secret35 migrations and a `career_submissions` migration. Do not assume those older migration files describe the complete live schema; verify the live project before applying database changes.

## Edge Function secrets

Configure these in Supabase Dashboard → Edge Functions → Secrets:

| Name | Purpose |
|---|---|
| `ADMIN_PASSWORD` | Admin console password |
| `ADMIN_JWT_SECRET` | Random signing secret, at least 32 characters |
| `TELEGRAM_BOT_TOKEN` | Token from @BotFather |
| `TELEGRAM_CHAT_ID` | Destination chat/group ID |

Supabase automatically provides `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Never expose the service-role key or Telegram token in browser code or commit them to GitHub.

Function endpoint:

`https://apjoutzwhwyqcjnodezv.supabase.co/functions/v1/career-api`

## Routes

- `/` — participant experience
- `/admin` — private admin console

## Telegram delivery

A separate formatted message section is included for each person, with the respondent name, submission timestamp, question, and answer. If Telegram delivery fails, the submission remains saved and the admin console marks it as pending so it can be retried.

## Deploy

Connect `CallMeJackTH/secretez` to Vercel with project root at repository root, no build command, and output directory `public`. Keep the `/admin` rewrite in `vercel.json`.

The Supabase Edge Function must be updated alongside the frontend because the submission API now expects exactly three answers. Do not deploy only one side of this change to production.
