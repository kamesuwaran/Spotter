# SPOTTER: Spot Scams. Stop Fraud.

A web app that helps people check suspicious messages, links, images, audio, video and documents for scam warning signs.

**Live site:** https://kxm-spotter-01.netlify.app

## Features
- No sign-up. Saved reports are linked to the visitor's browser (Supabase anonymous sign-in).
- Text, link, image, audio, video, PDF and DOCX checks, plus exported chat imports.
- Risk score, warning signs, recommended next steps and follow-up questions.
- History with search, risk filter and delete.
- Temporary uploads are deleted after processing, with an hourly cleanup job.
- Liquid glass interface, dark and light themes, result effects.
- Safety tips and India's 1930 cyber crime helpline.

## How it works
Frontend (HTML, CSS, JavaScript) → Netlify Functions → Google Gemini, with Supabase for sessions, database and temporary storage.

Standard mode starts with `gemini-3.5-flash-lite`; if it is slow or busy, `gemini-3.6-flash` and `gemini-3.8-flash` are tried alongside. Deep Review uses `gemini-4-carbon` and needs paid API access.

## Setup
1. Run `supabase/schema.sql` in your Supabase project.
2. In Supabase Authentication, allow anonymous sign-ins.
3. Add these environment variables in Netlify (never commit real values):
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `GEMINI_API_KEY`
4. Set your publishable Supabase settings in `public/config.js`.
5. Deploy to Netlify. Run tests with `npm test`.

## Limitations
- Results are AI-generated risk indicators, not proof. A low score does not mean something is safe.
- SPOTTER cannot reliably tell whether media is AI-generated.
- There is no daily usage limit in the current database setup, so watch your API usage.
