import { Currency, Order, OrderStatus, Prisma } from '@prisma/client'
import Stripe from 'stripe'
import logger from '../../common/logger'
import prisma from '../../common/prisma'
import stripe from '../../common/stripe'
import orderConfirmationService from '../email/order-confirmation'

// Order items keep a productId even when the product no longer exists: this placeholder marks them
export const UNKNOWN_PRODUCT_ID = '000000000000000000000000'

type OrderItemData = Prisma.OrderItemCreateInput

/**
 * Decreases the stock of every known product in the order.
 * Returns true if any stock went below zero (the order then needs a review).
 * Runs inside the caller's transaction.
 */
export async function decrementStock(tx: Prisma.TransactionClient, items: OrderItemData[]) {
  let belowZero = false

  for (const item of items) {
    if (item.productId === UNKNOWN_PRODUCT_ID) continue

    const product = await tx.product.update({
      where: { id: item.productId },
      data: { stock: { decrement: item.quantity } },
      select: { stock: true },
    })
    if (product.stock < 0) belowZero = true
  }

  return belowZero
}

function toCurrency(currency: string | null): Currency {
  const upper = currency?.toUpperCase()
  if (!upper || !(Object.values(Currency) as string[]).includes(upper)) {
    throw new Error(`Unsupported currency: ${currency}`)
  }
  return upper as Currency
}

/**
 * For a repeated event: sends the confirmation email if an earlier attempt failed.
 * Never throws: the order is already saved, so the webhook must still succeed.
 */
async function retryOrderConfirmation(sessionId: string) {
  try {
    const order = await prisma.order.findUnique({ where: { stripeSessionId: sessionId }, select: { id: true } })
    if (order) await orderConfirmationService.sendOrderConfirmation(order.id)
  } catch {
    logger.warn({ sessionId }, 'Could not load the order to retry its confirmation email')
  }
}

/**
 * Fulfills a Checkout Session (Stripe's "fulfill_checkout" pattern): saves the order and, once paid,
 * decreases the stock. Called from the webhook now; later also from the success page.
 * Must be safe to call more than once for the same session: Stripe can send an event twice.
 */
async function fulfillCheckout(sessionId: string) {
  // The webhook payload doesn't include the line items, so we retrieve the session with them
  const session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ['line_items'] })

  const auth0UserId = session.metadata?.auth0UserId
  if (!auth0UserId) {
    logger.warn({ sessionId }, 'Checkout session was not created by MiniCommerce, ignoring')
    return
  }

  const lineItems = session.line_items?.data ?? []

  // Match by Stripe product id, not price id: editing a product's price in the admin creates a new price
  const stripeProductIdOf = (item: Stripe.LineItem) =>
    typeof item.price?.product === 'string' ? item.price.product : item.price?.product?.id

  const stripeProductIds = lineItems.map(stripeProductIdOf).filter((id): id is string => Boolean(id))
  const products = await prisma.product.findMany({
    where: { stripeProductId: { in: stripeProductIds } },
    select: { id: true, name: true, imageUrls: true, stripeProductId: true },
  })

  let needsReview = false

  // Snapshot of each line at purchase time
  const items: OrderItemData[] = lineItems.map((item) => {
    const stripeProductId = stripeProductIdOf(item)
    const product = products.find((p) => p.stripeProductId === stripeProductId)
    const quantity = item.quantity ?? 1
    const priceCents = item.price?.unit_amount ?? Math.round(item.amount_total / quantity)

    if (!product) {
      // The product was deleted meanwhile: keep the line, an admin has to check the order
      needsReview = true
      logger.warn({ sessionId, stripeProductId }, 'Line item matches no product, order needs review')
      return { productId: UNKNOWN_PRODUCT_ID, name: item.description, imageUrl: null, priceCents, quantity }
    }

    return { productId: product.id, name: product.name, imageUrl: product.imageUrls[0] ?? null, priceCents, quantity }
  })

  const paymentIntent = session.payment_intent
  const shipping = session.collected_information?.shipping_details
  const status: OrderStatus =
    session.payment_status === 'paid' || session.payment_status === 'no_payment_required' ? 'PAID' : 'PENDING'

  const data: Prisma.OrderCreateInput = {
    stripeSessionId: session.id,
    stripePaymentIntentId: typeof paymentIntent === 'string' ? paymentIntent : paymentIntent?.id ?? null,
    auth0UserId,
    customerEmail: session.customer_details?.email ?? session.customer_email ?? '',
    items,
    amountTotal: session.amount_total ?? 0,
    currency: toCurrency(session.currency),
    status,
    shippingName: shipping?.name ?? null,
    shippingAddress: shipping
      ? {
          line1: shipping.address.line1 ?? '',
          line2: shipping.address.line2 ?? null,
          city: shipping.address.city ?? '',
          postalCode: shipping.address.postal_code ?? '',
          country: shipping.address.country ?? '',
        }
      : null,
    needsReview,
  }

  let order: Order
  try {
    order = await prisma.$transaction(async (tx) => {
      const created = await tx.order.create({ data })

      // Delayed payments decrease the stock later, when the payment succeeds
      if (status === 'PAID' && (await decrementStock(tx, items))) {
        return tx.order.update({ where: { id: created.id }, data: { needsReview: true } })
      }
      return created
    })
  } catch (error) {
    // Unique stripeSessionId: the order was already saved by an earlier delivery of this event
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      logger.info({ sessionId }, 'Order already exists, skipping')
      await retryOrderConfirmation(sessionId)
      return
    }
    throw error
  }

  logger.info(
    {
      orderId: order.id,
      sessionId,
      items: items.length,
      amountTotal: order.amountTotal,
      status: order.status,
      needsReview: order.needsReview,
    },
    'Order created',
  )

  // After the commit: a network request must not hold the transaction open
  if (status === 'PAID') await orderConfirmationService.sendOrderConfirmation(order.id)
}

async function handleCheckoutCompleted(session: Stripe.Checkout.Session) {
  // Card payments are 'paid' here; delayed methods stay 'unpaid' until async_payment_succeeded
  await fulfillCheckout(session.id)
}

async function handleAsyncPaymentSucceeded(session: Stripe.Checkout.Session) {
  const sessionId = session.id

  const result = await prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { stripeSessionId: sessionId },
      select: { id: true, status: true, items: true },
    })
    // Events can arrive out of order: the order is created below, outside this transaction
    if (!order) return 'missing' as const

    // Only a PENDING order becomes PAID: a repeated event changes nothing
    const { count } = await tx.order.updateMany({
      where: { id: order.id, status: 'PENDING' },
      data: { status: 'PAID' },
    })
    if (count === 0) return 'unchanged' as const

    // The stock is decreased now that the payment went through (placeholder items are skipped)
    const needsReview = await decrementStock(tx, order.items)
    if (needsReview) {
      await tx.order.update({ where: { id: order.id }, data: { needsReview: true } })
    }
    return { orderId: order.id, needsReview }
  })

  if (result === 'missing') {
    // The session is paid now, so the order is created as PAID and the stock is decreased
    await fulfillCheckout(sessionId)
  } else if (result === 'unchanged') {
    logger.info({ sessionId }, 'Order is not pending anymore, skipping')
  } else {
    logger.info({ orderId: result.orderId, sessionId, needsReview: result.needsReview }, 'Delayed payment confirmed')
    await orderConfirmationService.sendOrderConfirmation(result.orderId)
  }
}

async function handleAsyncPaymentFailed(session: Stripe.Checkout.Session) {
  const sessionId = session.id

  // No stock change: the stock is only decreased once an order is PAID
  const { count } = await prisma.order.updateMany({
    where: { stripeSessionId: sessionId, status: 'PENDING' },
    data: { status: 'CANCELLED' },
  })

  if (count === 1) {
    logger.info({ sessionId }, 'Order cancelled after a failed delayed payment')
  } else {
    logger.info({ sessionId }, 'Delayed payment failed, no pending order to cancel')
  }
  // Possible next step: email the customer that the payment failed and how to try again
}

async function handleCheckoutExpired(session: Stripe.Checkout.Session) {
  logger.info(
    { sessionId: session.id, userId: session.metadata?.auth0UserId },
    'Checkout session expired without payment',
  )
  // Not implemented on purpose: stock is not reserved at checkout, so an expired session has nothing to release.
  // Possible next step: count abandoned checkouts for the admin.
}

export default {
  fulfillCheckout,
  handleCheckoutCompleted,
  handleAsyncPaymentSucceeded,
  handleAsyncPaymentFailed,
  handleCheckoutExpired,
}
