import { check } from './account.mjs'

// Pass a parameterized read-only query function scoped to the pre-existing
// Relay table. No connection URL or payment-system credential is needed here.
const select = `SELECT request_id, cheapbuddy_user_id, api_key_id, model, idempotency_key,
  reservation_id, reservation_amount, billing_status, final_quota, native_task_id, ledger_transaction_id
  FROM cheapbuddy_integration.media_requests
  WHERE request_id=$1 AND cheapbuddy_user_id=$2 AND api_key_id=$3
    AND model=$4 AND idempotency_key=$5`

export function relayReceiptReader(query) {
  return async ({requestId,userId,keyId,model,idempotencyKey,quota}) => {
    const {rows} = await query(select,[requestId,userId,keyId,model,idempotencyKey])
    if (!rows.length) return
    const row = rows[0]
    check(rows.length===1 && row.request_id===requestId && Number(row.cheapbuddy_user_id)===userId &&
      Number(row.api_key_id)===keyId && row.model===model && row.idempotency_key===idempotencyKey &&
      row.reservation_id===requestId && row.reservation_amount!=null && Number(row.reservation_amount)===quota,502,'INVALID_RECEIPT')
    const status = row.billing_status
    const finalQuota = status==='released' ? 0 : row.final_quota==null && quota>0 ? null : Number(row.final_quota)
    check(status!=='settled'||Number.isSafeInteger(finalQuota) && finalQuota>=0 && finalQuota<=quota,502,'INVALID_RECEIPT')
    return {userId,keyId,requestId,status,finalQuota,upstream:row.native_task_id || undefined,
      reservationId:row.reservation_id,transactionId:row.ledger_transaction_id || undefined}
  }
}
