# Launch checklist

Each line says who does it and how you know it is done. The page `/admin/launch` (platform administrators) shows which settings are in place; it cannot tell you a provider works, so each provider has a "prove it" step. Work top to bottom. Do not onboard a real company until every line in sections A to E is ticked.

## A. Server and database (you, on Ubuntu; see `UBUNTU.md`)
- [ ] Provision an Ubuntu 22.04/24.04 server (2 GB RAM or more) and point the domain's DNS at it.
- [ ] Run `deploy/ubuntu/install.sh`; confirm HTTPS works and `http://` redirects to `https://`.
- [ ] Confirm only ports 22, 80 and 443 are open (`sudo ufw status`; test from outside).
- [ ] Review `/etc/housy/housy.env` (the generated file; the left column is the name):

| Name | Value | Notes |
|---|---|---|
| `DATABASE_URL`, `MIGRATION_DATABASE_URL` | local PostgreSQL owner connection, written by `install.sh` | The deploy step creates the restricted `estate_app` role |
| `APP_DB_PASSWORD` | random, 24+ characters | |
| `MFA_ENCRYPTION_KEY` | random, 32+ characters | **Never change after people turn on two-step** |
| `SETUP_TOKEN` | random, 24+ characters | Remove after step A8 |
| `NEXT_PUBLIC_APP_URL` | `https://your-domain` | |
| `NEXT_PUBLIC_PLATFORM_NAME` | optional: leave unset for Housy | |
| `CRON_SECRET`, `UNSUBSCRIBE_SECRET` | random, 24+ characters each | |
| `SEED_DEMO_DATA` | unset or `false` | |

Everything else (email, payments, text messages, identity checks, push keys, maps, contact and legal details, the AI key, the two-step rule for administrators) is set in the admin area, not here: see the steps below.

- [ ] Run `deploy.sh`. It applies migrations and checks health. Open `/api/health`: it answers `"ok":true`.
- [ ] Open `/setup` with the setup token and create the first platform administrator. Then **remove `SETUP_TOKEN`** and restart the service.
- [ ] A8: sign in as that administrator at the staff page `/auth/login` (the public `/login` refuses administrator accounts, and `/admin` shows "not found" to everyone else), open `/me/security`, turn on two-step sign-in, save the recovery codes somewhere safe (not on the same phone). Create a **second** platform administrator, so one lost phone is not a lockout: the person joins as Personal with an email used only for administration, then *Admin → People → their account → Make platform administrator* (you type their email to confirm; they are emailed and must turn on two-step sign-in at their first staff sign-in).
- [ ] In *Admin → Connections*: connect outgoing email (Resend, or your host's SMTP) and press **Send me a test email**; fill in Contact and legal details; press **Make keys** under Push notifications; add a map tile provider; add Dojah or Youverify keys if you use automatic identity checks; then turn on **Platform administrators must use two-step sign-in**. In *Admin → Settings*: Paystack (live key once approved), and the rest you use. Opening these pages asks for your password again if you have not confirmed it in the last 15 minutes.
- [ ] Add an uptime monitor on `/api/health` that alerts you by email or text, and certbot check: `sudo certbot renew --dry-run`.
- [ ] Open *Admin → Crash reports* once a day in the first weeks: pages that broke for someone appear there with the page, device and how often. Mark each fixed once it is dealt with (it reopens by itself if it happens again).
- [ ] Run the load test against the live server at a quiet hour (`BASE_URL=https://your-domain LOAD_STEPS=25,50,100 npx tsx scripts/load-test.ts`) and keep the report.
- [ ] Open `/admin/launch`. Every row is Ready, or you understand and accept each warning.

## B. Backups (you)
- [ ] Set `BACKUP_RSYNC_TARGET` so each nightly dump is copied to **another machine**; run `sudo housy-backup` and confirm the copy arrived. Note that restore is to the night of a dump, not to the minute.
- [ ] Run `scripts/backup-restore-check.sh` against a copy of production (needs `pg_dump`). It must end with "Restored database matches the original".
- [ ] Do one **practice restore** by the steps in `RUNBOOK.md` section 3.4 into a scratch database, and sign in to it. Write down how long it took.

## C. Email (you and the email provider)
- [ ] Confirm the schedules are running: `systemctl list-timers 'housy-*'` shows notifications (10 minutes), billing (daily) and backup (nightly). Run `sudo -u housy housy-job notifications` once by hand; it must finish without error.
- [ ] Use "Forgot password" on a real address you own. The email arrives within a few minutes and the link works once.
- [ ] `/api/health?detail=1` (with the cron secret) shows email queue empty.
- [ ] Paying contractors (optional, per company): in a company workspace, *Paying contractors → Your company's Paystack*, save a test secret key, copy the payout address into Paystack's webhook setting, turn off the transfer OTP in Paystack, add a contractor's bank account, ask for a payment as one user and approve it as another: it shows as sent, then paid.
- [ ] Text messages (optional): open an account with Termii (sender ID approved) or Twilio (a number or Messaging Service), enter the keys in *Admin → Settings → Text messages*, turn on "Text me important notices" with your own mobile number in Notification settings, and change your password: the security alert text arrives within ten minutes.
- [ ] Incoming email (optional): set the inbound domain in *Admin → Settings → Incoming email*, follow the Postmark steps shown there, and forward one email to a company's address: it appears in Correspondence.

## D. Payments (you and Paystack)
- [ ] Register the webhook address `https://your-domain/api/webhooks/paystack` in the Paystack dashboard.
- [ ] With the **test** key first: pay a test invoice; it shows paid, once, and the books check (`/admin/finance?check=1`) says Balanced.
- [ ] Switch to the live key. Pay one real small invoice with a real card, then refund it. Confirm the books check still says Balanced.
- [ ] If Paystack is not ready, launch with bank-transfer payments recorded by the administrator. Say so in the pilot brief.
- [ ] The keys can be entered in *Admin → Settings → Paystack* instead of the env file (stored encrypted; the env file wins if both are set).
- [ ] Set Housy's commission in *Admin → Settings → Commission* (rent, inspection fees, other payments).
- [ ] Outside Paystack's countries (US, UK, Canada, Europe, Australia, UAE): create a Stripe account for Housy, turn on **Connect (Express accounts)**, add a webhook endpoint `https://<your domain>/api/webhooks/stripe` with the events `payment_intent.succeeded`, `payment_intent.payment_failed` and `refund.updated`, then enter the secret key, publishable key and webhook signing secret in *Admin → Settings → Stripe* (or set `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET` on the server).
- [ ] *Admin → Settings → Payment method by country*: check which provider serves each country (Paystack for Nigeria, Ghana, Kenya, South Africa; Stripe elsewhere; or bank transfer only).
- [ ] Live chat (optional): create an account with Tawk.to, Crisp, Tidio or Intercom, then choose it in *Admin → Settings → Live chat*, paste the widget ID and choose where it shows. Open the site in a private window, accept optional cookies and send a test message.
- [ ] Verification partners with a bank account abroad: when recording their payout as paid, enter the amount actually sent in their currency; the rate is shown to them.
- [ ] *Admin → Plans*: give plans (company, agent and seeker) a price in each currency you sell in (US dollars, pounds, euros…). A workspace without a price in its currency pays the naira price.
- [ ] With Stripe test keys: change a test company's country to the United States, add a US bank account, set up card payments (Stripe's test onboarding), send a payment link and pay it with Stripe's test card 4242 4242 4242 4242; check the business's share and Housy's application fee in the Stripe dashboard.
- [ ] Online payments to companies (split payments) need the Paystack account to be **live and approved for subaccounts**. With the test key: a test company saves a test bank account, sends itself a payment link, pays it with a test card; the company's share and Housy's commission appear in the Paystack dashboard.
- [ ] Person check: create Google reCAPTCHA or Cloudflare Turnstile keys for your domain and enter them in *Admin → Settings*. If Housy sits behind Cloudflare, switch on "Behind Cloudflare" there.

## E. People and procedures (you)
- [ ] `ONBOARDING.md` read; the training session booked.
- [ ] `SUPPORT.md` read; someone named for each role in it; the support phone or inbox monitored.
- [ ] `ROLLBACK.md` read by whoever deploys.
- [ ] An uptime monitor on `/api/health`, alerting a phone that is answered.
- [ ] Privacy notice and terms written with a lawyer, linked where people register. (Not produced by this project.)

## F. Pilot (you and the pilot companies)
- [ ] Follow `PILOT.md`.

## G. Declare launch
- [ ] Write the date, the commit, and the names of the people who ticked A to E in the incident log.
