import config from '../../common/config'
import logger from '../../common/logger'
import prisma from '../../common/prisma'
import emailService from './service'
import { buildOrderConfirmationEmail } from './templates/order-confirmation'

// Error messages can contain personal data (e.g. an email address), so only the name is logged
function errorNameOf(error: unknown) {
  return error instanceof Error ? error.name : 'UnknownError'
}

/**
 * Claims the email by filling confirmationEmailSentAt. Returns false if the order is not paid, or if the
 * email was already sent or is being sent by another request: only one request can fill the empty field.
 */
async function claimEmail(orderId: string, claimedAt: Date) {
  const { count } = await prisma.order.updateMany({
    where: {
      id: orderId,
      status: { in: ['PAID', 'SHIPPED', 'DELIVERED'] },
      // In MongoDB, null does not match a field that was never written (new orders): isSet does.
      // null is the value after a released claim
      OR: [{ confirmationEmailSentAt: null }, { confirmationEmailSentAt: { isSet: false } }],
    },
    data: { confirmationEmailSentAt: claimedAt },
  })
  return count === 1
}

// Empties the field again, so a later event can retry. Only our own claim, never another request's
async function releaseEmail(orderId: string, claimedAt: Date) {
  await prisma.order.updateMany({
    where: { id: orderId, confirmationEmailSentAt: claimedAt },
    data: { confirmationEmailSentAt: null },
  })
}

// Returns why the email was not sent, or null when it was sent
async function deliverEmail(orderId: string): Promise<string | null> {
  try {
    const order = await prisma.order.findUniqueOrThrow({
      where: { id: orderId },
      select: {
        id: true,
        createdAt: true,
        customerEmail: true,
        amountTotal: true,
        currency: true,
        shippingName: true,
        shippingAddress: true,
        items: true,
      },
    })

    const result = await emailService.sendEmail({
      to: order.customerEmail,
      ...buildOrderConfirmationEmail(order, config.email.appBaseUrl),
      idempotencyKey: `order-confirmation/${orderId}`,
    })
    return result.ok === false ? result.reason : null
  } catch (error) {
    return errorNameOf(error)
  }
}

/**
 * Sends the confirmation email of a paid order, once. Safe to call again for the same order.
 * Never throws: the order is already saved, so a failed email must not fail the webhook.
 * Call it after the order's transaction has committed, never inside it.
 */
async function sendOrderConfirmation(orderId: string): Promise<void> {
  try {
    const claimedAt = new Date()

    if (!(await claimEmail(orderId, claimedAt))) {
      logger.debug({ orderId }, 'Order confirmation already sent or order not paid')
      return
    }

    const failureReason = await deliverEmail(orderId)
    if (failureReason) {
      logger.warn({ orderId, reason: failureReason }, 'Order confirmation not sent')
      await releaseEmail(orderId, claimedAt)
      return
    }

    logger.info({ orderId }, 'Order confirmation sent')
  } catch (error) {
    logger.error({ orderId, errorName: errorNameOf(error) }, 'Order confirmation failed unexpectedly')
  }
}

export default { sendOrderConfirmation }
