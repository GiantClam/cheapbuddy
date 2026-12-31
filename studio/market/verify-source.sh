#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/env.sh"
bash "$HERE/db.sh"
python3 "$HERE/prepare.py" original
cd "$MKT/original"
go test -count=1 -v -run '^Test(ParseSkillUSDPrice|RecommendSkillTopUp|IsEligibleWebV2PackOrder)$' ./internal/creditwallet | tee "$EVIDENCE/wallet-source.log"
go test -count=1 -v -run '^Test(Migration000167DownAndUpReversibility|ApproachBEligibleLotsAndExpiringSubscriptionFirst|SecurityGuardsValidationSelfReviewSelfBuyAndTierGate|CrossLotStripeRefundReconciliationAndExpiredSubAntiLaundering|FiveBucketLedgerMaturityDisputeFourEyesPayoutAndStudioBridge|AliyunContentSafetyModerationAndNativeFlutterIsolation)$' ./internal/handler | tee "$EVIDENCE/market-source.log"
test "$(grep -c '^--- PASS:' "$EVIDENCE/market-source.log")" = 6
