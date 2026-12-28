# Wavixa Project Notes

## API Keys → External Platform Integration (2026-12-15)

Full self-serve integration system for the official Meta Cloud API — users mint
keys on `/meta/connect` (embedded card) or `/api-keys` (full manager) and plug
them into any external platform (stores, n8n, Zapier…).

- **Number binding**: `api_keys.meta_phone_number_id` → `meta_test_phone_numbers.id`.
  A bound key only sees/sends from its number — `resolvePhoneNumber` forces the
  bound number over any `phone_number_id` param, and `numbers`, `templates`
  (filtered to the bound WABA), `messages/{id}`, `campaigns/{id}`,
  `order-confirmation/{ref}` all apply the bound filter. NULL = all numbers.
- **Scopes** (`api_keys.permissions`, JSON): catalog on `ApiKey::SCOPE_CATALOG`
  (`meta.read`, `meta.send`, `meta.campaigns`, `meta.order_confirmation`,
  `seller_bot`, legacy `send_messages`/`read_*`/`use_webhooks`, `*`).
  **NULL/empty = full access** — enforcement only kicks in when a key carries a
  non-empty list. `ApiKey::hasScope()` + `SCOPE_GRANTS` map route capability →
  accepted tokens; aliases are deliberately generous so live keys keep working
  (verified against api_logs: key 30 `meta.send`+`meta.order_confirmation`
  exercises reads + seller-bot writes; key 31 `send_messages` sends templates —
  both pass untouched). `VerifyApiKey::requiredCapability()` maps
  `/public/meta|seller-bot|whatsapp|n8n|telegram|messenger` paths to
  capabilities; unofficial prefixes need the legacy tokens so meta-scoped keys
  can't escape into the engine API.
- **Per-key rate limit** (`api_keys.rate_limit`, NULL=60/min): the `api-key`
  RateLimiter resolves the key record itself — `throttle:` runs BEFORE
  VerifyApiKey in middleware priority, so `$request->attributes->get('api_key')`
  is empty there. Keyed by `apikey-<id>`.
- **IP whitelist** (`api_keys.allowed_ips`, JSON of IPs/CIDRs) enforced in
  VerifyApiKey via `IpUtils::checkIp`.
- **Outbound webhooks**: `webhook_url` + `webhook_secret` (`whsec_*`, shown
  once) + `webhook_events` (null=all; `message.received`, `message.status`).
  `ApiKeyWebhookService::dispatch()` is called inside
  `MetaTestMessagingService::storeIncomingMessage`/`updateMessageStatus`;
  bound keys only get their number's events. `DeliverApiKeyWebhookJob` POSTs
  `{id,event,created_at,data}` with `X-Wavixa-Event/-Delivery/-Signature
  (sha256=HMAC over raw body)`; 5 attempts, backoff 1m/5m/30m/2h, logged in
  `api_key_webhook_deliveries` (UI: key row → webhooks modal; test button =
  `POST /api-keys/{id}/test-webhook` → `webhook.test`, bypasses event filter).
- **Extra endpoints**: `GET /api-keys/scopes` (catalog), `/{id}/usage`
  (per-day/endpoint/status stats from api_logs), `/{id}/webhook-deliveries`.
  `index` honors `?per_page=`. `store`/`update` accept webhook_url,
  webhook_events, allowed_ips, rate_limit, rotate_webhook_secret.
- **Expiry warnings**: `api-keys:warn-expiring` daily 09:00 →
  `EmailService::sendApiKeyExpiringSoon` at T-3d, stamped on
  `api_keys.expiry_warning_sent_at` (idempotent).
- **Docs**: `ApiDocs.vue` section 5 documents all 10 `/public/meta/*` endpoints
  (try-it console works via EndpointCard) + webhook receiver guide
  (PHP/Node signature verification) + client-generated Postman collection.
- **Known prod issue found while testing (2026-12-15)**: WABA 69 (phone 65,
  suqlive) rejects every send — Meta error 131042 "Business eligibility
  payment issue / currency not configured". WABA 70 (phone 66) is healthy.

## Frontend Deployment

The production Nginx server serves the frontend from `/var/www/Wavixa/backend/public`. After building the frontend, copy the `dist/` files into `backend/public/`.

```bash
cd /var/www/Wavixa/frontend
npm run build
cp -r dist/* /var/www/Wavixa/backend/public/
chown -R www-data:www-data /var/www/Wavixa/backend/public
nginx -s reload
```

**Only this project's dist goes into `backend/public/`** (burned 2026-12-06): a
CRM build (`/var/www/WavixaCRM/frontend/dist`, vite `base:'/crm-static/'`) was
copied here on 2026-11-14 — its `index.html` pointed at
`/crm-static/assets/index-<hash>.js`, which aliases to the CRM dist dir. The
next CRM rebuild (11-30) wiped that hash → bundle 404 → wavixa.net stuck on
the boot splash forever. Sanity check after copying: `index.html` must
reference `/assets/…`, never `/crm-static/…`.

### Production API Base URL

The frontend uses `VITE_API_BASE_URL`. For production, this must be set to the relative path `/api` because the Laravel backend is served on the same domain via Nginx.

The file `frontend/.env.production` contains:

```
VITE_API_BASE_URL=/api
```

Rebuild and redeploy after any API URL change.

## Backend Deployment

Laravel is served by Nginx + PHP-FPM, not by the PHP built-in server. The PHP built-in server is only useful for local development. After code changes, restart PHP-FPM if needed:

```bash
service php8.5-fpm reload
# or
systemctl restart php8.5-fpm
```

## Useful Commands

- Build frontend: `cd frontend && npm run build`
- Copy dist to public: `cp -r frontend/dist/* backend/public/`
- Reload Nginx: `nginx -s reload`
- Restart PHP-FPM: `service php8.5-fpm reload` (or `systemctl restart php8.5-fpm`)
- Run Laravel migrations: `cd backend && php artisan migrate --force`
- Run tests: `cd backend && php artisan config:clear && php artisan test` —
  **always `config:clear` first**. If `bootstrap/cache/config.php` exists, the
  phpunit.xml `DB_CONNECTION=sqlite`/`:memory:` overrides are ignored and tests
  run against production MySQL (read-only in practice — `migrate:fresh` refuses
  in production — but assertions read live rows and break). Re-run
  `php artisan config:cache` afterwards for production.
- Run Laravel seeders: `cd backend && php artisan db:seed --class=PlanSeeder --force`

## System WhatsApp Sender (OTP)

System messages (registration OTP, password reset, subscription notices) must **only** be sent
from an admin-owned device — currently `+201024520482` (admin user 17, session 87; updated
2026-10-26 after `+201011679726` lost its session entirely). This is enforced in
`backend/app/Services/SystemWhatsAppService.php`, which matches connected sessions on the
`system_whatsapp_phone_number` setting. There is deliberately **no fallback** to other connected
devices: sending system OTPs through a customer's phone leaks the traffic and risks getting
their number banned. If the admin device is offline, `sendMessage()` returns false and logs
`sender ... is not connected, refusing to send from another device`, and `register()` fails
fast with a 503 before creating the account.

Matching is done on the phone number, not the session ID, because every re-pair creates a new
`whatsapp_sessions` row with a new ID that is not in `system_whatsapp_session_ids`.

### When OTP stops working

Check whether the admin number has a `connected` session:

```bash
cd backend && php artisan tinker --execute="foreach(\App\Models\WhatsAppSession::where('status','connected')->get() as \$s){ echo \$s->id.' '.\$s->phone_number.PHP_EOL; }"
curl -s http://127.0.0.1:3002/api/whatsapp/status/<session_token>
```

A `LOGOUT` / `NAVIGATION` disconnect reason in `journalctl -u wavixa-whatsapp` means WhatsApp
unlinked the device. The service deletes the auth folder in that case, so the **only** fix is
re-pairing via QR (or pairing code) from the admin dashboard. Nothing can automate this.

Two live clients on one WhatsApp account cause a `Stream Errored (conflict)` / `LOGOUT`, which
wipes the credentials. `whatsapp-service/index.js` guards against this in `initializeClient()`
and on the `ready` event via `findLiveClientByPhone()`.

## WhatsApp Service Engine (whatsapp-web.js)

`whatsapp-service/index.js` runs on **whatsapp-web.js + Puppeteer** (real Chromium running the
official WhatsApp Web client). This carries a lower ban risk than the previous Baileys-based
service because the TLS / browser fingerprint is indistinguishable from a human user.

Each connected session spawns its own Chromium process, so `MAX_CONCURRENT_SESSIONS` defaults to
**20** (down from 50 under Baileys). Do not raise it without checking available RAM — each
Chromium instance uses ~150-250 MB.

### Protection protocols implemented

1. Per-session `LocalAuth` under `.wwebjs_auth/session-user-<id>`
2. Pairing-code flow (`requestPairingCode`) for phone-number login, QR fallback
3. Duplicate-phone guard: refuse to open a second live client on the same number
4. Human-like typing simulation (`composing` -> random delay -> `paused`), plus random `unavailable` after sending
5. `getNumberId` existence cache with randomised 40-70 min TTL
6. Per-session proxy (HTTP / HTTPS / SOCKS) via puppeteer `--proxy-server` + `proxy.txt`
7. Randomised browser fingerprint per user (UA + viewport + lang + platform)
8. Exponential backoff reconnect with jitter for registered sessions
9. Auto-restore of registered sessions on startup, staggered 5s apart
10. Concurrency cap (`MAX_CONCURRENT_SESSIONS`) to bound memory usage
11. Logged-out (`LOGOUT` / `NAVIGATION`) detection -> wipe auth folder -> notify Laravel
12. Service API key auth on `send-message` endpoint
13. Stealth puppeteer args (`--disable-blink-features=AutomationControlled` etc.)

### Backups

The previous Baileys implementation is preserved as `index.baileys.backup.js`. The legacy
`.baileys_auth/` folders are no longer read by the running service; reconnect wipes them on
explicit `connect` calls.

## Official WhatsApp Business API (Meta Cloud)

### Partner onboarding (2026-12-15) — client numbers via hosted Embedded Signup

Mirrors engine remote pairing for the official API. `api_keys` gained
`allow_meta_onboarding` + `meta_onboarding_limit`; new table
`meta_onboarding_sessions`; `meta_test_phone_numbers.api_key_id` tags which
key onboarded each number. `PublicMetaOnboardingController` serves:
`POST/GET/DELETE /api/public/meta/onboarding-sessions` (keyed, `meta.onboard`
scope — enforced in VerifyApiKey before the GET→meta.read default) and the
UNKEYED `GET/POST /api/public/meta-onboard/{token}` + `{token}/complete`
(uuid = credential, `throttle:60,1`). The hosted SPA page
`/onboard/meta/:token` (MetaOnboard.vue, public route) reuses
`metaEmbeddedSignup.js` → FB.login(config_id) → posts code to the public
complete endpoint → `MetaTestConnectionManager::handleEmbeddedSignupCallback`
under the PARTNER's user_id — client WABAs/phones land on the partner's
account, so the partner key controls them via existing `/public/meta/*`.
Dashboard page: `/meta/partner-onboarding` (MetaTestPartnerController::
sessions lists all of a user's sessions across keys). Legacy meta report/
status/logs/setup pages were DELETED (routes + Vue files) same day.

The `MetaTest` module (`backend/app/Modules/MetaTest/`) is the **live** official WhatsApp
Business integration — the "test" naming is historical. Customers onboard via
`/meta/connect` (Embedded Signup / OAuth), which stores their token, WABAs, phone
numbers, and templates in `meta_test_*` tables.

- Webhook: `GET/POST /api/meta-test/webhook` — verify token `META_TEST_WEBHOOK_VERIFY_TOKEN`.
  Subscribe the Meta app to the `messages` field in the Meta dashboard.
- Each synced WABA is auto-subscribed to the app webhook via `POST /{waba_id}/subscribed_apps`
  inside `MetaTestConnectionManager::syncWABAsAndNumbers()`.
- `META_LOGIN_CONFIG_ID` in `.env` = the "Facebook Login for Business" configuration ID;
  required so new customers can *create* a WABA inside the signup dialog.
- Bulk campaigns: `meta_test_campaigns` + `meta_test_campaign_recipients`, dispatched via
  `ProcessMetaTestCampaignJob` (database queue — `wavixa-queue.service` must be running).
  Delivery statuses flow back through the webhook into campaign recipient rows.
- Public API (X-API-Key): `/api/public/meta/numbers|templates|send-message|send-template|send-bulk|campaigns/{id}|messages/{id}`
  — `PublicMetaWhatsAppController`. Credits consumed via `SubscriptionService`.
- The older `meta_whatsapp_*` tables + `/api/whatsapp/cloud/*` routes are a dormant
  duplicate; the UI points at the meta-test module (Devices.vue calls `/meta-test/*`).

### Admin WABA billing page (2026-12-12) — /admin/meta-wabas

Cross-account billing view + owner-set send limits for every onboarded WABA.
`AdminMetaWabasController` under `/api/admin/meta-wabas/*` (nested inside the
`auth:sanctum + admin + meta-test` group in api.php); page = `AdminMetaWabas.vue`.

- **Payment status is NOT `primary_funding_id`** — that field is gated to
  *Business Solution Provider* apps (ours is a plain Tech Provider; Meta
  returns code 10). `WabaBillingService::syncPaymentStatus` tries it anyway
  (future BSP upgrade) then falls back to `GET /{phone_id}?fields=health_status`
  reading the **WABA entity**: error `141006` = no working payment method,
  `AVAILABLE` = funding OK. Tokens invalidated by customer password changes
  land as `token_invalid` (customer must re-connect).
- **`pricing_analytics` granularity is `DAILY`** — `MONTHLY` rejects a
  month-to-date window ("Too small time window", subcode 2388087). Data
  points carry `volume` always and `cost` only for charged categories
  (service replies produce volume with no cost).
- **Limits on `meta_test_wabas`** (`spend_limit_amount` USD/month,
  `spend_limit_messages`): `MetaTestWaba::assertCanSend()` throws 402 and is
  called inside every billable `MetaTestMessagingService` send method — this
  gates UI sends, campaigns (recipients fail with the message), public API
  AND the seller bot. `updateMessageStatus` feeds `period_billable_messages`
  + `period_spend_estimate` (uses `config('meta.pricing_rates')`) on every
  `pricing.billable` status webhook — the effective spend is
  `max(synced_amount, estimate)` so limits trip between hourly syncs.
  `meta-test:sync-waba-billing` runs hourly via scheduler.
- **"Attach my card" reality**: Meta has no API to add a raw card to someone
  else's WABA — card goes in manually via Billing Hub (needs BM access to the
  customer's business). The automatable version is a **shared line of
  credit**: `POST /{credit_line_id}/whatsapp_credit_sharing_and_attach` —
  the `attach-credit` endpoint is already wired and waits for
  `META_CREDIT_LINE_ID` + `META_SYSTEM_USER_TOKEN` in `.env` (requires the
  business to hold a WHATSAPP_BUSINESS extended credit line).
- Commands in `app/Console/Commands/` are auto-discovered by FILENAME→class
  convention — a `Foo.php` file must declare class `Foo`, or the command
  silently never registers (burned on `SyncWabaBillingCommand`).

### Public WABA usage endpoint (2026-12-14)

`GET /api/public/meta/usage` (+ alias `/api/public/seller-bot/usage`) —
`PublicMetaWhatsAppController::usage`, X-API-Key auth, optional `?from=&to=`
(Y-m-d, default current UTC month). WABA resolves the same way sends do:
key-bound `meta_phone_number_id` → `?phone_number_id` → first active number
(a BOUND key can never view a sibling WABA — bound phone wins over the param).

- `WabaBillingService::usageBreakdown` calls `pricing_analytics` with
  `dimensions(['pricing_category','pricing_type'])` — **without `dimensions`
  Meta returns one dimensionless total per day** (everything lands in a
  single bucket). Points carry UPPERCASE `pricing_type`/`pricing_category`
  (`FREE_ENTRY_POINT`/`FREE_CUSTOMER_SERVICE`/`REGULAR`) — free-entry-point
  conversations report under `SERVICE`, unlike webhook `pricing.category`
  which says `referral_conversion`.
- **Meta omits `cost` entirely on this Tech-Provider account** — verified
  across all `meta_test_api_logs` pricing_analytics responses. The endpoint
  therefore pairs Meta's authoritative `volume` (conversation counts) with
  the local `billable × config('meta.pricing_rates')` estimate and marks
  `source:"estimate"`; `source:"meta"` only if Meta ever emits real costs.
- Local fallback can't reproduce conversation counts:
  `meta_test_messages.conversation_id` is stamped only on
  free-entry-point rows — don't rely on it for counting.

### MARKETING→UTILITY template swap (2026-12-14)

The five suqlive WABA-70 templates (`staff_alert`, `reward_promo`,
`promo_generic`, `reward_notice`, `staff_notice`) were deleted and recreated
as UTILITY under `_u`-suffixed names (e.g. `reward_promo_u`) — Meta error
2388025 locks a deleted name's category for ~4 weeks, so same-name recreation
as UTILITY is impossible before then. `PublicMetaWhatsAppController::
resolveTemplate` falls back to `$name.'_u'` when the exact name misses, so
external callers (suqlive backend via /api/public/meta/send-template) keep
working unchanged. `message_template_status_update` webhook syncs approval
status into `meta_test_templates` automatically.

### Terminal template variables + suqlive order notices (2026-12-25)

Meta rejects any template whose BODY starts or ends with a variable
(error subcode `2388299`, «Variables can't be at the start or end of the
template»). Trailing whitespace/newlines and even punctuation after the final
variable do NOT count — append real fixed text. This is why
`order_confirmed_notice` ends `{{6}} في أي وقت` instead of bare `{{6}}`;
`order_cancelled_notice` needed no alteration. Both are BODY-only, UTILITY,
`ar`, and were created ONLY on the correct suqlive account: user 164,
local WABA `70` / Meta WABA `1667645217622781`, local phone `66` /
Meta phone `1204142629444705` (`+20 11 16422782`). Do not confuse this with
the admin-owned local WABA id `66` or sibling WABA `69` (billing broken).

A self-terminating approval watcher was left at
`backend/storage/app/meta_template_sync_monitor.php` (log:
`backend/storage/logs/meta_template_sync_monitor.log`, pid file beside it).
It polls only WABA 70 every 5 minutes for up to 48h, upserts the two exact
template names into `meta_test_templates`, and verifies the key-31 public
`/api/public/meta/templates` view once both leave PENDING.

### Order-confirmation template fallback (2026-12-14)

`/api/public/meta/send-order-confirmation` used to send interactive buttons
only → every customer outside the 24h window failed ("نافذة الـ24 ساعة
مغلقة" on suqlive's vendor orders page — nearly ALL of them). Now:
window open → interactive card (free); closed → the WABA's approved
`order_confirm` template (UTILITY, 4 body params: customer, ref, items,
total) with per-send `payload` on each QUICK_REPLY button
(`apiord_ok_<token>`/`apiord_no_<token>` — `orderConfirmComponents`).
`handleOrderConfirmationTap` now also reads `button.payload` — template
quick-reply taps arrive as `type:button`, NOT `interactive.button_reply`.
?template= overrides the name for other stores. WABA 70 got its own
`order_confirm` clone (template id 59, was PENDING at creation — webhook
auto-flips it; phone-66-bound sends 400 until then).

**131042 phantom-«sent» bug (2026-12-15).** WABA 69 («سوق لايف»,
phone_number_id 65 = suqlive's api_key-30 number) has NO billing/currency
configured → Meta accepts the send (real wamid, API says sent) then the
status webhook fails it ~50s later with `131042` — every `order_confirm`
since the fallback shipped died this way while suqlive showed «تم
الإرسال». The confirmation row then stayed `pending` forever (nothing
propagated message→confirmation failures). Fixes shipped:
`MetaTestWebhookService::failPendingOrderConfirmation` flips the row to
`failed` + fires the store callback on any failed status, and
`sendOrderConfirmation` now re-checks `payment_status` live
(`syncPaymentStatus`) on the template path when stored status is `none`
→ 400 `waba_billing_not_configured` instead of a phantom send. 34 stuck
rows were backfilled failed + callbacks fired — suqlive's webhook
currently 422s `status:failed` (their consumer only accepts
confirmed|cancelled; their backend needs to handle it). Real fix = add a
payment method on WABA `1810534183550273` in Billing Hub (business
`1181912421672794`); sibling WABA 70 already bills fine — currency cannot
be set via API (POST → error 3) and our credit-line attach needs
META_CREDIT_LINE_ID + a system-user `business_management` scope we lack.

### «البياع» seller bot on the Cloud API (ported from CRM 2026-12-07)

The Trendat sales bot lives in `app/Modules/MetaTest/` — same logic as
`/var/www/WavixaCRM/backend/app/Services/SellerBot/` but wired to Meta messages:

- **Schema** (`seller_bot_*` tables): `settings.phone_number_id` →
  `meta_test_phone_numbers.id` (NOT whatsapp_sessions). `conversations` keyed
  `(phone_number_id, contact_jid)` where `contact_jid` = customer wa_id digits —
  the row doubles as the thread peer and carries `contact_phone/name` +
  `ai_disabled_until` (human takeover, was on whatsapp_conversations in CRM).
  `orders.phone_number_id`, `logs.phone_number_id` follow the same rename.
- **Dispatch**: `MetaTestWebhookService::processEvent` captures the stored
  incoming `MetaTestMessage` and queues `ProcessSellerBotMessageJob` delayed 8s
  (burst-batching merges rapid fragments via `last_incoming_id` cursor).
  `wavixa-queue.service` MUST be restarted after code changes.
- **Coexistence echo → auto-pause (2026-12-10)**: messages the owner sends
  from the WhatsApp Business app arrive with `from` == own number — the
  job routes them to `handleOwnerEcho` (acts on the `to` peer, never a
  reply). ANY owner text pauses the bot for `human_pause_minutes`, each
  echo re-extending — a human typing means a human owns the chat (ported
  from CRM's `pauseSellerBotForHumanReply`; owner kept fighting
  bot-replies mid-conversation when only dots/commands worked). The pause
  never SHORTENS a longer hold («..» 10y / handoff), and the conv row is
  `firstOrCreate`d so a pre-first-turn pause still sticks. Dot markers +
  resume words still work inside it — see next bullet.
  Requires the app's `smb_message_echoes` webhook field (subscribed
  2026-12-07 via `POST /{app}/subscriptions` alongside `messages`,
  `account_update`, `message_template_status_update`). Echoes arrive under
  `value.message_echoes` — NOT `value.messages` (`processEvent` merges both
  keys into `storeIncomingMessage`; without the merge every echo is
  silently dropped, burned once on 2026-12-07).
- **Owner dot markers** (relaxed 2026-12-09): inside a normal message typed
  from the WhatsApp Business app, `..` silences the bot in that chat
  indefinitely (`paused_by=owner`, customer resume-words can't override)
  and `...` resumes it. `isDotPauseText`: pause when the text STARTS with
  `..`, is exactly `..`, or ENDS in exactly 2 dots («تمام يا فندم ..» —
  the owner's natural usage, added after he tagged a normal message and
  nothing happened); `isDotResumeText`: whole message is 3+ dots, or it
  ends in `...`. A bare `...` is RESUME — the old start-wins rule made it
  re-pause (burned 2026-12-09, owner thought resume was broken). Leading
  marker still beats trailing («..كلام...» = pause). Echo jobs dispatch
  with NO debounce in `dispatchSellerBot` — the 8s delay let in-flight
  replies escape after a pause. API/UI sends don't echo — dots only work
  from the phone app.
- **Handoff promise is real now** (2026-12-09): `handoff_needed` in the AI
  result → `notifyHandoffNeeded` logs + **queues** a `human_pause_minutes`
  pause (`pendingHandoffPause` → `flushHandoffPause` in handleIncoming's
  finally — the pause must land AFTER the turn's reply, else sendText
  suppresses the very «خدمة العملاء هتكلمك» it announced: burned
  2026-12-10, 28 handoffs = 28 suppressed replies). Pushes (ExpoPush is a
  no-op here) AND WhatsApps the human on duty via `notifyOwnerOnWhatsApp`.
  Target = `seller_bot_settings.owner_notify_phone` (new column — ops
  line 201094185440), fallback `guard_exempt_phones[0]`. The 24h window is
  per-number: the ops line only ever messages phone 65, so the helper
  tries the conversation's phone FIRST then every other active
  `meta_test_phone_numbers` row for that user and sends from whichever
  has a window (`handoff_notify_skipped` log when none do — was silently
  dead when it tried phone 66 alone; **the ops line must ping a store
  number daily or the window lapses** — 22 skips on 12-10). The notify
  number is also STAFF: `SellerBotService::isStaffNotifyPhone`
  (suffix-matched like the exempt list) makes `ProcessSellerBotMessageJob`
  return before any AI turn when it texts the store — it receives pings
  only, never bot replies (2026-12-09, owner request). 15-min cache
  cooldown. Guard-fired handoffs: when the anti-hallucination guard burns
  its retry too, it now sets `handoff_needed` — a model that went
  off-script twice is "تايه" by definition. Prompt rule
  10: anything not in knowledge/catalog/context, any uncertainty, or an
  explicit ask for a human → «المعلومة دي مش متاحة عندي — خدمة العملاء
  هتتكلم معاك» + `handoff_needed` + `mode=out_of_scope`; never improvise.
- **24h free-window guard**: `SellerBotService::within24hWindow` checks the
  peer's last incoming row (<23h) before every send — outside it sends are
  suppressed (`window_closed` log). Bot NEVER sends paid templates.
- **Interactive buttons**: `MetaTestMessagingService::sendInteractiveButtons`
  (≤3 reply buttons). Inbound taps arrive as `interactive.button_reply` /
  `list_reply` — the job's `extractButton` normalizes to `{id,text}`; tap ids
  `sbot_confirm_<order>` / `sbot_cancel_<order>` / `sbot_pick_<product>`.
- **CTWA ads**: Meta sends `message.referral` — `adFromRawPayload` maps it to
  the CRM's `payload['ad']` shape (`title/body/sourceUrl`) for `resolveAdProduct`.
- **AI**: OpenRouter first (`services.openrouter`), Gemini fallback. `.env`
  OPENROUTER_API_KEY here was stale ("User not found") — now shares the CRM key.
  `temperature` = 0.5 on both lanes (was CRM's 0.25 — same question produced
  verbatim repeats); system prompt rule 8 bans repeating prior phrasing.
  2026-12-07: shared key hit zero credits — `nvidia/nemotron-3.5-lightning:free`
  appended as last-resort candidate in `callAI`; `GEMINI_API_KEY` is EMPTY on
  both Wavixa+CRM — filling it is the permanent free fix (Google AI Studio).
  2026-12-07 PM — credits were still zero → EVERY turn errored → total silence
  (34 `error` log rows/day). Fixes shipped:
  - `callAI` tries `:free` candidates FIRST (owner topped up 2026-12-08 →
    new key `sk-or-v1-ec23…` with **1000 free-model requests/day**): ultra-550b
    → gemma-4-31b → gemma-4-26b, then the cheap paid fallbacks (settings
    `ai_model` deepseek-v3 → env default → gemini-3.8-flash → gpt-4.1-mini),
    then the weaker free models (particle-1, super-vl, lightning, nano) as a
    last-resort net. The classic `:free` slugs (llama-3.3-70b, deepseek,
    qwen3, gpt-oss, mistral, kimi, glm) all answer "unavailable for free".
    `:free` calls get `max_tokens ≥ 4000` — reasoning models burn ~1k tokens
    thinking and a 1000 cap came back EMPTY (the old lightning-only
    fallback's "OpenRouter returned an empty reply").
  - The old shared key `sk-or-v1-ec10…` is dead (zero credits) — replaced in
    BOTH `.env`s; ai-trading-council uses its own `sk-or-v1-2c9b…` key.
  - Anti-loop caps raised 25→200 replies/chat-hour and 200→2000/account-hour
    (owner request — Cloud API has no unofficial-ban risk; caps are now a
    runaway-loop backstop, not a throttle).
  - `sendAiDownFallback`: when ALL AI lanes fail the customer now gets one
    holding reply per conversation-hour («لحظة واحدة يا فندم…») via the
    normal sendText guards — silence is no longer the failure mode.
- **Product images**: `MetaTestMessagingService::sendImageLink` (Cloud API
  `{link}` send, no upload); `runSellerTurn` sends each newly-focused
  product's shot once per thread (`memory.sent_image_ids`), up to 3 on an
  explicit «صورة/شكل» ask.
- **Voice notes**: job + `handleIncoming` call `transcribeVoiceMessage` —
  downloads via `getMediaInfo`, transcribes with Gemini `inline_data` (needs
  `GEMINI_API_KEY`) then OpenRouter `input_audio` (needs credits); transcript
  cached on `raw_payload.transcript`. Silent fallback stays «[رسالة صوتية]».
- **Shipping presentation** (2026-12-07): quote context now emits ONE
  consolidated «شحن وتوصيل شامل» number + a combined multi-product line —
  itemized shipping read to customers as duplicated («ليه الشحن مكرر»).
- **Catalog**: `seller-bot:sync-catalog` scheduled every 15 min in
  `routes/console.php`; live settings row id=1 (user 164) was **re-pointed
  to phone id 66 (+20 11 16422782 suqlive) on 2026-12-09** — the OLD store
  number onboarded to Cloud API 12-08 19:23. Check `phone_number_id` on the
  message row vs `seller_bot_settings.phone_number_id` when "the bot
  ignores a chat" — a number whose settings row is missing or
  `is_enabled=0` dispatches NOTHING (no log).
- **Multi-store isolation + public API (2026-12-14).** «كل أكونت ليه بوت
  بياع لوحده» — one settings row per (user, phone). New columns:
  `seller_bot_knowledge.phone_number_id`, `seller_bot_coach_messages.
  phone_number_id` (both indexed; rows for user 164 backfilled to 66),
  `seller_bot_settings.store_name` (brand shown in footers/prompts —
  `storeDisplayName()` falls back to the phone's display_name, then slug;
  the old hardcoded «تريندات» strings are gone). `SellerBotService::coach`
  takes an optional `?SellerBotSetting` and writes/reads knowledge+history
  scoped to it. Settings row **id=2** now exists for phone 65 (سوق لايف),
  `is_enabled=0` until its store is confirmed — 29 legacy conv rows already
  sit on 65. Dashboard controller resolves the bot via `?settings_id=` /
  `?phone_number_id=` (`resolveSetting`), falling back to enabled-first —
  `overview` also returns `bots[]` for a future switcher.
  **`PublicSellerBotController`** exposes the whole dashboard surface under
  `/api/public/seller-bot/*` (VerifyApiKey + throttle:api-key):
  overview, GET/PUT settings, conversations(+messages/pause/resume),
  orders, order-confirmations (scoped by `api_key_id` — a key only sees
  cards IT sent), products(+sync), knowledge CRUD, GET+POST coach, logs.
  Resolution: `?settings_id` → `?phone_number_id` (local or Meta id) →
  **the key's `meta_phone_number_id`** → account's primary bot (unbound
  keys only — a bound key NEVER slides into a sibling store's data).
  PUT /settings first-creates the row for the resolved phone, so a new
  store = new phone + new bound key + one PUT. SuqLive keys: 30 "suqlive
  store"→phone 65, 31 "suqlive-site"→phone 66 (the live Trendat bot).
- **Anti-hallucination guard (2026-12-09).** Burned: with zero products in
  focus the model still pitched «أقراص غسالة الأطباق 5973» out of the
  reference index and even persisted `focused_product_ids` into memory.
  Now: (a) empty-focus `$productsText` carries an explicit
  لا-منتج-ممنوع clause; (b) `textHasCatalogSignal` checks the customer's
  own text for any catalog-name token — when there's no signal AND the
  result names a product (ids, items, order_ready, or ≥60% of a product
  name in the reply text) → strip ids/items/order_ready, ONE corrective
  `generate` retry with empty focus + a stern systemNote, else a
  product-free fallback reply; event `hallucination_guard` is logged.
- **Template rows were invisible context (2026-12-10).** Store
  notifications send Meta TEMPLATES — `meta_test_messages.body` holds only
  the template name (`order_update`), so the model couldn't connect
  «هيوصل امتى» to the order-update it just sent → answered a greeting.
  `formatMessageForContext` now maps template names via
  `templateContextLabel` («order*» → official order-status notice) and
  `buildConversationContext`'s `recentStoreFollowup` also fires on
  order-ish template rows → the existing followupAlert drives
  `existing_order_followup` + handoff instead of a fresh-chat greeting.
- **Date grounding + no delivery promises (2026-12-09).** `todayNote()`
  injects weekday+date+time (الأحد-indexed) so relative-day talk is
  anchored — the bot literally said «النهاردة (الأحد)» on a Wednesday.
  Prompt rule 9 bans specific delivery-day promises/schedules — knowledge
  has shipping FEES only, no SLA; real delivery-time policy must be added
  as a `policy` knowledge row once the owner states it.
- **Push**: `ExpoPushService` doesn't exist here — `pushToOwner` no-ops.
- The CRM-side bot for the OLD number (session 26 / 201116422782) stays
  `is_enabled=0` — different number, no double-reply risk.

## Logging

`LOG_STACK=daily` with `LOG_LEVEL=info` and 14-day retention. Do not log per-request status
polls at info level; the dashboard polls `/api/whatsapp/status` every minute per open tab and
this previously grew `laravel.log` to 94 MB.

## Live WhatsApp Engine (whatsapp-engine, port 3005)

The CRM and all Laravel send paths (`WHATSAPP_SERVICE_URL=http://127.0.0.1:3005`) talk
to `wavixa-engine.service` — the custom protocol engine in `whatsapp-engine/` (TypeScript,
`npm run build` -> `dist/`). The older `whatsapp-service` (whatsapp-web.js, port 3002)
still runs but is not on the send path.

**CRITICAL — only ONE engine tree exists (verified 2026-12-24).**
`wavixa-engine.service` runs `/var/www/Wavixa/whatsapp-engine/dist/index.js`,
and that tree IS the git repo checkout (this repo). The historical second copy
at `/var/www/WavixaCRM/whatsapp-engine` NO LONGER EXISTS — older notes here
(and in WavixaCRM/AGENTS.md) still describe copying changes between trees;
ignore that step. Workflow: edit src here, `npm run build`,
`systemctl restart wavixa-engine`, commit.

The engine delivers webhooks over **loopback HTTP**: `LARAVEL_API_URL=http://127.0.0.1:8089/api`
(local vhost `/etc/nginx/sites-available/wavixa-internal` -> `/var/www/Wavixa/backend/public`)
plus `LARAVEL_API_URLS_EXTRA=http://127.0.0.1:8088/api` (CRM backend) and
`LARAVEL_WEBHOOK_TIMEOUT_MS=30000`. It used to post to `https://wavixa.net/api` over the
public internet — 240 KB history-sync chunks routinely exceeded the 8 s axios timeout,
arrived at Laravel truncated (body_len < Content-Length), failed HMAC verification, and
fired false-positive `invalid_service_signature` critical fraud alerts while silently
dropping history chunks. Keep webhooks on loopback; never repoint them at the public
domain.

### Decrypt-retry livelock — engine at 85% CPU for 20h (2026-12-24, RESOLVED)

Owner report: calls/statuses failing, messages delayed, whole app sluggish.
Server evidence: load average 13, engine at 85% CPU with **17h43m CPU time in
20h uptime**; 146k "incoming message decrypt failed", 84k "queued retry
request", 37k "sent decryption retry request" in the session log — 96% of
them `status@broadcast` stanzas failing with "Key used already or never
filled". Three compounding root causes, all fixed:

1. **Retry budget was memory-only.** `sendRetryRequest` capped retries at 5
   per message key — but the counter Map reset on every restart/reconnect,
   so permanently-undecryptable status stanzas (sender key genuinely gone)
   got endless fresh 5-retry rounds. Each retry made the peer re-encrypt and
   resend; the resend failed again — a peer-mediated feedback loop. Fix:
   budget persisted into creds (`retryRequestCounters`, debounced 2s writes,
   2h TTL, 5k entries max) AND the incoming stanza's wire `count` attribute
   seeds the counter (`nextRetryRequestCount` — continue from the peer's
   count, never restart). Mirrors WhatsApp Web's `MAX_WIRE_RETRY_COUNT=5`.
   Tests: `tests/unit/retry-budget.test.ts`. Production proof after restart:
   exactly 5 retries per poisoned id then "budget exhausted" suppression;
   the pre-restart resend tail drained in ~10 minutes and CPU fell
   85%→single digits.
2. **`SessionCipher` consumed one-time message keys on MAC failure.** A
   corrupted/reordered frame permanently burned its key, making redelivery
   undecryptable forever. Fix: transactional decrypt — `cloneSessionEntry`
   (SessionTypes.ts) clones chains/counters, and the mutated session is only
   committed after MAC+plaintext verify. `SenderKeyCipher` (skmsg — groups
   and statuses) got the same transactional treatment in a follow-up: the
   ratchet/stash mutations now happen on a clone and only commit after the
   plaintext verifies. Tests: `signal-transaction.test.ts`,
   `sender-key-transaction.test.ts`.
3. **Every `saveCreds` fully serialized tens of MB.** `signalSessions` +
   `signalSenderKeys` grow huge; `JSON.stringify` of the whole blob measured
   330-980ms PER SAVE, blocking the event loop several times per second
   under load — this was the app-wide latency amplifier. Fix: incremental
   serialization in `FileCredsStore` (`WaCreds.ts`) — per-entry cached
   serialization for the two big maps, copy-on-write detection. **Entries
   must be REPLACED, not mutated in place** — `SenderKeyStore.store` was
   changed to clone-on-write for exactly this reason. Test:
   `creds-store.test.ts`.

Diagnostic value: the decrypt-failure log line itself is cheap — count
`sent decryption retry request` vs `budget exhausted` to tell an active
storm from harmless redelivery noise. Redelivered poisoned stanzas still
log failures after the fix (they're acked, but the peer resends already in
flight keep arriving once); what matters is zero new retry requests.

### Retry-resend duplicates starved live chats (2026-12-28, RESOLVED)

Owner symptom: a customer message («لأطفال» from «٤٤١٢ احمد علي ص2») was
visible in official WhatsApp but missing from CareBot in same-minute
screenshots. The row was NOT lost: CRM rows 467474-467476 prove the group/DM
copies landed ~18-32s late (wire `timestamp` vs `created_at`). Journal
comparison trap: DB timestamps are UTC while `journalctl` arguments/display
here are server-local CET — search one hour later for winter UTC+1 evidence.
The delay cluster coincided with a status decrypt/resend burst, not a mobile
chat-list filter.

Postmortem metrics for 2026-12-27: 38,940 decrypt failures across only
3,008 unique ids (~13 copies/id). First-error classification: 1,485 pairwise
`Key used already…`, 1,346 `skmsg iteration … already consumed`, only 129
true `No sender key`. In other words the storm was mostly REPLAYS, not
missing keys. Because decrypts are transactional, a consumed pairwise key or
sender-key iteration is proof another copy already verified successfully;
asking the peer to resend it again cannot rewind the key and only creates
more poisoned copies. Retry budgeting also split across transport shapes
(`participant` fanout vs pairwise resend `from`, PN vs LID, device suffix).

Engine fix in `WaClient.ts` + `SessionCipher.ts`:

- successful enc types are cached for 6h by message id + canonical author
  (PN-preferred, device suffix stripped) and marked as soon as plaintext
  decrypt consumes the key; duplicate transport copies are skipped before
  decrypt and never trigger a new retry;
- `SessionCipher` now distinguishes `Key used already` from `Key never
  filled` instead of the ambiguous combined error;
- consumed skmsg iterations and consumed pairwise keys suppress retry
  requests entirely; genuine `No sender key`, `Key never filled`, Bad MAC,
  missing-session failures still retry;
- retry budget keys use the same PN-preferred canonical author, so fanout
  and pairwise-resend copies share one 5-attempt budget instead of parallel
  budgets (production ids previously showed 9-11 requests).

Verification: full engine suite **54/54** + `tsc`. Production proof after
restart: the first finite replay tail had 25 decrypt failures, 24
`consumed-key replay suppressed`, and **zero** `sent decryption retry
request` lines. Later live traffic proved the distinction is correct:
genuine `No sender key` failures still produced retry count 1/2 and then a
successful copy, while consumed duplicates stayed suppressed; incoming CRM
rows were landing with `created_at - timestamp` of 0-2s (vs 18-32s in the
incident) and the engine's steady-state CPU measured ~0.2% over a 10s
sample. Do not "fix" remaining failure lines by restarting again — they are
usually already-in-flight duplicates draining; the important count is new
retry requests.

### WhatsApp mass logout + pairing refusal — deprecated client build (2026-12-22, RESOLVED)

Every linked session dropped simultaneously at ~00:02 and NOTHING could
reconnect or pair — the engine accepted connect commands yet produced zero
outbound sockets and zero logs. Root cause: **WhatsApp hard-deprecated the
client build** the engine reports in ClientPayload
(`WA_WEB_VERSION` in `src/waweb/WaConstants.ts`). The server completes the
noise handshake, then answers the login with `<failure reason="405"/>` a few
seconds in (surfaced as `Connection Failure, statusCode:405` in the close
event). Fresh pairing dies the same way before the QR ref is ever issued —
hence «جاري تهيئة جلسة الربط» forever with `qr:null`.

Diagnosis traps that burned hours: the engine keeps writing the big creds
file during failed reconnect loops (prekey churn — NOT sync progress);
`lsof` misses IPv6 sockets — count `/proc/net/tcp6` state-01 rows instead;
and `client.connect()` returning without throwing proves nothing because the
paired path swallows `waitForOpen` — you must watch the `open`/`close` events.
Also: never run standalone WaClient tests with live production creds while the
engine is up — two live clients on one account trigger conflict drops.

Fix: bump `WA_WEB_VERSION` to the build Baileys master tracks (fetched from
`https://raw.githubusercontent.com/WhiskeySockets/Baileys/master/src/Defaults/index.ts`)
— login succeeds instantly. **This WILL recur** — when sessions mass-drop
again, FIRST compare the constant against Baileys master before any other
debugging. A dynamic version resolver is the pending durable fix.

### Callee <reject> never ended the caller's ring (2026-12-21) — zapo drops the stanza

Owner report: «لما حد بيكنسل وانا برن … بيكمل رن». Production evidence
(reject stanzas logged 03:50:36 / 00:32:09 / 00:45:07 with zero state events
after them): zapo's `routeCallStanza` switch (signaling/bridge.js) handles
every call inner tag EXCEPT `reject` — the library can SEND one
(lifecycle.js) but never processes an incoming decline, so no `ended` event
ever fired and the caller rang until manual cancel. Fixed engine-side in
`WaVoipAdapter.handleRemoteReject`: intercept inner-tag `reject` for tracked
outgoing calls before dispatch, synthesize the terminal idle emission
(reason `declined`, prevState preserved) and best-effort `endCall` inside
zapo. `Session.broadcastCallState` now forwards `reason`+`answered` down the
audio WS; the CRM realtime payload already carried reason end-to-end.
App-side (callService) flashes «تم رفض المكالمة»/«الخط مشغول»/«لم يتم الرد»
for ~2.4s before closing instead of vanishing silently. The caller-CANCEL
direction (terminate) was never broken — zapo's handleCallTerminate covers
it. Verified by harness: synthetic reject → exactly one idle event with
reason=declined; incoming-direction rejects ignored.

### Voice calls INSIDE the engine (2026-12-20) — @zapo-js/voip, one QR for messages+calls

Calls no longer use a second pairing. `src/voip/WaVoipAdapter.ts` wraps
`@zapo-js/voip@1.5.1` (+ `@zapo-js/voip-media@0.4.1`) inside the engine:
the same WhatsApp companion session that carries messages also carries
calls. REST control plane `/internal/sessions/:id/call/{dial,answer,reject,
hangup,mute,state}`; audio plane is a long-lived WebSocket
`/call-ws/<sessionId>?ticket=uid.exp.hmac` (nginx `/engine-api/` proxies it
with 3600s timeouts — silence gaps while muted must not trip the default
60s read timeout). CRM backend `CrmCallController` issues ws tickets and
proxies control; mobile `callService` + `CallsScreen` consume it.

Hard-won call debugging knowledge (2026-12-19/20, all root-caused on production):

- **`reason:"enc"` rejects mean the callee device cannot decrypt the call key**
  — the signal session with that device is corrupt (zero chains). The phone
  auto-rejects ~1.5s after the offer and NEVER rings; answers seen in this
  state come from desktop companions, not the phone. Fix:
  `POST /internal/sessions/<sid>/peer/reset` with `{"jid":"<peer>"}` wipes the
  sessions, then send one text message — sessions rebuild fresh and the phone
  rings. `crm.heal-stuck-sends`-style automation is NOT in place for calls:
  if a number rejects calls with enc, run the peer reset manually.
- **A bare-jid `<terminate>` never reaches companion devices** (zapo author:
  "a bare user never reaches a companion"). zapo ends a ringing outgoing
  call with one terminate to the bare peer jid, so every device that rung
  keeps ringing as a zombie (and the callee account then rejects new calls
  `reason:"busy"`). The adapter fans out terminate copies to every device
  that sent a preaccept (`outgoingRingDevices` tracking in WaVoipAdapter).
- **Reinstalling npm packages silently restores pristine dists** — debug
  patches inside `node_modules/@zapo-js` are lost on reinstall (and they were
  left behind once). Never patch node_modules as a fix; patch only for
  temporary logging and reinstall the package afterwards.
- IPv6 relay legs are fine on the production host (ping6 to FB relays ~20ms);
  `sctp media leg follows the peer` log lines are normal election behavior.
- The phone reports truth: a terminate carrying `audio_duration` (ms) means
  the call really connected with two-way audio on that device.
- Media verified end-to-end: 16kHz PCM Float32 both ways, stats counters
  `recvCount/real/decodeErr/srtpErr` in the adapter logs.

**The call-ws shared secret still lives in the legacy tree** —
`/var/www/Wavixa/whatsapp-callbridge/.wssecret` is the fallback both the CRM
backend (`CrmCallController::wsSecret`) and the engine (`index.ts wsSecret`)
read when `CALL_WS_SECRET` is unset (it is unset everywhere today). Deleting
the legacy bridge directory silently kills call audio (ticket minting 500s,
WS upgrades 403). If the directory ever goes, move the secret into real env
vars on BOTH sides.

The legacy `whatsapp-callbridge` (Puppeteer WA Web) services are STOPPED and
DISABLED since 2026-12-20 (`wavixa-callbridge.service`,
`wavixa-callbridge@*.service`, `wavixa-callbridge-watch.service`). The notes
below are kept for history only.

### Call bridge dial flow (2026-10) — SUPERSEDED 2026-12-20, kept for history

WhatsApp Web no longer renders "Voice call"/"Video call" icons in the chat
header (observed 2026-10-13; only "Send call link" / "New group call" remain
under the ⋮ menu). `whatsapp-callbridge/bridge.js` `doDial` therefore: opens
the chat → tries the legacy header buttons briefly → falls back to menu →
"New group call" → the picker (pre-seeded with the open chat's contact) →
green `Voice`/`Video` button. Group calls pass `{gid}@g.us` (a bare group id
becomes `…@g.us`, never `@c.us` — openChatWindow throws "No LID for user"
otherwise). `/dial` can take 10-40s walking the UI — Laravel
`CrmCallController::dial` uses a 45s timeout; never shorten it below that.

Call reliability notes (2026-10-13, second pass):

- `sessionReady` only tracks wweb.js READY; it stays true when the phone-link
  socket drops (WA shows a "Connecting to WhatsApp / Retrying" banner and
  wweb.js never emits 'disconnected'). The bridge runs a 5s watchdog that
  detects the banner, clicks "Retry now" every ~12s, and reloads the page
  after 60s stuck. `/dial` refuses while `waOnline === false`; `/state`
  exposes `online`.
- WA Web opens calls in a **separate window** — the End/Mute buttons are NOT
  in `client.pupPage`. `domClickButton` sweeps every `*.whatsapp.com` page.
- `page.evaluate` throws "Execution context was destroyed" when WA navigates
  mid-eval; every DOM helper call inside `doDial` is wrapped in try/catch and
  the whole body resets to `idle {reason:'error'}` on crash. A 90s sweeper
  clears stuck `dialing`. `/dial`/`/hangup`/… routes are wrapped so a crash
  returns `{ok:false,err}` JSON, never an Express 500 page.
- `doHangup` gives a stuck `dialing` call ~4s of End-button retries before
  resetting idle — a call that never started has no button to find, and the
  old 12×1s loop made the CRM hangup look dead.

### Dedupe on outgoing message writes (2026-10)

The engine fires `whatsapp/message-sent` the moment a send resolves — at the same time
the caller (CRM `sendMessage`/`sendMedia`, `SendWhatsAppMessageJob`) writes the row.
Both sides must serialize on the shared MySQL named lock
`wa_msg_sent_{sha1(session_id|message_id)}` and do find-or-update. Any NEW code path
that persists an outgoing message after the engine responds must use the same lock,
or duplicates will reappear (they did — same `message_id` stored twice).

### Message rows are ACCOUNT-scoped, never user-scoped (2026-12-01)

`whatsapp_messages` dedupe key = the WhatsApp **account** (all `whatsapp_sessions`
rows bound to one phone number + legacy `session_id IS NULL` rows), NOT
`user_id`. Two of the owner's devices in the same group each receive every
stanza once — under the old `(user_id, message_id)` upsert the LAST webhook
stole the single row into ITS session's conversation, leaving the sibling
conversation's `last_message` preview pointing at a message it no longer
held (visible in the chat list, empty inside — the 2026-12 "مفيش أقل من"
bug on conv 5130↔6642, user 158, sessions 20/23). Serial deliveries steal;
truly concurrent ones double-insert (no unique index on message_id).

All `message_id` lookups/upserts in `WhatsAppWebhookController` (both
backends: `/var/www/Wavixa` AND `/var/www/WavixaCRM` — keep in sync) must go
through `scopeToAccount()` / `upsertMessageForAccount()` — messageReceived,
historySync, messageSent, receipt updates, reactions, media, edits,
revokes. Any NEW path that writes or matches message rows by `message_id`
must use the same scope.

### History-sync conversation ordering (2026-10)

`WhatsAppWebhookController::historySync` (both backends) must seed new
`whatsapp_conversations.last_message_at` as **null**, never `now()` — the
newest-message guard (`$newest->gt(last_message_at)`) then fills it with the
real WA timestamp. Seeding `now()` silently pinned every synced chat's order
to chunk-arrival time, so the CRM list showed old chats on top. The
conversation-level `lastMsgTimestamp` fallback can arrive in ms — normalize
(>1e11 → ÷1000) before `Carbon::createFromTimestamp`.

### Message ordering: (timestamp, id) tuple, never bare id (2026-10)

History-sync chunks stream messages NEWEST-first, so `whatsapp_messages.id`
can run opposite to real chronology (older rows get higher ids). Any read
path that pages a thread — `getMessages`, media lists — must order and
cursor by the `(timestamp, id)` tuple, not `id` alone. The API still takes
id-based cursors (`before_id`/`after_id`/`around_id`); the controller
resolves them to a row and compares the tuple. `historySync` also `usort`s
chunk messages ascending before `updateOrCreate` to keep new ids roughly
chronological.

### WhatsApp @username resolution (2026-10)

Peer usernames come from three channels:
1. `Conversation.username` (proto field 43) inside history-sync chunks —
   `HistorySyncProcessor` forwards it, `historySync()` stores it on
   `whatsapp_conversations.contact_username` (both backends).
2. usync `username` protocol query — `WaClient.fetchUsernames(jids)`, exposed
   as `POST /internal/usernames {sessionId, jids}` (max 100). The handle
   arrives as the `<username>` node's BINARY content (attrs only carry
   `state`), not an attribute.
3. Lazy backfill — `WhatsAppLidResolver::fetchUsernames` runs in the
   throttled pass inside `getConversations`. Column semantics: NULL = not
   queried, `''` = checked & none (retried after a day), string = handle.
   On-demand full history sync does NOT resend already-synced chats
   (peerDataOperation responseCode 4), so usync backfill is the only way to
   populate existing rows.

CRM frontend (`CrmChat.vue`): `convTitle(c)` shows `@username` wherever a
bare `+phone` placeholder would render; real names still win.

### Reply / forward contextInfo (2026-10)

`WaClient.sendWAMessage(jid, message, stanzaType, contextInfo)` accepts a
proto.ContextInfo object that is injected into the innermost message-type key.
Plain `conversation` texts are promoted to `extendedTextMessage` so they can
carry it. The send routes accept `replyTo: {stanzaId, participant, remoteJid,
quotedMessage}` (real quoted replies) and `forwarded: true` (official
"Forwarded" label). Laravel `CrmController::buildReplyTo()` builds the quote
payload from a stored whatsapp_messages row; `forwardMessage` re-uploads locally
stored media for media forwards.

### Anti-delete (revoked messages)

"Delete for everyone" arrives as `protocolMessage{type: REVOKE, key}` inside the
decrypted message stanza. `WaClient` intercepts it before the generic protocol drop,
emits `message.revoked` → `Session.onRevoked` → `routes.ts` → EventBus →
`WebhookDispatcher` → `POST /api/whatsapp/message-revoked` →
`WhatsAppWebhookController::messageRevoked` stamps `whatsapp_messages.revoked_at`
(the row is NEVER deleted) and pushes `message.revoked` over the CRM channel.
The bubble stays visible with a red "العميل حذف هذه الرسالة" badge.

Outbound delete-for-everyone (`WaClient.sendRevokeMessage`): one stanza per
known key form, but the stanza `to` is always the resolved @lid form for
migrated accounts — a stanza mixing @lid `to` with a PN `key.remoteJid` gets
ack error 400. `CrmController::deleteMessage` must check the engine response
body (`success`) — Laravel's HTTP client does not throw on non-2xx, and the
previous code stamped `revoked_at` even when the engine rejected the call.
The revoke stanza MUST carry `edit="7"` on the `<message>` attrs
(sender revoke; `8` = group-admin revoke — WhatsApp Web's editAttribute
values): `sendWAMessage` adds it when the payload is
`protocolMessage{type:REVOKE}`. Without it the server still acks the stanza
("revoke sent" logs, 200 API) but recipient clients silently drop the
protocol message and nothing is deleted — this was the 2026-11 "delete
doesn't reach the customer" bug.

### Retry receipts ("Waiting for this message")

`WaClient.handleRetryReceipt` re-encrypts a cached outbound payload when a device
reports decrypt failure via `<receipt type="retry">`. Sent payloads live in
`sentMessageCache` (in-memory, ~300 entries / 30 min) — so messages sent before an
engine restart cannot be retried. If a previously-sent message stays stuck on
"Waiting for this message", resend it manually.

### Receipt → tick semantics (2026-11-26)

`<receipt>` `type` attr → CRM status, in `routes.ts` `session.onNode`:

- `undefined` / `'delivery'` → `delivered` (✓✓). EVERYTHING else is NOT a
  delivery confirmation: `'inactive'` (queued for an offline device — still
  single ✓ in WhatsApp), `'sender'` (bare server ack — single ✓),
  `'retry'`/`'mediaretry'`/`'server-error'` (re-encrypt, handled in WaClient),
  `'read-self'`/`'played-self'` (own-device reads), `'peer_msg'`/`'hist_sync'`
  (plumbing). The old code mapped all of these to `delivered` — that was the
  phantom ✓✓ bug (CRM showed delivered while WhatsApp showed a single ✓).
- `'read'` / `'played'` → `read` (blue ✓✓).
- Batched receipts carry extra ids in `<list><item id="…"/>` children —
  forwarding only `attrs.id` left earlier messages on gray ticks.

Receipts are **cumulative** in 1:1 chats: a receipt for message N covers every
earlier outgoing message in that conversation (that's how one receipt blues a
whole WhatsApp thread). `updateReceiptStatus` (both backends) bumps them and
backfills `delivered_at` on sent→read jumps. Groups/`@g.us`/`@broadcast`/
`@newsletter` stay per-id — one participant's ack says nothing about the rest.

Status is forward-only everywhere: `updateReceiptStatus` rank guard, the
history-import `$storedStatuses` check, and the `messageReceived`
already-delivered/read guard all refuse downgrades — a replayed chunk or
re-delivered webhook can never rewind read → delivered → sent.

Proto `WebMessageInfoStatus`: 2=SERVER_ACK, 3=DELIVERY_ACK, 4=READ, 5=PLAYED.
History import must test `>=4` for READ — the old `>=5` only caught PLAYED,
leaving synced read messages on gray ✓✓ forever.

fromMe messages (sent from the phone app, seen via `message-received` or
history sync) are only `sent` until a real receipt lands — stamping them
`delivered` at insert was the other phantom ✓✓ source.

### Phantom "sent, never arrived" — LID contacts (2026-11-30)

Two stacked bugs produced messages that showed sent/delivered/read in the
CRM but never reached the customer's WhatsApp (the "تعلق وما بتتبعت" bug):

1. **Engine dropped all recipient devices.** In `WaClient.sendWAMessage`,
   `destIsLidMigrated = !!destCounterpart` only marked a destination
   LID-migrated when `resolveLidUsers` could map it to a PN. A destination
   already in `@lid` form whose PN is privacy-hidden (very common for
   non-contacts) resolved to nothing → `destIsLidMigrated=false` → the
   participants filter kept only PN-form devices → every `@lid` customer
   device was discarded → stanza carried ONLY our own device nodes →
   server acked it (sync echo), CRM stamped sent→delivered→"read" from
   own-device receipts, customer saw nothing. Fix: `@lid` destinations are
   migrated by definition (`destIsLidMigrated ||= jid.endsWith('@lid')`).
   Plus two loud-failure guards: `otherRecipients` empty (non-self chat)
   → throw "No reachable devices"; `otherNodes` empty after encrypt →
   throw (previously a me-only stanza sent "successfully").

2. **Laravel swallowed engine rejections.** `CrmController::sendMessage`/
   `sendMedia`/`sendReaction`, `forwardToConversation`, and
   `CrmSendScheduled` never checked `$res->successful()`/`success` —
   Laravel's HTTP client doesn't throw on 4xx/5xx, so a 409 (session not
   READY), 429 (30/min rate limit), or 500 (encrypt failure) still wrote
   a `status='sent'` row with a synthetic `out_*`/`pend_media_*` id. Fix:
   every engine send call now returns/throws on `!successful() ||
   !success` — 502 JSON to the app (which marks the bubble failed + alert)
   or a RuntimeException in jobs/scheduler (row → `failed`).
   `editMessage`/`deleteMessage`/`SendWhatsAppMessageJob` already checked.

Rule of thumb going forward: **any** code path that calls an engine send
endpoint must check BOTH `$res->successful()` AND `$engineData['success']`
before writing a row, and the engine must never emit a participants-stanza
with zero peer `<to>` nodes on non-self chats.

### usync poison-jid drop + sender-key `distributedTo` burn (2026-12-06)

Two more silent-drop mechanisms found chasing "رسايل الموظفين مش بتتبعت":

1. **One unresolvable jid kills a whole usync iq — silently.** Since
   ~Dec 4, WhatsApp's server sends NO iq reply at all when a `usync`
   `<list>` contains a jid it can't resolve (stale `@lid`, malformed
   local-format PN like `1022775489@s.whatsapp.net`, or a non-migrated
   number in a `lid`/`username` protocol query). `resolveLidUsers` batched
   ~50 jids with BOTH `<devices version='2'/>` AND `<lid/>` query nodes →
   every call stalled to the 60s query timeout → each uncached-dest send
   (`sendWAMessage`/`sendMediaMessage`, reactions, revokes, edits, pins),
   each incoming @lid message (`dispatchStanza`), and the
   `chats.read_reconcile` app-state all ate 60s stalls or returned nothing.
   914 "LID resolution query failed" events Nov 29–Dec 6. `devices`-only
   usync queries kept working — only the `lid`/`username` protocols died.
   Fix in `resolveLidUsers`: lid-ONLY `<query>` node (the combined
   devices+lid shape is what the server now drops), chunked batches, on
   timeout retry single-jid to isolate the poison, negative-cache dead
   jids in `lidToPnCache.set(jid, null)`, ~30s timeout. Cache now also
   seeds from inbound stanza attrs (`sender_pn`/`participant_pn` +
   `sender_lid`/`participant_lid`), from historySync `lidMappings`, and
   from a backend `peerLid`/`peerPn` hint `SendWhatsAppMessageJob`/
   `CrmController` pass from `whatsapp_lid_mappings` (`seedLidMappings`
   in routes.ts). `sendWAMessage` also treats a dest as LID-migrated when
   its device query returns `@lid`-form devices even if lid resolution
   failed — correct `stanzaTo` instead of PN-addressing into a void.
   `sendGroupMessage` normalizes member JIDs via `getGroupMetadata`
   participant `lid`/`pn` attrs to the group's `addressing_mode`.

2. **`distributedTo` marked BEFORE send → permanently blind members.**
   In `sendGroupMessage`, `state.distributedTo[device]=true` was persisted
   right after each SKDM pairwise-enc node was built — BEFORE
   `query(stanza)` ran. Any send that failed after that point (ack
   timeout, socket flap) left those devices flagged "has our sender key"
   forever while never receiving the SKDM → they could never decrypt any
   of our future group messages — including OUR OWN other devices, which
   decrypt our group sends with the same sender key (the "الدكتور مش
   شايف رسايل الموظفين في الجروب" bug — the doctor's primary phone was a
   burnt own-device). Fix: `distributedNow` collected at build time, only
   merged into `state.distributedTo` AFTER the stanza is acked. One-time
   heal 2026-12-06: cleared all `distributedTo` entries in
   `data/creds/crm_dev_37a95fd4-*.json` `signalSenderKeys` (107 devices /
   3 groups) while the engine was down — next send to each group re-fans-
   out the SKDM once (`skdmNodes≈devices` in the `outgoing group stanza`
   log line confirms it).

3. **30s job timeouts < 60s engine stall = mid-send aborts.** Contact/
   location sends in `SendWhatsAppMessageJob` used `request(30)` — now
   `request(100)` like text/media.

4. **usync poison in the DEVICES query too (2026-12-10).** The Dec-6
   hardening only covered the `lid`/`username` protocols — `getDeviceList`
   still sent ONE `<list>` of every member/jid in a single devices usync
   with the default 60s `query` timeout. One unresolvable `<user>` node
   → no iq reply → every send (1:1 AND group media/forward) stalled past
   the CRM's 30s curl → "فشل — cURL error 28" on forwards. Fix mirrors
   `resolveLidUsers`: `queryDeviceList(jids, timeoutMs)` chunks at 15
   (15s), a timed-out chunk retries per-jid in parallel (10s), dead jids
   sit in `deadDeviceJids` for 10min, and malformed/local-format users
   (`^0`, non-digits) are filtered upfront. Worst-case cold-poison send
   ≈25s — inside the CRM's new 60s `engineClient()` timeout (was 30s —
   the second half of the same bug: sends killed mid-flight on the CRM
   side while the engine was still going to succeed).

Decrypt-side edge still open: repeated `skmsg iteration N already
consumed` on incoming group messages (ratchet bookkeeping when the same
author key-id is re-distributed) — logged, not yet fixed.

### jidEncode `device=0` falsy — own-phone copy never sent (2026-12-09, THE recurring root cause)

`jidEncode` rendered the device segment with `device ? ':'+device : ''` —
device **0 is falsy**, so `:0` was NEVER appended. Every call site that
explicitly passed `0` to address the account's primary phone got the BARE
account JID instead:

- `sendWAMessage` `selfPrimary` produced `215998300987565@lid` instead of
  `215998300987565:0@lid` — the bare node was already in `meRecipients`
  → the `:0` push was skipped → **the deviceSentMessage copy never
  reached the owner's primary phone** = "رديت من الـ CRM ومش ظاهر على
  الواتساب إني بعت" recurring since Nov. Companions still got copies;
  the phone that owns the number never did.
- `sendGroupMessage`'s explicit `:0` SKDM device (3754) same no-op →
  group sends didn't render on the agent's own phone either.
- Peer-messages path (3909) and the retry-receipt `requesterJid`
  (`decoded.device ?? 0`, 1061) likewise silently lost the `:0`.

Fix: `device !== undefined && device !== null` (upstream Baileys
semantics — bare JID when no device arg, `:N` incl. `:0` when given).
`agent` keeps the falsy check (agent 0 is the default and must NOT
render). Call sites without a device arg are unchanged.

### Stuck-`sent` watchdog: `whatsapp:heal-stuck-sends` + engine `/peer/reset` (2026-12-09)

Rows parked on `sent` mean the peer never ACKed delivery — usually a
diverged pairwise session whose retry receipts the silent side never
issues (phone offline, or our own-phone-issued messages where the peer
had already given up). Permanent mechanism, two parts:

- **Engine** `POST /internal/sessions/:id/peer/reset {jid}`
  (`routes.ts` ~1375) → `WaClient.resetPeerSessions(jid)` resolves the
  peer's lid/pn forms and deletes their `SignalStore` session records
  (`signalStore.deleteSessionFor`), so the next send fetches a fresh
  prekey bundle via `iq encrypt` and rebuilds the session cleanly.
- **CRM** `whatsapp:heal-stuck-sends --minutes=5` (routes/console.php,
  every minute, `HealStuckWhatsAppSends.php`): picks `outgoing`+`sent`
  rows older than `--minutes` on connected sessions, one per conv, calls
  `/peer/reset`, then redispatches `SendWhatsAppMessageJob` as a NEW row
  whose `payload.healed_from` = original id and `heal_attempts`
  increments (max 2, then the row is left for `--max-age`). Stale sweep:
  `sent` rows older than `--max-age` (default 24h) get stamped `failed`
  — first run marked 361 genuine never-delivered rows. `--dry-run`
  prints the heal list without dispatching. A stuck send now heals
  within ~6 min; peer-initiated retry receipts still heal in seconds.
  **Backoff is per-attempt (2026-12-10):** required age =
  `--minutes × 6^attempts` (5min → 30min). Do NOT flatten it — a resend
  that still sits on `sent` after the session reset means the peer is
  OFFLINE, and every queued copy lands at once when they reconnect
  (customers got 3 identical messages: "الرسايل بتوصل اكتر من مره
  لوحدها" — all three rows stamped `delivered` within the same second
  when the peer came back).
  **Resends reuse the SAME row (2026-12-11 twin-loop burn).** The heal
  originally created a NEW row per resend — but the send queue's
  anti-ban throttle can park a resend >10min, and `messageSent`'s echo
  adoption only looked 10min back → the echo missed → twin insert →
  twin sat `sent` → became the NEXT heal candidate → hourly duplicates
  (59 twin message_id pairs in one day; conv 7320 got ~10 copies of
  صباح النور all `delivered` in the same second). Now: the stuck row
  itself is reset to `queued`+`message_id=NULL` and the job redispatched
  on its id — the echo's adoption (which now also accepts in-flight
  statuses pending/queued/processing/retrying regardless of row age in
  `WhatsAppWebhookController::messageSent`) stamps the new stanza id on
  the SAME bubble. Candidates also exclude rows whose same-message_id
  sibling is already delivered/read (phantom twins are never resent).

First live pass (7 convs): one reached `delivered` within a minute —
proof the peer-session reset reopens delivery. One failed fast
(`الرقم غير مسجل على واتساب` — genuine dead number, now correctly
labeled instead of sitting on `sent` forever). The rest re-stuck on
`sent` get re-healed automatically next pass.

### "Waiting for this message" on recipients — stale server prekey pool (2026-12-06)

Engine-sent messages arriving as WhatsApp's undecryptable placeholder
("Waiting for this message / Mesaj bekleniyor") on the recipient's phone,
retry receipts flooding in with "unknown/expired message":

1. **Server prekey pool can outlive our private halves.** Peers build
   sessions to us by fetching our server-side bundle; `uploadPreKeysToServerIfRequired`
   only re-uploaded when the server count ≤5, so a pool pushed under an
   older creds generation (whose private prekeys we no longer hold) gets
   served forever → every new peer pkmsg to us → `Key used already or
   never filled`. Now `creds.lastPreKeyUploadAt` stamps each upload and a
   full 812-bundle rewrite happens when the stamp is missing/>7d.
   One-time heal 2026-12-06: `POST /internal/prekeys/refresh` 812 keys on
   BOTH live sessions + purged the mutual `signalSessions` entries between
   the two hosted accounts (pharmacy lid `215998300987565*` ↔ store lid
   `274641952219173*`) so they re-establish on fresh bundles.

2. **Peer/protocol sends were unresendable.** `sendPeerProtocolMessage`
   msgIds weren't in `sentMessageCache` → every own-device retry for them
   logged "unknown/expired" and died. Peer sends are now cached with
   `peer:true` and `handleRetryReceipt` resends them in the original
   bare-enc `category:'peer'` shape (never `deviceSentMessage`-wrapped).
   Note: retries "for unknown msgIds" are usually for PHONE-sent messages
   (the phone answers its own retries) — expected noise, not a bug.

3. **Retry heals in ~1s when answered.** Verified: fresh send → recipient
   phone retried once → resend pkmsg → `read`. One device lane (store
   primary `274641952219173:0`) still needs one retry per message — stale
   session record lives on THEIR phone, self-heals per message; burns out
   as the phone rotates its record. Burnt "waiting" bubbles from before
   the fix re-request on chat-open and fill once resend works.

4. `sendWAMessage` now attaches `device-identity` on every enc stanza
   (not only pkmsg) — recipient apps re-verify our ADV identity faster.

5. **Own-phone retry `recipient` ≠ requester (2026-12-08).** A retry
   receipt for a `deviceSentMessage` copy arrives `from`=our own account
   (bare `@lid` = primary `:0`) with `recipient`=the ORIGINAL destination
   (the customer). `handleRetryReceipt` used to take `recipient` first →
   resent the message to the CUSTOMER (not the phone) AND ran
   `initOutgoing` storing the phone's `<keys>` bundle under the customer's
   session address — poisoning subsequent sends to that customer.
   Own-phone "Waiting" bubbles therefore NEVER healed and customers got
   transient undecryptable resends. Fix: `participant` first (groups),
   then — when `from` is our own account (`me.id`/`me.lid` user) — `from`
   is the requester (device `:0`); `recipient` is only a fallback for
   non-self `from`. Also note own-device fan-out now injects `:0`
   explicitly (`meRecipients`/`deviceJids` — usync never enumerates own
   devices) so copies reach the primary phone in the first place.

### Dead session → zombie job flood (2026-12-06)

When a `whatsapp_sessions` row sits `disconnected`, its queued
`SendWhatsAppMessageJob`s never die: each run throws "session not
connected", releases with `backoff:10`, retries until `retryUntil` — we
had **47 session-26 jobs at attempts=115-129** churning the queue while
the store number (`201116422782`) was unlinked. Messages stay
`status='processing'` forever instead of `failed`. Cleaned once: marked
the rows failed + deleted the jobs. Watch for this pattern whenever a
session drops — and consider a session-status pre-check in the job that
fails the row fast instead of throwing.
Re-pairing: `POST /internal/sessions/:id/connect {phoneNumber}` mints a
pairing code (mode 'phone'); `POST .../pairing-code` re-mints if the
first expired. Snapshot `seller_bot_*` tables BEFORE the session
reconnects — the new session id deletes the old row and FK-cascades the
settings (backup at `/root/seller_bot_backup_pre_repair.sql`).

### Incoming message loss — decrypt failures × socket flaps (2026-11-30)

"Messages exist in WhatsApp but never appear in the CRM" traces to three
layers, worst-first:

1. **Socket flap × decrypt failure.** When the socket drops, the server
   flushes its held queue on reconnect — a burst of stanzas whose sessions
   are already stale (prekey consumed pre-flap, ratchet advanced) fails
   decrypt, and the `<receipt type="retry">` we fire can't go out because
   the socket is STILL down (`sendNode` → "Connection Closed"). The stanza
   was already acked, so the server never resends → **permanent loss**.
   Fix: `sendRetryRequest` failures now park the stanza in
   `pendingRetryNodes` (≤200, 30-min TTL) and `flushRetryRequests()` drains
   it inside `onLoginSuccess` housekeeping with fresh key material. Retry
   escalation counts live in `retryRequestsSent` and survive queueing.

2. **Poisoned pairwise sessions.** "Key used already or never filled" on a
   pkmsg = the sender used a one-time prekey we no longer hold (stale
   bundle — the peer caches fetched bundles for weeks); on `msg` the
   ratchet diverged (`No matching session` lists every stored attempt).
   Both heal ONLY via the peer's re-encrypted resend — the retry receipt's
   `keys` node ships a fresh prekey for exactly this. Never evict
   `creds.preKeys` below `MAX_STORED_BULK_PREKEYS` — deleting a published
   key poisons every future pkmsg referencing it.

3. **Ops incidents.** Editing a live controller drops every webhook that
   hits mid-write (parse error → 500, retried 3× then dropped — 4xx never
   retries). `whatsapp/message-received` successes on 8088 ≈ 1:1 with the
   benign 404s on 8089 (each event fans out to both backends; `crm_dev_*`
   sessions don't exist in the main DB) — use that ratio to spot real
   8088 losses instead of eyeballing 404 counts.

Own-device echoes (`from`=`<ourLid>:<dev>@lid`, i.e. messages the owner
sent from their phone app) go through the same retry path — the peer IS
our own phone, which honors retry receipts from companion devices.

### Dest-JID sanity guard broke group sends (2026-11-30)

A guard added to `CrmController::sendMessage`/`forwardToConversation`
rejected destination JIDs failing `/^\d+@/` — i.e. "empty user part =
unreachable". Group JIDs carry a hyphenated user part
(`NNNN-NNNN@g.us`) so EVERY group send 422'd with
"عنوان المحادثة غير صالح" while 1:1 sends stayed 200 — 13 rejections
before it was caught. Validate a JID as non-empty `user@domain`
(`/^[^@]+@[^@]+$/`), never digits-only:
`@lid` user parts are digits-only, `@g.us` hyphenated, `@newsletter`/
`@broadcast` non-numeric.

Related symptom cluster that day: `pm.max_children=5` on the FPM `www`
pool saturated during the retry storm (`server reached pm.max_children`
in `php8.5-fpm.log` ≈ Laravel log going silent); raised to 25.

### WhatsApp Statuses / stories (2026-10-15)

Status updates arrive as ordinary messages addressed to `status@broadcast`
(`from`), with the poster in `sender`/`senderPn` (or `senderLid` for
LID-posted items). They are stored in `whatsapp_statuses` (NOT
`whatsapp_messages` — never let them create a conversation/bubble):
`WhatsAppWebhookController::recordStatus` handles both the live
`message-received` intercept and the `historySync` chunk whose conversation
jid is `status@broadcast` (poster per message = `participant`, resolved via
the chunk's `lidMappings`). Anti-delete: a REVOKE whose key.remoteJid is
`status@broadcast` stamps `whatsapp_statuses.deleted_at` — the row stays.
Async media lands via `whatsapp/message-media` which patches the status row
when no `whatsapp_messages` row matches the messageId. Lazy media:
`GET /api/crm/status-media/{id}?token=` mirrors `/crm/media/{id}` and calls
the engine `/internal/media/download` with the stored `media_meta`.
API: `GET /api/crm/statuses` (mine / recent / viewed grouping by
`viewed_at`), `POST /api/crm/statuses/{id}/view`. Realtime events on the CRM
channel: `status.new`, `status.deleted`, `status.media`. Frontend page:
`pages/crm/CrmStatuses.vue` (`/crm/statuses`).

History-sync mediaKey gotcha: `HistorySyncProcessor` decodes with
`bytes: Buffer`, so `media.mediaKey` in history chunks is a raw Buffer —
`WebhookDispatcher` normalizes it to base64 in the `history.sync` handler
before posting (same as `encodeMediaMeta` does for live messages).

**Mobile parity rebuild (2026-12-18).** Full WhatsApp-status surface in the
Expo app (`mobile/src/screens/StatusesScreen.tsx`, components
`StatusViewer`/`StatusComposer`/`StatusRing`/`StatusMentionPicker` +
`services/statusCache`/`statusOutbox`):

- Viewer runs on shared values (`progressSV`/`swipeX`) — zero re-renders
  during playback. RNGH taps: left 30% prev / right 70% next, double-tap ❤️
  (`sendReaction`), long-press pause; horizontal pan = ring-to-ring (left→
  next poster, right→back-stack, flick on velocity); swipe-up focuses the
  reply input; swipe-down dismisses. Opens at the first UNSEEN item
  (compute the index on the PLAYBACK-ordered items — the API returns
  newest-first and the viewer reverses it; indexing the raw list opens the
  oldest story instead).
- `sendStatusMessage` supports `mentions` (≤5): unioned into the
  statusJidList audience, `<meta><mentioned_users>` nodes on the stanza,
  then each mention gets a `statusMentionMessage{protocolMessage{key,
  type:25}}` DM + `<meta is_status_mention>`. Backend resolves digits→
  contact_jid, stores on `whatsapp_statuses.mentions` (JSON), and computes
  `mentioned_me` per item against `whatsapp_sessions.phone_number` →
  «أُشرت فيها» chip.
- Post pipeline: `postStatus` takes `edit_spec` (CrmMediaEditService — same
  as chat media edits), `privacy`, `mentions[]`, `music` (audio file →
  ffmpeg mux: image+track→still-frame mp4 ≤30s, video+track→looped aac
  replacement, `-shortest`), and `linkPreview` (server OG scrape →
  `extendedTextMessage` preview fields) for text statuses. editSpec `hd`
  flag: `false` downscales to WA-standard (img ≤1600px q82 / video ≤1280w
  crf28); default keeps original bytes.
- `statusOutbox` (kv-store, NOT the conv sqlite outbox) is a FULL upload
  queue, not just a retry list: every post goes through `submit()` →
  `queued→uploading→failed` (success removes the job). Serial `pump()`,
  per-job `pct` from `onUploadProgress`, persisted across kills
  (kvSet + AsyncStorage fallback); auto-flush triggers = realtime
  `connected` + `appEvents.onForeground` + 60s tick, and `init()` runs
  from index.tsx's `token && uid` effect — a story queued when the app
  died restarts on ANY screen, not only the status tab. The «حالتي»
  ring renders queued/uploading jobs as extra segments (pct fill while
  uploading, red on failure) with a per-job strip under it; composer +
  batch `postOneStatus` close instantly and enqueue. Undo-delete still
  holds the REVOKE 5s. `statusRings` store (derived on statusCache.save)
  drives chat-list avatar arcs + the tab badge.
- Items 9/10 + the cosmetic row all verified `tsc`/`eslint`/`php -l` clean;
  GIF sticker skipped — no Tenor/GIPHY key configured.
- Viewer link taps (2026-12-19): status body/caption render via
  `MessageText` ABOVE the nav tap-zones (zones must stay beneath —
  `pointerEvents="box-none"` on the text layer passes empty-pixel taps
  through; a URL piece claims its own tap → `Linking.openURL`).

### Status posts dying mid-upload — nginx body timeout + keep-alive (2026-12-19)

Symptom: «الحالات بتفشل تتنشر» — nginx showed `408`/`400` with **0-byte
responses** and the request never reached Laravel. Cause chain: the stock
`client_body_timeout` (60s) killed a slow media upload → axios retried on
the same keep-alive socket nginx had half-consumed → instant `400`s on
every retry. Fixes (all live): `client_body_timeout 300` +
`client_max_body_size 100M` on `location ^~ /api/crm/`, fpm
`max_input_time 300`/`post_max_size 120M`/`upload_max_filesize 100M`,
postStatus `file|max` 51200→102400KB, and `Connection: close` on the
mobile status multipart post (needs the next APK — ships in v1.0.49+).
Verified E2E: text+image statuses → engine `outgoing status stanza`
(audience fanout confirmed) → deleted.

### "100% then nothing" — fastcgi read timeout + post_ref dedupe (2026-12-19)

Second upload-killer, same endpoint: axios `onUploadProgress` hits 100%
when nginx HAS the body — PHP then still transcodes (ffmpeg) and awaits
the engine's WA fanout (`engineClient` timeout 75s). The stock
`fastcgi_read_timeout` (60s, never set on `/api/crm/`) 504'd the response
AFTER a full upload; retries then risked a duplicate story because the
first attempt may already have fanned out. Fixes (live):

- `fastcgi_read_timeout 180` + `fastcgi_send_timeout 180` on
  `location ^~ /api/crm/`; fpm `max_execution_time 30→120` (CPU-time only,
  rarely binds, belt-and-braces).
- Idempotent posts — `whatsapp_statuses.post_ref` (migration
  `2026_12_21_000001_status_post_ref`, indexed user_id+post_ref, added to
  `$fillable` — silently dropped otherwise). The mobile statusOutbox sends
  its job id as `post_ref` across EVERY retry; `postStatus` dedupes within
  6h → `['success'=>true,'deduped'=>true,'status'=>$existing]` instead of
  re-fanning out. Verified E2E: two posts, one ref → one row.
- Pending statuses play in the «حالتي» viewer (WhatsApp-style): outbox
  jobs become synthetic `StatusItem`s (`pending:true`, `job_id`, negative
  ids) prepended in `openMine`; StatusViewer subscribes via
  `useSyncExternalStore(statusOutbox.subscribe, statusOutbox.get)` —
  upload overlay (spinner/pct/retry pill), progress bar mirrors upload
  pct, viewer-count bottom bar swaps to the pending state, ellipsis →
  cancel-posting, auto-advance halted while pending. `pct>=100` shows
  «جاري النشر…» everywhere (body uploaded ≠ posted).

### Status "who viewed / reacted / replied" parity (2026-12-19)

Full pipeline already existed (engine buffers status@broadcast read
receipts → `message-read` w/ participant → `recordStatusViewers` →
`whatsapp_status_viewers` + `status.viewer` realtime + reaction push) —
the gaps closed this pass:

- **Swipe-up on «حالتي» opens the viewers sheet** (was a dead gesture —
  reply input doesn't mount on own ring). Others' rings keep reply-focus;
  a still-uploading pending story no-ops.
- **Eye count ticks live** — `status.viewer` broadcast now carries
  `viewers_count` (repeat views re-fire the event; exact count beats +1).
- **`message-reaction` webhook dropped `senderLid`/`fromMe`** — a @lid
  reactor reached Laravel as raw lid digits → SPLIT one person into two
  viewer rows (view receipt under PN, reaction under LID) and showed
  "+lid" names. Engine forwards both fields now; the status branch also
  maps bare-lid digits through `whatsapp_lid_mappings` as a fallback, and
  existing lid rows were merged into their PN rows.
- **Viewers-sheet display**: reaction emoji moved to an avatar-corner
  badge (WhatsApp's look); unsaved viewers resolve contact → pushname
  (`whatsapp_pushnames`) → `+phone`. Replies to a status are NOT in the
  sheet — they arrive as chat messages with `payload.status_quote`
  (MessageBubble renders the quoted status) — matches WhatsApp.
- **Upload UX = "Adding…", not a queue UI** (owner, 2026-12-21): the
  per-job strip under «حالتي» was REMOVED — WhatsApp shows only the ring
  (undimmed thumbnail + tiny clock badge on the avatar's bottom corner;
  red ! on failure) + «جارى الإضافة…»/«تعذر الإرسال» subtitle. Pending
  outbox items PLAY in the viewer like posted stories (media is local —
  no overlay, no upload-pct progress, no halted auto-advance; failed =
  «تعذر الإرسال» retry bar + ⋮ cancel).
- **Viewers sheet rebuilt to WhatsApp's layout**: 86%-height panel —
  top X/⋮(delete), status thumb card with eye+count overlay, «+ Add
  status» circle → camera, audience label («جهات الاتصال»/«مشاركة مع N»),
  «N مشاهدة» header, rows (avatar + reaction badge + name + RELATIVE time
  «منذ ٣ دقائق» + chat icon → opens the 1:1 via `conversation_id`, carried
  by `getStatusViewers` AND the `status.viewer` broadcast), E2EE footer.

### Invisible story — persisted test privacy (2026-12-19)

`postStatus` persists the request's `privacy` onto
`whatsapp_sessions.status_privacy` (WhatsApp remembers your last audience
— correct). **E2E test posts with `privacy.only=[self]` therefore poison
every later post** that doesn't pass privacy explicitly — audience
collapses to 1 jid and the story is invisible to all contacts. After any
test post: `status_privacy = null` (→ contacts). Affected sessions 19+32
were reset and the victim story reposted server-side (file is still in
crm_media → new stanza, full audience, new row; old stanza REVOKE'd and
row deleted).

### STATUS FANOUT IS THE PARTICIPANTS LIST — key-memory optimization silently killed all repeat posts (2026-12-25, THE root cause)

`sendStatusMessage` originally pairwise-keyed only devices missing from
`distributedTo` — copying the group-send optimization. **Wrong for
statuses**: the `<participants>` section IS the fanout list the server
uses to decide who receives the status at all — there is no server-side
roster for status@broadcast like there is group membership for @g.us.
First post after any key rotation: everyone keyed, full fanout, viewers
appear. Every later post: participants collapse to zero-new-devices → the
story reaches NOBODY — not even the poster's own phone — while the server
still acks 200. This is why statuses "worked then died" in waves.
Confirmed by Baileys #3277 (merged 2026-12-22, same bug, same fix:
"statusJidList is empty, so nobody will see this status") and by
production evidence (13 viewers on the full-fanout post, zero on the
collapsed ones). Every audience device must get a pairwise SKDM node on
EVERY post — redistribution cost is the protocol's design, not a bug.
Groups keep the distributedTo memory (server fans those out by roster).

### Statuses invisible everywhere — burned sender-key distribution + status retry never embedded the SKDM (2026-12-25)

Owner report: app-posted stories never appeared in WhatsApp — not even on
his own phone — while the server acked them fine. Two stacked causes:

1. **Burned `distributedTo`**: during the decrypt-retry storm era the SKDM
   fanout was pairwise-encrypted onto sessions corrupted by the
   non-transactional SessionCipher bug. Devices were marked "key delivered"
   though the delivery was unreadable garbage, so `sendStatusMessage` never
   re-targeted them — 1157 burned marks, own phone included. Fix: rotate —
   delete `signalSenderKeys["status@broadcast::<ownLid>:<dev>@lid"]` from
   the session creds while the engine is stopped; the next post creates a
   fresh v4 key and fans the SKDM out to the full audience again.
2. **`handleRetryReceipt` only embedded the SKDM for `@g.us`** — status
   retries got a bare pairwise resend with no sender key inside, so a
   device that missed the fanout could NEVER heal: five useless rounds,
   give up, story never renders. `status@broadcast` now takes the same
   group resend path (SKDM embedded in the payload).

Verification pattern that works: post a status with
`statusJidList=[<ownLid>@lid]` (engine direct, audience = own devices
only, contacts see nothing), then watch `retry receipt` lines — zero
retries means recipients decrypt on first contact. Audience-wide proof:
`whatsapp_status_viewers` rows for the new status id (13 viewers within
hours on the healed pipeline; the pre-fix post has zero forever).

### Phone-posted own status lands as a CONTACT story (2026-12-21)

A status posted on the primary phone reaches linked devices as a normal
skmsg stanza (`from=status@broadcast`, `participant=<ownLid>:0`). The wmi
`key` — the only carrier of `key.fromMe` — is stripped before decrypt
output reaches emitters, and `unwrapMessage` only derives `fromMe` from
`deviceSentMessage` wraps (which skmsg echoes don't use). The echo
therefore surfaced as `message.received` with `fromMe:false`, and
`recordStatus` stored it as **a stranger's story** (`is_mine=0`,
`poster_jid=<ownLid>@lid`) — e.g. row 65343 "video by @shaheed_1007".

Fix in `WhatsAppWebhookController::recordStatus`: after LID→PN resolution,
`poster_phone === session.phone_number` ⇒ force `fromMe` → `is_mine`,
PN poster_jid, name «أنا». Verified by replaying the exact echo payload.

Some own echoes DO come `deviceSentMessage`-wrapped with only
`senderKeyDistributionMessage` inside (no content → dropped, logged as
`status stanza dropped: no displayable content`). Backfill channel =
INITIAL_STATUS_V3 (`POST /internal/history/chunk-retry` `{syncType:1}`) —
status messages carry `key.fromMe` there, which `recordStatus` honors.

### Phone-watched statuses → viewer "first unseen" (2026-12-21)

Complaint: opening a contact's ring always replayed from the oldest story
even ones already watched on the phone's WhatsApp. Root causes found:

1. `whatsapp_statuses.viewed_at` only tracked views done INSIDE the CRM app.
   Phone-side watches sync to linked devices via TWO channels — both were
   dropped: (a) `receipt type=read-self|played-self` from=`status@broadcast`
   (participant=poster) — routes.ts filtered them as non-delivery; now emits
   `status.self_read` → `POST /api/whatsapp/status-self-read` →
   `WhatsAppWebhookController::statusSelfRead` stamps viewed_at on
   session+is_mine=0 rows matching message_ids. (b) app-state
   `markChatAsRead` on the broadcast "chat" — `chat.read` events flow but
   `chatRead` found no conversation; `markBroadcastStatusesRead()` helper
   now stamps all unseen incoming statuses `posted_at <= lastMessageTimestamp`
   (both the reconcile loop and the single-read path handle `@broadcast`).
   Both fire `status.self_read` CrmRealtimeEvent → StatusesScreen refetches.
2. `StatusViewer.swapRing` auto-advance always restarted at index 0 —
   default startAt now computes firstUnseen on the reversed (oldest-first)
   sequence, same formula as the open path.

### Pairing-code "Couldn't link device" (2026-12-19)

`WaClient.requestPairingCode` was fire-and-forget (`sendNode`), so a code
was DISPLAYED even when WhatsApp rejected the `link_code_companion_reg`
iq. Now `query` (awaits the iq result, 30s) + rollback: on rejection we
delete `creds.me`/`creds.pairingCode` and re-save — otherwise the claimed
`me` poisons the creds file and the next connect() takes the dead
"already paired" path (resurrected-creds trap). The pairing code binds to
the TYPED number's account, so the number must be the full international
digits: backend + `DeviceLinkScreen` both run
`CrmContactBook::normalizePhone` AND repair the bare-10-digit Egyptian
shape (`1XXXXXXXXXX` → `201XXXXXXXXXX`) — session 33 shipped
`1024520482@s.whatsapp.net` (missing `20`), which WA can never confirm.

## CRM Split (2026-10-10) — /var/www/WavixaCRM

The WhatsApp CRM is now a **separate app** living in `/var/www/WavixaCRM`
(own Laravel backend + DB `wavixa_crm` + own frontend build + engine source),
served from its own subdomain **`crm.wavixa.net`** (added 2026-10-19):

- `crm.wavixa.net/*` → `/var/www/WavixaCRM/frontend/dist` (SPA in place),
  `/crm-static/*` assets, `/api/crm*` → CRM backend direct fastcgi
- Legacy `wavixa.net/crm/*` → 301 redirect to `crm.wavixa.net` (HTTPS)
- `wavixa.net/api/crm*` still → CRM backend `index.php` (direct fastcgi) for
  backward compatibility
- `http://127.0.0.1:8088` → internal vhost into the CRM backend — the engine
  posts a *copy* of every webhook there via `LARAVEL_API_URLS_EXTRA`
  (`wavixa-engine.service`; fan-out lives in `WebhookDispatcher::notifyOne`).
- `http://127.0.0.1:8088` → internal vhost into the CRM backend — the engine
  posts a *copy* of every webhook there via `LARAVEL_API_URLS_EXTRA`
  (`wavixa-engine.service`; fan-out lives in `WebhookDispatcher::notifyOne`).
- CRM queue worker: `wavixa-crm-queue.service`.
- CRM channel auth: `POST /api/crm/broadcasting/auth` (shared Reverb).

The main repo no longer contains CRM routes/controller/pages
(`CrmController`, `pages/crm/*`, `CrmLayout`, `services/crm.js`,
`services/realtime.js` were removed). `WhatsAppConversation`,
`WhatsAppMessage`, `CrmRealtimeEvent`, `CrmGroup`, `LoginHistory` stay —
still used by the webhook pipeline and platform features.

Frontend deploy for the CRM: `cd /var/www/WavixaCRM/frontend && npm run build`
(dist is served in place — no copy step). Backend changes: edit in place +
`php artisan config:cache` in `/var/www/WavixaCRM/backend`.

PHP-FPM pool (`/etc/php/8.5/fpm/pool.d/www.conf`): `pm.max_children` was
raised 5 → 10 on 2026-10-15 — 5 children wedged the whole CRM under normal
polling (all requests queued → nginx 110 timeouts). Each child ~55 MB; keep
an eye on RAM (box has ~4 GB) before raising further.

CRM frontend realtime gotcha: `CrmLayout` and `CrmChat` both listen on the same
`private-crm.{ownerId}` channel — `echo.private()` returns the SHARED channel
object. Pages must detach with `channel.stopListening('.crm.event', cb)` on
unmount; `echo.leave()` unsubscribes for every listener (it once would have
muted the layout's incoming-message ding). The ding lives in
`frontend/src/services/notifySound.js` (synthesized WebAudio chime,
`crm_notify_sound` localStorage toggle, unread-poll fallback when Reverb is
down).

### CRM WhatsApp auto-reply (chatbot) — 2026-10-15

The platform's auto-reply (`/auto-reply`) is ported into the CRM at
`/crm/auto-reply` (page `pages/crm/CrmAutoReply.vue`, sidebar owner-only):

- API routes live under `/api/crm/auto-reply*` pointing at the same
  `App\Modules\WhatsApp\Controllers\AutoReplyController` (settings, logs,
  test-ai). `whatsapp_auto_replies` + `whatsapp_auto_reply_logs` tables,
  `WhatsAppAutoReply(Log)` models, `AIReplyService`, `GenerateAIReplyJob`,
  `SendWhatsAppMessageJob`, and the webhook trigger block inside
  `WhatsAppWebhookController::messageReceived` were already in the CRM backend.
- **No plan gate**: CRM `SendWhatsAppMessageJob` skips the subscription
  check/consume when `isAutoReply=true`, and the webhook dispatches static
  replies with `isAutoReply=true` (bypasses 60s anti-ban pacing too — replies
  must be instant).
- Human handoff: `CrmController::sendMessage` sets
  `conversation.ai_disabled_until = now()+ai_handoff_minutes` on manual agent
  sends so the bot stays silent while a human is handling the chat.
- AI provider: OpenRouter (`OPENROUTER_API_KEY` shared with main app — it's a
  paid account). `google/gemini-2.5-flash` is the working default; the
  `*:free` gemma slugs hit upstream 429 rate limits often. Gemini direct API
  (`GEMINI_API_KEY`) is empty in both .env files.

## Saved contact names — app-state (syncd) pipeline (2026-10-27)

WhatsApp conversation names were previously the sender's **pushname**
(`notify` stanza attr / history `Pushname`), never the owner's saved contact
name. Saved names only travel as encrypted `SyncActionValue.ContactAction`
(+ `lidContactAction`) mutations inside the `w:sync:app:state` collections.

Engine pipeline (`whatsapp-engine`):

- `WaCreds.appStateKeys` persists `keyId→keyData` (base64) pushed by the
  primary via `protocolMessage.appStateSyncKeyShare` — `WaClient` intercepts
  it (was previously dropped as a non-chat protocol message) and re-runs
  `resyncAppState()` when new keys land.
- `resyncAppState()` still requests all five collections at `version:'0'` —
  the iq result is now decoded by `AppStateProcessor`: `<collection>` →
  `snapshot`/`patches` → `SyncdPatch`/`SyncdSnapshot` (+ `externalMutations`
  CDN blobs, media-HKDF info `'WhatsApp App State Keys'`, new MediaType
  `appstate` in `MediaManager`). Each `SyncdRecord.value.blob` is
  `[iv16 | AES-256-CBC | valueMac32]`; the value-encryption key comes from
  `HKDF(keyData, 160, 'WhatsApp Mutation Keys')[32:64]`; plaintext is a
  `SyncActionData` whose `index` is a JSON array (`["contact","jid"]`).
  MACs/LTHash are NOT verified — read-only extraction.
- Records we can't decrypt collect their `keyId` → `requestAppStateKeys()`
  sends `protocolMessage{type:7, appStateSyncKeyRequest}` to the primary via
  `sendPeerProtocolMessage()` (genericized out of `sendPeerDataOperation`).
  `appStateFatalExceptionNotification` and `<notification><collection>`
  pushes also re-trigger decode (live contact saves).
- Emits `contacts.sync` → `Session.onContactsSync` → `routes.ts` → EventBus
  → `WebhookDispatcher` → `POST whatsapp/contacts-sync` (500/chunk) to both
  Laravel apps.
- Laravel `WhatsAppWebhookController::contactsSync` (BOTH backends):
  LID jids resolve via `whatsapp_lid_mappings`, tails match on last 10
  digits, conversations are renamed. The CRM backend additionally upserts
  `crm_contacts` (the existing "book wins over pushnames" table). A 404
  "Session not found" on a foreign app's payload is expected — sessions
  live in their own DB.

### fromMe notify bug fixed (2026-10-27)

For `fromMe` messages the stanza `notify` attr is the OWNER's pushname —
it was being saved as the customer's `contact_name` (dozens of chats
renamed to the owner's name). Engine `routes.ts` now sends
`senderName` only when `!fromMe`, and both Laravel `messageReceived`
handlers null it defensively.

### Read-state sync CRM↔WhatsApp (2026-11-10)

Two directions, two different mechanisms — do not confuse them:

- **CRM → phone**: a `<receipt type='read'>` only blues the SENDER's ticks.
  The owner's unread badge clears via a `markChatAsRead` **app-state
  (syncd) mutation** on `regular_low` — `WaClient.markChatAsRead` →
  `sendAppStatePatch`. `AppStateProcessor.encodePatch` implements the full
  write MAC chain (indexMac/valueMac/snapshotMac/patchMac, LtHash over
  mutation VALUE macs, HKDF "WhatsApp Mutation Keys" → 5×32B segments).
  Integrity state (version + 128B LtHash) persists in creds
  `appStateCollections`; the indexMac→valueMac map is memory-only and
  rebuilds on replay. `/internal/messages/read` fires it fire-and-forget
  after the receipt.
- **Phone → CRM**: phone marks read → server pushes
  `<notification><collection><patch>` → decoded in `processAppStateResult`
  → `chat.read` → `whatsapp/chat-read` webhook → `unread_count=0` +
  `conversation.update` broadcast. **`Session.getClient()?.on` is a
  footgun**: the WaClient is null until `connect()`, so listeners must be
  registered through `Session.onChatRead/onChatArchived/onChatPinned`
  (bridged inside `createClient`), never via `getClient()` in routes —
  the old wiring silently never attached for 14+ days.
- **Never emit chat.* events from a v0 replay.** markChatAsRead/pin/archive
  mutations persist forever; a full-history replay re-fires them as
  ancient state and zeroes badges on chats that went unread since.
  `syncAppStateCollections` suppresses events for collections whose
  request started at version 0 (`initialSync`), paginates on
  `has_more_patches`, and requests at the persisted version.
- `return_snapshot` stays `'false'` — `<snapshot>` content is a CDN
  `ExternalBlobReference`, not a SyncdSnapshot; the decoder can't unpack
  it, and patch replay builds the same state.
- On `409 conflict` from a patch send → `fullResyncCollection` replays
  that collection from v0, then the patch is re-encoded and retried once.
- `<query>` stanza errors now carry `err.node` (raw error stanza) for
  debugging.

### Prekey storage — two namespaces, do NOT merge (2026-11-17)

`creds.preKeys` are **server-published** one-time prekeys (`uploadPreKeys`
batches, ~812 outstanding). A peer can hold a fetched bundle for *weeks* —
deleting a published key makes every pkmsg from that peer permanently
undecryptable (`Invalid PreKey ID`). The 2026-10 single-map eviction patch
(ca. 500-key cap) did exactly this: ~2.5k `Invalid PreKey ID` drops/day.

- `creds.retryPreKeys` holds keys minted inside retry-receipt `<keys>` —
  valid only for the peer's immediate resend; bounded to newest 512.
- `SignalStore.loadPreKey` checks both maps; `removePreKey` clears both.
- Bulk keys get a safety cap (8192) inside `uploadPreKeys` only — never
  pruned on the receive path.
- Poisoned server pool heals via `POST /internal/prekeys/refresh
  {sessionId, count}` → `WaClient.refreshServerPreKeys()` — replaces the
  WHOLE server list with fresh live keys (peers refetch dead bundles on
  retry-receipt anyway).
- `SessionBuilder` errors now embed `want=/stored=` key ranges — check
  `journalctl -u wavixa-engine | grep "want="` before touching this path.

### Typing indicator — presence subscription required (2026-11-26)

WhatsApp pushes a contact's `<chatstate>` stanzas **only** to devices that
subscribed to that contact's presence. The full display chain always
existed (engine `chatstate` emit → `whatsapp/chatstate` webhook →
`crm_typing` cache + broadcast → mobile `TypingDots` / list label), but no
code path ever sent `<presence type="subscribe">` — so typing never
arrived.

- `WaClient.presenceSubscribe(jid)` sends the subscribe stanza;
  `Session.subscribePresence(jids)` dedupes per jid for 90s (subscriptions
  die with the socket, so callers re-fire periodically) and also
  subscribes the PN twin for `@lid` jids.
- Route: `POST /internal/presence/subscribe {sessionId, jids[]}` (max 20).
- Laravel triggers it three ways, all debounced in Cache: chat open
  (`CrmController::subscribePresence`, 60s/conv — also resolves the LID/PN
  twin via `whatsapp_lid_mappings`), chat-list poll
  (`subscribePresenceBatch`, 90s/session, top-20 visible jids), and
  incoming `messageReceived` (60s/jid — a sender who just messaged is
  likely to type next; wired in BOTH backends' webhook controllers).
- Global `<presence type="available">` on socket open was already sent
  (post-login housekeeping) — peers push chatstate only when we are
  "available" AND subscribed.

## API order-confirmation cards (2026-12-07)

External stores (suqlive) send the bot-style «تأكيد الطلب» interactive card
through the public API:

- `POST /api/public/meta/send-order-confirmation` (X-API-Key) — body
  {to, order_ref, items[{name,qty,price}], total, customer_name, address,
  store_name, callback_url}. Renders the card + buttons whose ids are
  `apiord_ok_<token>`/`apiord_no_<token>`, stores a
  `meta_test_order_confirmations` row (status pending) and returns
  `callback_secret` (per-confirmation, for HMAC verification).
- `GET /api/public/meta/order-confirmation/{order_ref}` — poll
  status: pending|confirmed|cancelled|failed.
- Tap capture: `MetaTestWebhookService::handleOrderConfirmationTap`
  intercepts `apiord_*` button_reply ids BEFORE the seller-bot dispatch
  (consumed — bot never sees them) → updates the row →
  `SendMetaTestOrderConfirmationCallbackJob` POSTs to callback_url with
  `X-Wavixa-Signature` = HMAC-SHA256(rawBody, callback_secret), 4 tries.
- Text «1»/«2» replies are NOT mapped for API cards (bot may still answer
  them as chat) — buttons only.
- Key for suqlive: api_keys id 30 (user 164, meta_phone_number_id 65).

## Meta message pricing calculator (2026-12-25)

`/message-calculator` is the authenticated Meta message-cost calculator. Its data lives in
`frontend/src/data/metaPricing.js` and was generated verbatim from Meta's current official
USD rate card and volume-tier workbooks effective **2026-10-01** (47 markets; the generated
file was byte-compared against a regeneration from the live CSV/XLSX downloads). Utility,
authentication, and authentication-international prices use progressive monthly volume tiers
(`frontend/src/utils/metaPricing.js`); marketing/service use list rates. Service messages have
a 1,000 free-message monthly allowance per sending phone number. The WhatsApp recharge CTA
prefills the estimate to company number `201035649873`.

## Company WhatsApp contact number (2026-12-25)

Customer-facing WhatsApp contact links use `+201035649873` (`frontend/src/config/company.js`;
local display `01035649873`). Do not confuse this contact number with the **system sender**:
`system_whatsapp_phone_number=201024520482` remains the admin-owned unofficial sender for OTP/
system traffic until the official-template migration is complete. Fraud-alert delivery now uses
`FraudDetectionService::ADMIN_PHONE = +201035649873`; historical logs, campaign recipient files,
and old engine test fixtures still contain the legacy numbers and are not contact placements.

## Platform system Meta templates (2026-12-25)

Wavixa's official system sender is local phone 67 / Meta phone `1540303275826099`
(`+20 10 35649873`) on local WABA 71 / Meta WABA `915253161578164`. `SystemMetaWhatsAppService`
sends platform-paid system templates with `META_SYSTEM_USER_TOKEN`, deliberately bypassing the
customer wallet debit in `MetaTestMessagingService`. `SystemWhatsAppService` is now official-first:
OTP uses `wavixa_otp_verify` (AUTHENTICATION), empty-balance uses `wavixa_balance_depleted`
(UTILITY), and device-disconnect uses `wavixa_device_disconnected` (UTILITY); the legacy admin
sender remains a controlled fallback while `meta.system_legacy_fallback` is true.

Five UTILITY templates were created on WABA 71 and are pending Meta review:
`wavixa_balance_depleted`, `wavixa_device_disconnected`, `wavixa_security_notice_u`,
`wavixa_delivery_failure_notice_u`, and `wavixa_system_incident_notice_u`. Creating the
AUTHENTICATION template is blocked by Meta error code 10/subcode 2388185 because the Wavixa
business is unverified and still below Meta's authentication-template messaging eligibility gate;
verification alone may not be enough if the WABA remains in the starting tier. The hourly scheduler
runs `php artisan meta-test:sync-system-templates --create`, so creation/status sync retries
automatically after Meta unlocks the category. OTP parameter values are masked in
`meta_test_api_logs` by `MetaTestGraphClient::maskOtpTemplatePayload`.

At the owner's request the obsolete admin-owned test/demo/marketing templates were removed from
the local template list; `wavixa_demo_v1` was also deleted remotely. The other legacy WABAs are
inaccessible because their embedded-signup tokens are expired and the system user lacks asset
permission, so their remote Meta-side deletion requires a fresh authorized Meta connection. Do not
resurface user 17 templates outside WABA 71 unless the owner explicitly reauthorizes those legacy
accounts. Customer/user-164 suqlive templates are unrelated and must not be deleted.

### Temporary suqlive OTP fallback + webhook status dedupe (2026-12-25)

Owner explicitly approved sending platform OTPs temporarily through the already-approved
`otp_verify` AUTHENTICATION template on suqlive WABA 70 / phone 66 (`+20 11 16422782`) until
Wavixa's own WABA 71 becomes eligible for AUTHENTICATION templates. This is controlled by
`META_SYSTEM_OTP_FALLBACK_ENABLED=true`, `META_SYSTEM_OTP_FALLBACK_PHONE=201116422782`, and
`META_SYSTEM_OTP_FALLBACK_TEMPLATE=otp_verify`. `SystemMetaWhatsAppService` still tries Wavixa's
`wavixa_otp_verify` first; once that template exists and is APPROVED it automatically wins over
the suqlive fallback. The template body mentions neither Wavixa nor suqlive; the sender display is
suqlive, per owner instruction. A live test to `+201035649873` was accepted and delivered, and OTP
parameters were masked in API logs.

Isolation guards for this temporary mixing: system rows are `is_hidden=true`, use body prefix
`system-template:`, bypass customer wallet debit, do not fan status events out to API-key outbound
webhooks, and replies to system-template rows are kept out of seller-bot/order automation. Do not
remove these guards while the fallback is active.

Meta webhook dedupe formerly treated every status for the same wamid as duplicate, so `delivered`
after `sent` never processed. `meta_test_events.dedupe_key` now includes the status fingerprint;
synthetic verification passed (`sent` processed, first `delivered` processed, retry `delivered`
duplicate). The test OTP row 6282 was manually corrected to delivered because its real delivered
webhook arrived before the fix.

## Platform-sales «البياع» on Wavixa official number (2026-12-27)

Phone 67 (`+20 10 35649873`, user 17, WABA 71) can run in `bot_mode=platform` via
`seller_bot_settings` (settings row id 3). Platform mode bypasses the store/COD pipeline and sells
Wavixa itself using live `plans` rows plus `seller_bot_knowledge`; never resurrect legacy inactive
plan prices. It must not promise absolute ban protection: the truthful claim is official Meta Cloud
API compliance/reduced risk, never «ضد الحظر 100%».

Production behaviors added after live debugging:

- Incoming images are downloaded through `MetaTestMessagingService::getMediaInfo`, OCR/described by
  Gemini/OpenRouter vision, cached in `raw_payload.image_analysis`, injected into context as
  «صورة/سكرينشوت — وصف/OCR», and batch merging in `ProcessSellerBotMessageJob` performs the same
  analysis. Unsupported platform messages get a clarification prompt rather than silence.
- Every platform turn injects deterministic account lookup from `users.phone_number` using the
  customer's WhatsApp digits: registered yes/no, name, plan/status, onboarding, and connected Meta
  numbers. The prompt must use the registered first name and must not tell an existing user to
  register again; unregistered leads go first to `https://wavixa.net/register`, registered users with
  no number go to `https://wavixa.net/meta/connect`.
- WhatsApp Business coexistence echoes from the official number are human takeover EXCEPT the exact
  automatic greeting «اهلا بك يا فندم اقدر اساعدك ازاي» (normalized). Real owner texts pause the bot
  for `human_pause_minutes`; stealth `..` still parks indefinitely and `...`/resume wakes. A
  last-moment send guard also inspects recent echo rows so an owner typing while the AI is generating
  suppresses the bot's send before it races out. Cloud-API echoes matching an existing outgoing wamid
  are ignored defensively.
- Platform handoffs notify the owner but do NOT auto-silence the bot; only actual owner/Business-app
  typing or explicit stealth markers silence it. If the owner is outside the 24h session window,
  handoff notification falls back to the approved `wavixa_system_incident_notice_u` UTILITY template
  (type «متابعة عميل البياع») rather than being dropped.
- Owner Business-app echoes are merged into seller-bot chronological context as
  `human_or_store` messages (raw_payload.to holds the customer), so the bot can continue from what the
  human already told the customer.

### Embedded Signup v4 compatibility note (2026-12-27)

Meta deprecated Embedded Signup v2/v3 on 2026-10-15; requests are now served as v4 and legacy
`sessionInfoVersion` overrides no longer apply. Wavixa's JS launcher must NOT send
`sessionInfoVersion` in `FB.login` extras — v4 still returns version-3-shaped session info without
that override. Keep `META_SESSION_INFO_VERSION` empty; `featureType: whatsapp_business_app_onboarding`
is still required for the Coexistence launch selector. If a customer screenshots Facebook's
«هذا المحتوى غير متوفر الآن» before any backend connection/log row exists, the failure happened inside
Meta's client-side popup, not in Wavixa's token exchange; check whether they are inside WhatsApp's
in-app browser and whether the Login for Business configuration itself is a current v4/v5 config.

### External-browser escape for Embedded Signup links (2026-12-27)

`frontend/index.html` contains an inline early gate for `/meta/connect` and `/onboard/meta/*` when the
user agent contains `WhatsApp`. It tries Android `intent://` with Chrome, then shows a tappable gate
with a generic Android-browser intent, iOS `googlechromes://`, copy-link fallback, and instructions.
This is necessarily best-effort: WhatsApp/iOS do not provide a standards-compliant way to force every
HTTPS link to open externally; do not remove the fallback UI or pretend the automatic jump is guaranteed.

### `business_management` approval does not mutate existing tokens (2026-12-27)

App Review approval for `business_management` is not retroactive. On 2026-12-27 the existing
`META_SYSTEM_USER_TOKEN` was still a SYSTEM_USER token with only
`whatsapp_business_management` + `whatsapp_business_messaging`; connection 29's token likewise
actually lacked `business_management` although its stored `scopes` copied `config('meta.scopes')`.
`MetaTestConnectionManager::handleEmbeddedSignupCallback` now persists the scopes returned by
`/debug_token` instead of the intended config scopes and logs `meta embedded_signup_scope_missing`
when `business_management` is absent. After approval, the system-user token was regenerated and installed on 2026-12-27; verified actual
scopes are now `business_management`, `whatsapp_business_management`, `whatsapp_business_messaging`,
`public_profile`, non-expiring. Any pre-v4/v5 Login for Business configuration must still be
recreated/updated in the App Dashboard — approval/token regeneration does not change that artifact.

### Credit-line discovery status (2026-12-28)

Wavixa's owning Business Portfolio for WABA `915253161578164` is `WhatsappServer` /
business id `2410408732742480` (discovered through WABA field `owner_business_info`). After the owner
set the system user's Finance Role, `/{business_id}/business_invoices` became accessible (empty data),
so the finance-role update is working. `/{business_id}/extendedcredits` still returns
`Application does not have permission for this action`; this now points to the business not having a
WHATSAPP_BUSINESS extended credit line / credit-sharing entitlement, rather than the basic
`business_management` token scope being missing. Do not assume attaching credit is possible until Meta
grants the line and `META_CREDIT_LINE_ID` can be configured.
