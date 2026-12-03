-- Crypto payments for property: the seller's payout choice and the buyer's payment requests.
CREATE TYPE "CryptoPayoutMode" AS ENUM ('WALLET', 'LOCAL_CURRENCY');
CREATE TYPE "CryptoPaymentStatus" AS ENUM ('AWAITING', 'CONFIRMING', 'PAID', 'UNDERPAID', 'EXPIRED', 'FAILED', 'REFUNDED', 'CANCELLED');

CREATE TABLE "crypto_payout_setups" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "mode" "CryptoPayoutMode" NOT NULL DEFAULT 'WALLET',
    "wallets" JSONB NOT NULL DEFAULT '[]',
    "partner_customer_id" TEXT NOT NULL DEFAULT '',
    "partner_status" TEXT NOT NULL DEFAULT '',
    "partner_recipient_id" TEXT NOT NULL DEFAULT '',
    "payout_currency" TEXT NOT NULL DEFAULT '',
    "bank_label" TEXT NOT NULL DEFAULT '',
    "updated_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "crypto_payout_setups_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "crypto_payout_setups_company_id_key" ON "crypto_payout_setups"("company_id");

CREATE TABLE "crypto_payments" (
    "id" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "deal_id" TEXT NOT NULL,
    "kind" "DealPaymentKind" NOT NULL,
    "token_hash" TEXT NOT NULL,
    "mode" "CryptoPayoutMode" NOT NULL,
    "asset" TEXT NOT NULL,
    "network" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "memo" TEXT NOT NULL DEFAULT '',
    "amount_base" TEXT NOT NULL,
    "amount_text" TEXT NOT NULL,
    "received_base" TEXT NOT NULL DEFAULT '0',
    "fiat_minor" BIGINT NOT NULL,
    "fiat_currency" TEXT NOT NULL,
    "rate" TEXT NOT NULL DEFAULT '',
    "expires_at" TIMESTAMP(3) NOT NULL,
    "status" "CryptoPaymentStatus" NOT NULL DEFAULT 'AWAITING',
    "tx_hash" TEXT,
    "confirmations" INTEGER NOT NULL DEFAULT 0,
    "start_block" BIGINT,
    "partner_ref" TEXT NOT NULL DEFAULT '',
    "partner_status" TEXT NOT NULL DEFAULT '',
    "payout_note" TEXT NOT NULL DEFAULT '',
    "deal_payment_id" TEXT,
    "commission_bps" INTEGER NOT NULL DEFAULT 0,
    "commission_minor" BIGINT NOT NULL DEFAULT 0,
    "commission_invoice_id" TEXT,
    "buyer_name" TEXT NOT NULL DEFAULT '',
    "buyer_email" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "created_by_id" TEXT NOT NULL,
    "paid_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "crypto_payments_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "crypto_payments_ref_key" ON "crypto_payments"("ref");
CREATE UNIQUE INDEX "crypto_payments_token_hash_key" ON "crypto_payments"("token_hash");
CREATE UNIQUE INDEX "crypto_payments_deal_payment_id_key" ON "crypto_payments"("deal_payment_id");
CREATE UNIQUE INDEX "crypto_payments_network_tx_hash_key" ON "crypto_payments"("network", "tx_hash");
CREATE INDEX "crypto_payments_company_id_status_idx" ON "crypto_payments"("company_id", "status");
CREATE INDEX "crypto_payments_deal_id_idx" ON "crypto_payments"("deal_id");
CREATE INDEX "crypto_payments_status_expires_at_idx" ON "crypto_payments"("status", "expires_at");

-- Shapes the database itself insists on: whole-number amounts, known coins and networks, a positive price.
ALTER TABLE "crypto_payments" ADD CONSTRAINT crypto_payments_amounts CHECK (amount_base ~ '^[1-9][0-9]{0,40}$' AND received_base ~ '^[0-9]{1,41}$' AND fiat_minor > 0 AND confirmations >= 0 AND commission_bps BETWEEN 0 AND 5000 AND commission_minor >= 0);
ALTER TABLE "crypto_payments" ADD CONSTRAINT crypto_payments_coin CHECK (asset IN ('USDT', 'USDC', 'BTC') AND network IN ('TRX', 'ETH', 'BSC', 'BASE', 'BTC'));
ALTER TABLE "crypto_payments" ADD CONSTRAINT crypto_payments_paid_has_time CHECK (status NOT IN ('PAID', 'UNDERPAID') OR paid_at IS NOT NULL);
ALTER TABLE "crypto_payout_setups" ADD CONSTRAINT crypto_payout_setups_wallets_array CHECK (jsonb_typeof(wallets) = 'array');

-- Each company sees only its own; the payment engine (platform context) reads across companies to check the blockchain and
-- the partner's messages, and to open a payment from its private link.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['crypto_payout_setups','crypto_payments']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I FOR ALL
                      USING (company_id = app_current_company())
                      WITH CHECK (company_id = app_current_company())', t);
    EXECUTE format('CREATE POLICY admin_all ON %I FOR ALL USING (app_platform_admin()) WITH CHECK (app_platform_admin())', t);
  END LOOP;
END $$;
