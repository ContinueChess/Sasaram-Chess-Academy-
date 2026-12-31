# 1st SCA Open Chess Tournament 2027 — Website Starter

This project includes a responsive tournament website, public confirmed-player list, round/pairing/result tables, standings, Supabase admin login, secure Razorpay order creation and payment-signature verification, admin file uploads, CSV standings import and certificate PDF upload.

## Important before going live
This is a deployable starter project, not a pre-connected live payment service. You must configure your own Supabase and Razorpay accounts and test with Razorpay test mode first. Do not collect real payments until the complete flow has been tested.

## 1. Add the original poster
Create `assets/` in the repository and upload your exact poster as `tournament-banner.jpg`. If your image is PNG, change the `src` in `index.html` to `assets/tournament-banner.png`.

## 2. Supabase setup
1. Create/open your Supabase project.
2. In SQL Editor, run `supabase/schema.sql`.
3. In Authentication, create an admin user with email/password.
4. Copy that user's UUID and run:
   `insert into public.admin_users(user_id) values ('YOUR-AUTH-USER-UUID');`
5. In Project Settings → API, copy Project URL and anon public key into `config.js`.
6. Keep the service_role key private. Never paste it into `config.js` or browser code.

## 3. Razorpay setup
Use Test Mode first. Set Edge Function secrets:
- `RAZORPAY_KEY_ID`
- `RAZORPAY_KEY_SECRET`
- `RAZORPAY_WEBHOOK_SECRET` (create a webhook secret in Razorpay)

Set the public Key ID in `config.js` as `RAZORPAY_KEY_ID`. The secret must only be set as a Supabase Edge Function secret.

## 4. Deploy Supabase Edge Functions
Install Supabase CLI and link your project, then deploy:
- `supabase functions deploy create-order`
- `supabase functions deploy verify-payment`
- `supabase functions deploy razorpay-webhook`

Set secrets using the Supabase CLI:
`supabase secrets set RAZORPAY_KEY_ID=... RAZORPAY_KEY_SECRET=... RAZORPAY_WEBHOOK_SECRET=...`

Configure a Razorpay webhook URL:
`https://YOUR-PROJECT-REF.supabase.co/functions/v1/razorpay-webhook`
Subscribe to `payment.captured`, and use the exact same webhook secret.

## 5. GitHub Pages
Upload all project files to the repository root, including `index.html`, `styles.css`, `config.js`, `app.js`, and the `supabase` folder. In GitHub → Settings → Pages, choose Deploy from a branch → `main` → `/ (root)` → Save.
Your website will be available at `https://YOUR-USERNAME.github.io/YOUR-REPOSITORY/`.

## 6. Pairings and standings
Admin logs in on the website. Pairing sheet PDFs/images can be uploaded as source documents. The admin then enters or verifies board data (board, white, black, ratings, result) and saves it. The current starter does not run OCR on images/PDFs; do not publish unverified extracted data.
Standings CSV columns: `rank,player_name,points,tiebreak`. Save as UTF-8 CSV. For reliable CSV parsing, avoid commas inside player names or tie-break values.

## 7. Security and operational notes
- Public player list exposes only name, place, FIDE ID and rating; it does not expose mobile/email/DOB.
- Admin tables and private storage are restricted through `admin_users` allowlist.
- This starter uses a pending reservation to help enforce the 50-seat limit. Pending reservations expire after 15 minutes. For a production event, also configure Razorpay webhook monitoring and reconcile payments before publishing the live list.
- Add a privacy policy, terms/refund policy and organiser contact page before submitting the website to Razorpay for review.
- Certificates are uploaded as PDF files by admin in this version; automatic certificate design/generation from final standings is a separate enhancement.
- Test on desktop and mobile, with Razorpay test mode, before switching to live keys.
