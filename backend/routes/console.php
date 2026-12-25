<?php

use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Schedule;

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

Schedule::command('backup:database')->dailyAt('02:00');

// Safety net: keep whatsapp_sessions in sync with the node service so OTP
// messages are never routed to a device that is no longer connected.
Schedule::command('whatsapp:sync-sessions')->everyMinute()->withoutOverlapping();

// Media rows that only carry CDN coords (media_meta) heal through the engine
// in the background — without this they sit as blank bubbles until a lucky
// lazy view. The command bounds each pass; the job caps retries per row.
Schedule::command('crm:resolve-pending-media')->everyMinute()->withoutOverlapping();

// «البياع» seller bot (Meta Cloud API path): keep the local catalog mirror
// warm so the bot always knows the store's real product names/prices.
Schedule::command('seller-bot:sync-catalog')->everyFifteenMinutes()->withoutOverlapping();

// Meta WABA billing: refresh payment-method state + monthly spend so the
// admin credit limits on /admin/meta-wabas stay near-real-time.
Schedule::command('meta-test:sync-waba-billing')->hourly()->withoutOverlapping();

// Platform system templates: keep approval statuses synced and retry the OTP
// authentication template after Meta business/display-name verification is completed.
Schedule::command('meta-test:sync-system-templates --create')->hourly()->withoutOverlapping();

// Email users once when an API key is ~3 days from expiring.
Schedule::command('api-keys:warn-expiring')->dailyAt('09:00');
