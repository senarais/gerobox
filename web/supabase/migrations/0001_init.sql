-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "DeviceStatus" AS ENUM ('UNPAIRED', 'ACTIVE', 'PAUSED', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "VenueCategory" AS ENUM ('COFFEESHOP', 'WARKOP', 'BARBERSHOP', 'KLINIK', 'OTHER');

-- CreateEnum
CREATE TYPE "SlotTier" AS ENUM ('REGULAR', 'PRIME');

-- CreateEnum
CREATE TYPE "MediaType" AS ENUM ('VIDEO', 'IMAGE');

-- CreateEnum
CREATE TYPE "AdFormat" AS ENUM ('FULLSCREEN', 'LBAR');

-- CreateEnum
CREATE TYPE "CampaignStatus" AS ENUM ('ACTIVE', 'PAUSED', 'ENDED', 'REJECTED');

-- CreateEnum
CREATE TYPE "PlayLogStatus" AS ENUM ('VALID', 'REJECTED');

-- CreateEnum
CREATE TYPE "RejectReason" AS ENUM ('INVALID_SIGNATURE', 'DEVICE_INACTIVE', 'HDMI_DISCONNECTED', 'OUTSIDE_OPERATING_HOURS', 'OUTSIDE_CAMPAIGN_SLOT', 'MEDIA_HASH_MISMATCH', 'INVALID_SEQ_REPLAY', 'RATE_LIMIT_EXCEEDED', 'ANOMALY_BSSID_EDID');

-- CreateTable
CREATE TABLE "devices" (
    "address" VARCHAR(42) NOT NULL,
    "host_address" VARCHAR(42),
    "name" VARCHAR(120) NOT NULL DEFAULT 'Unnamed Venue',
    "category" "VenueCategory" NOT NULL DEFAULT 'COFFEESHOP',
    "location_label" VARCHAR(200) NOT NULL DEFAULT '',
    "timezone" VARCHAR(64) NOT NULL DEFAULT 'Asia/Jakarta',
    "open_hour" INTEGER NOT NULL DEFAULT 9,
    "close_hour" INTEGER NOT NULL DEFAULT 22,
    "prime_hours" INTEGER[] DEFAULT ARRAY[11, 12, 13, 17, 18, 19, 20]::INTEGER[],
    "regular_price" BIGINT NOT NULL DEFAULT 50000,
    "prime_price" BIGINT NOT NULL DEFAULT 100000,
    "max_slots_per_hour" INTEGER NOT NULL DEFAULT 12,
    "edid_hash" VARCHAR(66),
    "edid_label" VARCHAR(120),
    "wifi_bssid_hash" VARCHAR(66),
    "wifi_ssid" VARCHAR(64),
    "last_hdmi_state" BOOLEAN NOT NULL DEFAULT false,
    "last_hpd_raw" VARCHAR(16),
    "app_version" VARCHAR(32),
    "cache_bytes" BIGINT NOT NULL DEFAULT 0,
    "last_seq" BIGINT NOT NULL DEFAULT 0,
    "last_played_at" BIGINT NOT NULL DEFAULT 0,
    "last_heartbeat_at" TIMESTAMP(3),
    "pairing_code" VARCHAR(12),
    "pending_host_address" VARCHAR(42),
    "pairing_signature" VARCHAR(132),
    "pairing_initiated_at" TIMESTAMP(3),
    "registered_onchain" BOOLEAN NOT NULL DEFAULT false,
    "registered_at" TIMESTAMP(3),
    "status" "DeviceStatus" NOT NULL DEFAULT 'UNPAIRED',
    "anomaly_flag" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "devices_pkey" PRIMARY KEY ("address")
);

-- CreateTable
CREATE TABLE "campaigns" (
    "id" BIGINT NOT NULL,
    "advertiser" VARCHAR(42) NOT NULL,
    "title" VARCHAR(120) NOT NULL DEFAULT 'Untitled Campaign',
    "media_cid" VARCHAR(128) NOT NULL,
    "media_url" TEXT NOT NULL,
    "media_hash" VARCHAR(66) NOT NULL,
    "media_type" "MediaType" NOT NULL DEFAULT 'VIDEO',
    "format" "AdFormat" NOT NULL DEFAULT 'FULLSCREEN',
    "duration_sec" INTEGER NOT NULL DEFAULT 15,
    "slot_tier" "SlotTier" NOT NULL DEFAULT 'REGULAR',
    "slot_start_hour" INTEGER NOT NULL,
    "slot_end_hour" INTEGER NOT NULL,
    "slots_per_hour" INTEGER NOT NULL DEFAULT 1,
    "price_per_play" BIGINT NOT NULL,
    "budget" BIGINT NOT NULL,
    "spent_amount" BIGINT NOT NULL DEFAULT 0,
    "ends_at" TIMESTAMP(3) NOT NULL,
    "status" "CampaignStatus" NOT NULL DEFAULT 'ACTIVE',
    "tx_hash" VARCHAR(66),
    "moderation_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaign_devices" (
    "campaign_id" BIGINT NOT NULL,
    "device_address" VARCHAR(42) NOT NULL,
    "first_play_captured" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaign_devices_pkey" PRIMARY KEY ("campaign_id","device_address")
);

-- CreateTable
CREATE TABLE "play_logs" (
    "id" BIGSERIAL NOT NULL,
    "device_address" VARCHAR(42) NOT NULL,
    "campaign_id" BIGINT NOT NULL,
    "seq" BIGINT NOT NULL,
    "played_at" BIGINT NOT NULL,
    "duration_sec" INTEGER NOT NULL,
    "hdmi_connected" BOOLEAN NOT NULL,
    "media_hash" VARCHAR(66) NOT NULL,
    "edid_hash" VARCHAR(66) NOT NULL,
    "wifi_bssid_hash" VARCHAR(66) NOT NULL,
    "screenshot_hash" VARCHAR(66) NOT NULL,
    "screenshot_url" TEXT,
    "signature" VARCHAR(132) NOT NULL,
    "status" "PlayLogStatus" NOT NULL,
    "reject_reason" "RejectReason",
    "settlement_id" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "play_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "screenshots" (
    "id" BIGSERIAL NOT NULL,
    "device_address" VARCHAR(42) NOT NULL,
    "campaign_id" BIGINT NOT NULL,
    "sha256" VARCHAR(66) NOT NULL,
    "nonce" VARCHAR(64),
    "storage_key" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "captured_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "screenshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "settlements" (
    "id" BIGSERIAL NOT NULL,
    "payout_id_onchain" BIGINT NOT NULL,
    "campaign_id" BIGINT NOT NULL,
    "device_address" VARCHAR(42) NOT NULL,
    "host_address" VARCHAR(42) NOT NULL,
    "plays" INTEGER NOT NULL,
    "gross_amount" BIGINT NOT NULL,
    "host_amount" BIGINT NOT NULL,
    "fee_amount" BIGINT NOT NULL,
    "proof_root" VARCHAR(66) NOT NULL,
    "unlock_at" TIMESTAMP(3) NOT NULL,
    "disputed" BOOLEAN NOT NULL DEFAULT false,
    "dispute_evidence_hash" VARCHAR(66),
    "dispute_reason" TEXT,
    "slashed" BOOLEAN NOT NULL DEFAULT false,
    "claimed" BOOLEAN NOT NULL DEFAULT false,
    "claimed_tx_hash" VARCHAR(66),
    "tx_hash" VARCHAR(66) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "settlements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth_nonces" (
    "nonce" VARCHAR(64) NOT NULL,
    "address" VARCHAR(42),
    "expires_at" TIMESTAMP(3) NOT NULL,
    "used" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auth_nonces_pkey" PRIMARY KEY ("nonce")
);

-- CreateTable
CREATE TABLE "sync_cursors" (
    "contract_name" VARCHAR(64) NOT NULL,
    "last_synced_block" BIGINT NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sync_cursors_pkey" PRIMARY KEY ("contract_name")
);

-- CreateIndex
CREATE INDEX "devices_host_address_idx" ON "devices"("host_address");

-- CreateIndex
CREATE INDEX "devices_status_category_idx" ON "devices"("status", "category");

-- CreateIndex
CREATE INDEX "devices_last_heartbeat_at_idx" ON "devices"("last_heartbeat_at");

-- CreateIndex
CREATE INDEX "campaigns_advertiser_status_idx" ON "campaigns"("advertiser", "status");

-- CreateIndex
CREATE INDEX "campaigns_status_ends_at_idx" ON "campaigns"("status", "ends_at");

-- CreateIndex
CREATE INDEX "campaign_devices_device_address_idx" ON "campaign_devices"("device_address");

-- CreateIndex
CREATE INDEX "play_logs_device_address_seq_idx" ON "play_logs"("device_address", "seq");

-- CreateIndex
CREATE INDEX "play_logs_campaign_id_device_address_status_settlement_id_idx" ON "play_logs"("campaign_id", "device_address", "status", "settlement_id");

-- CreateIndex
CREATE INDEX "play_logs_status_created_at_idx" ON "play_logs"("status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "play_logs_played_at_idx" ON "play_logs"("played_at");

-- CreateIndex
CREATE INDEX "screenshots_campaign_id_captured_at_idx" ON "screenshots"("campaign_id", "captured_at" DESC);

-- CreateIndex
CREATE INDEX "screenshots_device_address_sha256_idx" ON "screenshots"("device_address", "sha256");

-- CreateIndex
CREATE UNIQUE INDEX "settlements_payout_id_onchain_key" ON "settlements"("payout_id_onchain");

-- CreateIndex
CREATE INDEX "settlements_host_address_claimed_disputed_idx" ON "settlements"("host_address", "claimed", "disputed");

-- CreateIndex
CREATE INDEX "settlements_campaign_id_created_at_idx" ON "settlements"("campaign_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "auth_nonces_expires_at_idx" ON "auth_nonces"("expires_at");

-- AddForeignKey
ALTER TABLE "campaign_devices" ADD CONSTRAINT "campaign_devices_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_devices" ADD CONSTRAINT "campaign_devices_device_address_fkey" FOREIGN KEY ("device_address") REFERENCES "devices"("address") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "play_logs" ADD CONSTRAINT "play_logs_device_address_fkey" FOREIGN KEY ("device_address") REFERENCES "devices"("address") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "play_logs" ADD CONSTRAINT "play_logs_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "play_logs" ADD CONSTRAINT "play_logs_settlement_id_fkey" FOREIGN KEY ("settlement_id") REFERENCES "settlements"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "screenshots" ADD CONSTRAINT "screenshots_device_address_fkey" FOREIGN KEY ("device_address") REFERENCES "devices"("address") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "screenshots" ADD CONSTRAINT "screenshots_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_device_address_fkey" FOREIGN KEY ("device_address") REFERENCES "devices"("address") ON DELETE RESTRICT ON UPDATE CASCADE;

