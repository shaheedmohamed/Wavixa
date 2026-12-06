<?php

namespace App\Modules\MetaTest\Services\SellerBot;

use App\Modules\MetaTest\Models\SellerBotSetting;

class SellerStoreClientFactory
{
    /** @var array<int, SellerStoreClient> */
    private array $clients = [];

    public function for(SellerBotSetting $settings): SellerStoreClient
    {
        return $this->clients[$settings->id] ??= new SellerStoreClient($settings);
    }
}
