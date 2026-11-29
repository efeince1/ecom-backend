import Stripe from 'stripe'
import logger from '../../common/logger'
import stripe from '../../common/stripe'

/**
 * Fulfills a paid Checkout Session (Stripe's "fulfill_checkout" pattern).
 * Called from the webhook now; later also from the success page.
 * Must be safe to call more than once for the same session: Stripe can send an event twice.
 */
async function fulfillCheckout(sessionId: string) {
  // TODO (DB): stop here if an order with this stripeSessionId already exists (idempotency)

  // The webhook payload doesn't include the line items, so we retrieve the session with them
  const session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ['line_items'] })

  if (session.payment_status === 'unpaid') {
    logger.info({ sessionId }, 'Checkout session is not paid yet, nothing to fulfill')
    return
  }

  const items =
    session.line_items?.data.map((item) => ({
      priceId: item.price?.id,
      quantity: item.quantity,
    })) ?? []

  logger.info(
    {
      sessionId,
      userId: session.metadata?.auth0UserId,
      amountTotal: session.amount_total,
      currency: session.currency,
      items,
    },
    'Fulfilling order (placeholder)',
  )

  // TODO (DB): create the order with a unique stripeSessionId
  // TODO (DB): decrease the stock of each product (find it by stripePriceId)
  // TODO (email): send an order confirmation to session.customer_details?.email
}

async function handleCheckoutCompleted(session: Stripe.Checkout.Session) {
  // Card payments are 'paid' here; delayed methods stay 'unpaid' until async_payment_succeeded
  await fulfillCheckout(session.id)
}

async function handleAsyncPaymentSucceeded(session: Stripe.Checkout.Session) {
  await fulfillCheckout(session.id)
}

async function handleAsyncPaymentFailed(session: Stripe.Checkout.Session) {
  logger.warn({ sessionId: session.id, userId: session.metadata?.auth0UserId }, 'Delayed payment failed (placeholder)')
  // TODO (email): tell the customer that the payment failed and how to try again
}

async function handleCheckoutExpired(session: Stripe.Checkout.Session) {
  logger.info(
    { sessionId: session.id, userId: session.metadata?.auth0UserId },
    'Checkout session expired without payment (placeholder)',
  )
  // TODO (admin): count abandoned checkouts; release stock if we reserve it at checkout
}

export default {
  fulfillCheckout,
  handleCheckoutCompleted,
  handleAsyncPaymentSucceeded,
  handleAsyncPaymentFailed,
  handleCheckoutExpired,
}
