import Stripe from 'stripe'
import logger from '../../common/logger'
import prisma from '../../common/prisma'

// Stripe sends either the id or the expanded object
function paymentIntentIdOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null
  return typeof value === 'string' ? value : value.id
}

// A refund was made (usually by an admin in the Stripe Dashboard)
async function handleChargeRefunded(charge: Stripe.Charge) {
  const paymentIntentId = paymentIntentIdOf(charge.payment_intent)
  if (!paymentIntentId) {
    logger.warn({ chargeId: charge.id }, 'Refunded charge has no payment intent, ignoring')
    return
  }

  // The stock is NOT restored: a refund does not mean the item came back
  const fullyRefunded = charge.refunded === true
  const { count } = fullyRefunded
    ? await prisma.order.updateMany({
        where: { stripePaymentIntentId: paymentIntentId, status: { not: 'REFUNDED' } },
        data: { status: 'REFUNDED' },
      })
    : // Partial refund: the order stays as it is, an admin has to check it
      await prisma.order.updateMany({
        where: { stripePaymentIntentId: paymentIntentId },
        data: { needsReview: true },
      })

  logger.info(
    { paymentIntentId, count, refund: fullyRefunded ? 'full' : 'partial' },
    fullyRefunded ? 'Order marked as refunded' : 'Partial refund, order flagged for review',
  )
}

// A payment attempt failed (e.g. the card was declined)
async function handlePaymentFailed(paymentIntent: Stripe.PaymentIntent) {
  logger.warn(
    {
      paymentIntentId: paymentIntent.id,
      code: paymentIntent.last_payment_error?.code,
      declineCode: paymentIntent.last_payment_error?.decline_code,
    },
    'Payment failed',
  )
  // Logged only: a failed attempt creates no order, and the customer can try again in the same checkout.
  // Possible next step: show failed payments in the admin dashboard.
}

// The customer disputed a payment with their bank (chargeback)
async function handleDisputeCreated(dispute: Stripe.Dispute) {
  const paymentIntentId = paymentIntentIdOf(dispute.payment_intent)

  const { count } = paymentIntentId
    ? await prisma.order.updateMany({
        where: { stripePaymentIntentId: paymentIntentId },
        data: { needsReview: true },
      })
    : { count: 0 }

  logger.warn(
    {
      disputeId: dispute.id,
      chargeId: dispute.charge,
      paymentIntentId,
      count,
      amount: dispute.amount,
      currency: dispute.currency,
      reason: dispute.reason,
      evidenceDueBy: dispute.evidence_details?.due_by,
    },
    'Dispute opened, order flagged for review',
  )
  // The admin sees the order in the needs-review list in ecom-app.
  // Possible next step: email the admin right away, as evidence must be submitted before evidenceDueBy.
}

export default {
  handleChargeRefunded,
  handlePaymentFailed,
  handleDisputeCreated,
}
