# 1st SCA Open Chess Tournament 2027 — GitHub Pages + Supabase

A responsive tournament website for Sasaram Chess Academy. This release includes:

- Player registration and Razorpay checkout (₹500 default; configurable in Supabase settings)
- Server-side Razorpay order creation, signature verification and captured-payment check
- Razorpay webhook reconciliation
- Public confirmed-player list with search
- Public round-wise pairings, results and standings
- Admin email/password login protected by the `admin_users` allowlist
- Admin pairing/result entry
- Publicly published pairing sheets, standings reports, photos and documents (PDF, JPG, PNG, WebP, CSV, XLS/XLSX, DOC/DOCX; 15 MB maximum)
- Optional CSV import into the live standings table
- Admin-controlled round count (1–20)

**Certificate upload/search is intentionally not included in this release**, as requested. It can be added after the tournament website and payment workflow are configured.

## Project layout

```text
index.html
styles.css
config.js
app.js
schema.sql
supabase/
  config.toml
  functions/
    create-order/index.ts
    verify-payment/index.ts
    razorpay-webhook/index.ts
```

## 1. GitHub Pages

1. Create a new GitHub repository.
2. Upload the complete contents of this folder, preserving the `supabase/functions/...` folders.
3. In **Settings → Pages**, select **Deploy from a branch**, branch `main`, folder `/ (root)`.
4. Add your tournament poster at `assets/tournament-banner.jpg`. If you do not have it yet, the website displays a built-in fallback banner.

## 2. Supabase database and admin

1. Create/open your Supabase project.
2. Open **SQL Editor** and run the complete `schema.sql` file once.
3. In **Authentication → Users**, create your admin email/password account.
4. Copy the admin user's UUID and run this SQL, replacing the placeholder:

```sql
insert into public.admin_users(user_id)
values ('YOUR-AUTH-USER-UUID')
on conflict do nothing;
```

5. In **Project Settings → API**, copy the Project URL and publishable/anon public key into `config.js`.
6. Never put the Supabase `service_role` key in `config.js`, GitHub, HTML or browser JavaScript.

The public website reads only paid registrations through a restricted view. Email, mobile and date of birth are not exposed in the public player list.

## 3. Razorpay configuration

Start with Razorpay **Test Mode**. Add the following as Supabase Edge Function secrets (not in `config.js`):

- `RAZORPAY_KEY_ID`
- `RAZORPAY_KEY_SECRET`
- `RAZORPAY_WEBHOOK_SECRET`
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`

The `RAZORPAY_KEY_ID` in `config.js` is the public checkout key ID. The key secret, webhook secret and service-role key must remain server-side.

In Razorpay Dashboard, begin in Test Mode and set payment capture to **automatic capture** if that option is available for your account. The `verify-payment` Edge Function also attempts server-side capture when Razorpay reports the payment as `authorized`, then fetches the payment again and confirms only `captured` payments. Do not publish live keys until the full test flow passes.

## 4. Deploy Edge Functions

Install and authenticate the Supabase CLI, then link the project:

```bash
supabase login
supabase link --project-ref YOUR_PROJECT_REF
supabase secrets set RAZORPAY_KEY_ID=... RAZORPAY_KEY_SECRET=... RAZORPAY_WEBHOOK_SECRET=... SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=...
supabase functions deploy create-order
supabase functions deploy verify-payment
supabase functions deploy razorpay-webhook
```

If your Supabase project already injects `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` into Edge Functions, keep the project-provided values; do not replace them with a different project's values.

## 5. Razorpay webhook

In Razorpay Dashboard → Webhooks, add:

`https://YOUR_PROJECT_REF.supabase.co/functions/v1/razorpay-webhook`

Subscribe to `payment.captured`. Set the webhook secret to exactly the same value stored as `RAZORPAY_WEBHOOK_SECRET` in Supabase. The included `supabase/config.toml` disables JWT verification only for this webhook endpoint because Razorpay does not send a Supabase JWT.

## 6. Tournament configuration

The initial settings are 5 rounds, 50 seats and ₹500. To change the number of rounds, sign in to the website's Admin Dashboard and use **Tournament round settings**. The public round tabs and admin selectors update from the database setting.

To change fee or seat limit, update the single settings row in Supabase SQL Editor, for example:

```sql
update public.tournament_settings
set entry_fee_paise = 50000, seat_limit = 50
where id = 1;
```

Amounts are in paise (₹500 = 50000). If the fee is changed, update the visible ₹500 text in `index.html` and test checkout again.

## 7. Admin operations

- **Pairings:** choose round, enter board number, White/Black player names and ratings, choose result, then save. Existing board number in the same round is updated.
- **Pairing sheet / photo:** upload PDF, JPG, PNG, WebP, CSV, Excel or Word files for the selected round. Files are published in the public Files & Photos section. The site does not automatically read pairings from a photo/PDF; enter board pairings in the Admin form.
- **Standings report / photo:** upload a PDF, image, Excel, Word or CSV report. This publishes the original file for players and parents.
- **Live standings import:** if you also want the standings table updated automatically, select a CSV and press “IMPORT CSV INTO LIVE STANDINGS”. Required headers are `rank,player_name,points`; `tiebreak` is optional. Example:

```csv
rank,player_name,points,tiebreak
1,Player One,4.0,12.5
2,Player Two,3.5,10.0
```

- **Final standings:** the Current Standings section displays the round selected as final in tournament settings. Changing total rounds also changes the final round.

## 8. Before going live

This package has been statically checked, but it has **not** been connected to your Supabase or Razorpay accounts and no live/test transaction has been executed from this environment. Before accepting real payments:

1. Run the SQL and create the admin allowlist row.
2. Deploy all three Edge Functions and set the secrets.
3. Configure the webhook.
4. Test successful payment, failed payment, closed checkout, duplicate webhook and full-capacity cases in Razorpay Test Mode.
5. Confirm that only captured payments appear in the public player list.
6. Add your privacy policy, refund/withdrawal policy and organiser contact details before live payment onboarding.

Never share Razorpay secrets or the Supabase service-role key in chat or public repositories.
