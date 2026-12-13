import logger from '../../src/common/logger'
import prisma from '../../src/common/prisma'
import emailService from '../../src/services/email/service'
import orderConfirmationService from '../../src/services/email/order-confirmation'

// Replace the logger, Prisma and the email service: no database, no real emails
jest.mock('../../src/common/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}))
jest.mock('../../src/common/prisma', () => ({
  __esModule: true,
  default: { order: { updateMany: jest.fn(), findUniqueOrThrow: jest.fn() } },
}))
jest.mock('../../src/services/email/service', () => ({
  __esModule: true,
  default: { sendEmail: jest.fn() },
}))

const updateMany = jest.mocked(prisma.order.updateMany)
const findOrder = jest.mocked(prisma.order.findUniqueOrThrow)
const sendEmail = jest.mocked(emailService.sendEmail)

const order = {
  id: '6b1bd6f090295dbbe059a519',
  createdAt: new Date('2026-12-11T12:00:00Z'),
  customerEmail: 'buyer@example.com',
  amountTotal: 1999,
  currency: 'EUR',
  shippingName: 'Jane Doe',
  shippingAddress: null,
  items: [{ productId: '65f000000000000000000001', name: 'Mug', imageUrl: null, priceCents: 1999, quantity: 1 }],
}

// The claimedAt date written by the first updateMany call
function claimedAt() {
  return updateMany.mock.calls[0][0].data.confirmationEmailSentAt
}

beforeEach(() => {
  jest.resetAllMocks()
  updateMany.mockResolvedValue({ count: 1 } as never)
  findOrder.mockResolvedValue(order as never)
  sendEmail.mockResolvedValue({ ok: true, id: 'email_1' })
})

describe('orderConfirmationService.sendOrderConfirmation', () => {
  test('claims only a paid order whose email was not sent yet', async () => {
    await orderConfirmationService.sendOrderConfirmation(order.id)

    expect(updateMany).toHaveBeenCalledWith({
      where: {
        id: order.id,
        status: { in: ['PAID', 'SHIPPED', 'DELIVERED'] },
        // isSet: false matches new orders, where MongoDB has no such field yet
        OR: [{ confirmationEmailSentAt: null }, { confirmationEmailSentAt: { isSet: false } }],
      },
      data: { confirmationEmailSentAt: expect.any(Date) },
    })
  })

  test('sends the email once and keeps the claim', async () => {
    await orderConfirmationService.sendOrderConfirmation(order.id)

    expect(sendEmail).toHaveBeenCalledTimes(1)
    expect(sendEmail).toHaveBeenCalledWith({
      to: 'buyer@example.com',
      subject: 'Your MiniCommerce order #E059A519 is confirmed',
      html: expect.stringContaining(`http://localhost:3000/orders/${order.id}`),
      text: expect.stringContaining('1 × €19.99'),
      idempotencyKey: `order-confirmation/${order.id}`,
    })
    // Only the claim, no release
    expect(updateMany).toHaveBeenCalledTimes(1)
  })

  test('sends nothing when the claim fails (already sent or not paid)', async () => {
    updateMany.mockResolvedValueOnce({ count: 0 } as never)

    await orderConfirmationService.sendOrderConfirmation(order.id)

    expect(sendEmail).not.toHaveBeenCalled()
    expect(updateMany).toHaveBeenCalledTimes(1)
  })

  test('releases its own claim when the email is not sent', async () => {
    sendEmail.mockResolvedValueOnce({ ok: false, reason: 'validation_error' })

    await orderConfirmationService.sendOrderConfirmation(order.id)

    expect(updateMany).toHaveBeenCalledTimes(2)
    expect(updateMany).toHaveBeenLastCalledWith({
      where: { id: order.id, confirmationEmailSentAt: claimedAt() },
      data: { confirmationEmailSentAt: null },
    })
    expect(logger.warn).toHaveBeenCalledWith(
      { orderId: order.id, reason: 'validation_error' },
      'Order confirmation not sent',
    )
  })

  test('releases its claim when the order cannot be loaded after the claim', async () => {
    findOrder.mockRejectedValueOnce(new Error('Database is down'))

    await expect(orderConfirmationService.sendOrderConfirmation(order.id)).resolves.toBeUndefined()

    expect(sendEmail).not.toHaveBeenCalled()
    expect(updateMany).toHaveBeenLastCalledWith({
      where: { id: order.id, confirmationEmailSentAt: claimedAt() },
      data: { confirmationEmailSentAt: null },
    })
  })

  test('does not throw when the claim itself fails in the database', async () => {
    updateMany.mockRejectedValueOnce(new Error('Database is down'))

    await expect(orderConfirmationService.sendOrderConfirmation(order.id)).resolves.toBeUndefined()

    expect(sendEmail).not.toHaveBeenCalled()
    expect(logger.error).toHaveBeenCalled()
  })

  test('sends exactly one email for two calls at the same time', async () => {
    // Like the database: the first claim fills the field, the second one finds it filled
    let sentAt: unknown = null
    updateMany.mockImplementation((async ({ data }: { data: { confirmationEmailSentAt: Date } }) => {
      if (sentAt !== null) return { count: 0 }
      sentAt = data.confirmationEmailSentAt
      return { count: 1 }
    }) as never)

    await Promise.all([
      orderConfirmationService.sendOrderConfirmation(order.id),
      orderConfirmationService.sendOrderConfirmation(order.id),
    ])

    expect(sendEmail).toHaveBeenCalledTimes(1)
  })
})
