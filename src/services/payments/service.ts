import Stripe from 'stripe'
import logger from '../../common/logger'

// A refund was made (usually by an admin in the Stripe Dashboard)
async function handleChargeRefunded(charge: Stripe.Charge) {
  logger.info(
    {
      chargeId: charge.id,
      paymentIntentId: charge.payment_intent,
      amountRefunded: charge.amount_refunded,
      currency: charge.currency,
      fullyRefunded: charge.refunded,
    },
    'Charge refunded (placeholder)',
  )
  // TODO (DB): mark the order as (partially) refunded and put the items back in stock
}

// A payment attempt failed (e.g. the card was declined)
async function handlePaymentFailed(paymentIntent: Stripe.PaymentIntent) {
  logger.warn(
    {
      paymentIntentId: paymentIntent.id,
      code: paymentIntent.last_payment_error?.code,
      declineCode: paymentIntent.last_payment_error?.decline_code,
    },
    'Payment failed (placeholder)',
  )
  // TODO (admin): show failed payments in the admin dashboard
}

// The customer disputed a payment with their bank (chargeback)
async function handleDisputeCreated(dispute: Stripe.Dispute) {
  logger.warn(
    {
      disputeId: dispute.id,
      chargeId: dispute.charge,
      amount: dispute.amount,
      currency: dispute.currency,
      reason: dispute.reason,
      evidenceDueBy: dispute.evidence_details?.due_by,
    },
    'Dispute opened (placeholder)',
  )
  // TODO (email): alert the admin right away: evidence must be submitted before evidenceDueBy
}

export default {
  handleChargeRefunded,
  handlePaymentFailed,
  handleDisputeCreated,
}
