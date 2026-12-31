<?php

use App\Modules\MetaTest\Controllers\MetaTestAccountController;
use App\Modules\MetaTest\Controllers\MetaTestCampaignController;
use App\Modules\MetaTest\Controllers\MetaTestChatController;
use App\Modules\MetaTest\Controllers\MetaTestConnectController;
use App\Modules\MetaTest\Controllers\MetaTestPartnerController;
use App\Modules\MetaTest\Controllers\MetaTestDashboardController;
use App\Modules\MetaTest\Controllers\MetaTestLogController;
use App\Modules\MetaTest\Controllers\MetaTestMessageController;
use App\Modules\MetaTest\Controllers\MetaTestPhoneNumberController;
use App\Modules\MetaTest\Controllers\MetaTestReportController;
use App\Modules\MetaTest\Controllers\MetaTestSellerBotController;
use App\Modules\MetaTest\Controllers\MetaTestSetupController;
use App\Modules\MetaTest\Controllers\MetaTestStatusController;
use App\Modules\MetaTest\Controllers\MetaTestTemplateController;
use App\Modules\MetaTest\Controllers\MetaTestWebhookController;
use Illuminate\Support\Facades\Route;

/*
|--------------------------------------------------------------------------
| Meta Official / Tech Provider Test Routes
|--------------------------------------------------------------------------
|
| These routes are completely isolated from the main Wavixa production API.
| They are only loaded when the 'meta.enabled' config is true.
|
| Webhook routes are public; all other routes require authentication.
*/

// Public routes used by Meta during OAuth and webhooks
Route::middleware(['api', 'meta-test'])
    ->group(function () {
        Route::get('/meta-test/callback', [MetaTestConnectController::class, 'callback']);
        Route::get('/meta-test/webhook', [MetaTestWebhookController::class, 'verify']);
        Route::post('/meta-test/webhook', [MetaTestWebhookController::class, 'receive']);
    });

// Authenticated Meta Test API routes
Route::middleware(['meta-test', 'auth:sanctum', 'platform-access'])
    ->prefix('meta-test')
    ->group(function () {
        // Dashboard & setup
        Route::get('/dashboard', [MetaTestDashboardController::class, 'index']);
        Route::get('/dashboard-overview', [MetaTestDashboardController::class, 'overview']);
        Route::get('/setup', [MetaTestSetupController::class, 'index']);
        Route::get('/status', [MetaTestStatusController::class, 'index']);
        Route::get('/report', [MetaTestReportController::class, 'index']);

        // Connection / Embedded Signup
        Route::get('/connect', [MetaTestConnectController::class, 'authUrl']);
        Route::post('/connect/start', [MetaTestConnectController::class, 'startConnect']);
        Route::post('/signup-attempts/start', [MetaTestConnectController::class, 'startSignupAttempt'])
            ->middleware('throttle:20,1');
        Route::post('/signup-attempts/event', [MetaTestConnectController::class, 'recordSignupAttemptEvent'])
            ->middleware('throttle:30,1');
        Route::post('/disconnect', [MetaTestConnectController::class, 'disconnect']);

        // JavaScript SDK Embedded Signup (supports WhatsApp Business App
        // onboarding / Coexistence). The callback accepts the exchangeable
        // code produced by FB.login — never any secret.
        Route::get('/embedded-signup/config', [MetaTestConnectController::class, 'embeddedSignupConfig']);
        Route::post('/embedded-signup/callback', [MetaTestConnectController::class, 'embeddedSignupCallback'])
            ->middleware('throttle:10,1');

        // Accounts / WABA
        Route::get('/accounts', [MetaTestAccountController::class, 'index']);
        Route::post('/accounts/sync', [MetaTestAccountController::class, 'sync']);

        // Phone numbers
        Route::get('/phone-numbers', [MetaTestPhoneNumberController::class, 'index']);
        Route::post('/phone-numbers/sync', [MetaTestPhoneNumberController::class, 'sync']);
        Route::post('/phone-numbers', [MetaTestPhoneNumberController::class, 'store']);
        Route::post('/phone-numbers/{id}/send-code', [MetaTestPhoneNumberController::class, 'sendCode']);
        Route::post('/phone-numbers/{id}/verify', [MetaTestPhoneNumberController::class, 'verify']);
        Route::post('/phone-numbers/{id}/register', [MetaTestPhoneNumberController::class, 'register']);
        Route::delete('/phone-numbers/{id}', [MetaTestPhoneNumberController::class, 'destroy']);

        // Templates
        Route::get('/chats', [MetaTestChatController::class, 'index']);
        Route::get('/chats/messages', [MetaTestChatController::class, 'messages']);
        Route::post('/chats/send', [MetaTestChatController::class, 'send']);
        Route::post('/chats/send-media', [MetaTestChatController::class, 'sendMedia']);
        Route::post('/chats/react', [MetaTestChatController::class, 'react']);
        Route::post('/chats/forward', [MetaTestChatController::class, 'forward']);
        Route::post('/chats/hide', [MetaTestChatController::class, 'hide']);
        Route::post('/chats/typing', [MetaTestChatController::class, 'typing']);
        Route::post('/chats/name', [MetaTestChatController::class, 'setName']);
        Route::get('/chats/media/{id}', [MetaTestChatController::class, 'media']);

        Route::get('/templates', [MetaTestTemplateController::class, 'index']);
        Route::post('/templates/sync', [MetaTestTemplateController::class, 'sync']);
        Route::post('/templates', [MetaTestTemplateController::class, 'store']);
        Route::delete('/templates/{id}', [MetaTestTemplateController::class, 'destroy']);

        // Bulk campaigns
        Route::prefix('campaigns')->group(function () {
            Route::get('/', [MetaTestCampaignController::class, 'index']);
            Route::get('/stats', [MetaTestCampaignController::class, 'stats']);
            Route::post('/', [MetaTestCampaignController::class, 'store']);
            Route::post('/validate-recipients', [MetaTestCampaignController::class, 'validateRecipients']);
            Route::get('/{id}', [MetaTestCampaignController::class, 'show']);
            Route::put('/{id}', [MetaTestCampaignController::class, 'update']);
            Route::delete('/{id}', [MetaTestCampaignController::class, 'destroy']);
            Route::post('/{id}/recipients', [MetaTestCampaignController::class, 'saveRecipients']);
            Route::get('/{id}/recipients', [MetaTestCampaignController::class, 'recipients']);
            Route::post('/{id}/launch', [MetaTestCampaignController::class, 'launch']);
            Route::post('/{id}/pause', [MetaTestCampaignController::class, 'pause']);
        });

        // Partner onboarding — sessions minted by this user's API keys
        Route::get('/partner-onboarding/sessions', [MetaTestPartnerController::class, 'sessions']);
        Route::post('/partner-onboarding/sync-spends', [MetaTestPartnerController::class, 'syncSpends']);

        // Messages / inbox
        Route::get('/messages', [MetaTestMessageController::class, 'index']);
        Route::get('/messages/conversation/{phone}', [MetaTestMessageController::class, 'conversation']);
        Route::post('/messages/send', [MetaTestMessageController::class, 'send']);
        Route::post('/messages/{id}/reply', [MetaTestMessageController::class, 'reply']);

        // Logs
        Route::get('/logs', [MetaTestLogController::class, 'index']);

        // «البياع» seller bot dashboard
        Route::prefix('seller-bot')->group(function () {
            Route::get('/overview', [MetaTestSellerBotController::class, 'overview']);
            Route::put('/settings', [MetaTestSellerBotController::class, 'updateSettings']);
            Route::get('/conversations', [MetaTestSellerBotController::class, 'conversations']);
            Route::get('/conversations/{id}/messages', [MetaTestSellerBotController::class, 'conversationMessages']);
            Route::post('/conversations/{id}/pause', [MetaTestSellerBotController::class, 'pauseConversation']);
            Route::post('/conversations/{id}/resume', [MetaTestSellerBotController::class, 'resumeConversation']);
            Route::get('/orders', [MetaTestSellerBotController::class, 'orders']);
            Route::get('/products', [MetaTestSellerBotController::class, 'products']);
            Route::post('/products/sync', [MetaTestSellerBotController::class, 'syncProducts']);
            Route::get('/knowledge', [MetaTestSellerBotController::class, 'knowledge']);
            Route::post('/knowledge', [MetaTestSellerBotController::class, 'storeKnowledge']);
            Route::put('/knowledge/{id}', [MetaTestSellerBotController::class, 'updateKnowledge']);
            Route::delete('/knowledge/{id}', [MetaTestSellerBotController::class, 'destroyKnowledge']);
            Route::get('/coach', [MetaTestSellerBotController::class, 'coach']);
            Route::get('/logs', [MetaTestSellerBotController::class, 'logs']);
            Route::get('/order-confirmations', [MetaTestSellerBotController::class, 'orderConfirmations']);
        });
    });
