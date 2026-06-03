CREATE INDEX CONCURRENTLY IF NOT EXISTS "Payment_studioId_currency_createdAt_idx"
  ON "Payment" ("studioId", "currency", "createdAt");

CREATE INDEX CONCURRENTLY IF NOT EXISTS "Payment_studioId_status_createdAt_idx"
  ON "Payment" ("studioId", "status", "createdAt");

CREATE INDEX CONCURRENTLY IF NOT EXISTS "MerchOrder_storeId_paymentStatus_paidAt_idx"
  ON "MerchOrder" ("storeId", "paymentStatus", "paidAt");

CREATE INDEX CONCURRENTLY IF NOT EXISTS "MerchOrder_storeId_paymentStatus_createdAt_idx"
  ON "MerchOrder" ("storeId", "paymentStatus", "createdAt");
