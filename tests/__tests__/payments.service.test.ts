import logger from '../../src/common/logger'
import prisma from '../../src/common/prisma'
import paymentsService from '../../src/services/payments/service'

// Replace the logger and Prisma: no database, and we can check what was logged
jest.mock('../../src/common/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}))
jest.mock('../../src/common/prisma', () => ({
  __esModule: true,
  default: { order: { updateMany: jest.fn() } },
}))

const updateMany = jest.mocked(prisma.order.updateMany)

beforeEach(() => {
  jest.clearAllMocks()
  updateMany.mockResolvedValue({ count: 1 } as never)
})

describe('paymentsService.handleChargeRefunded', () => {
  test('marks the order as REFUNDED after a full refund', async () => {
    await paymentsService.handleChargeRefunded({ id: 'ch_1', payment_intent: 'pi_123', refunded: true } as never)

    expect(updateMany).toHaveBeenCalledWith({
      where: { stripePaymentIntentId: 'pi_123', status: { not: 'REFUNDED' } },
      data: { status: 'REFUNDED' },
    })
    expect(logger.info).toHaveBeenCalledWith(
      { paymentIntentId: 'pi_123', count: 1, refund: 'full' },
      expect.any(String),
    )
  })

  test('only flags the order for review after a partial refund', async () => {
    await paymentsService.handleChargeRefunded({ id: 'ch_1', payment_intent: 'pi_123', refunded: false } as never)

    expect(updateMany).toHaveBeenCalledWith({
      where: { stripePaymentIntentId: 'pi_123' },
      data: { needsReview: true },
    })
  })

  test('ignores a charge without a payment intent', async () => {
    await paymentsService.handleChargeRefunded({ id: 'ch_1', payment_intent: null, refunded: true } as never)

    expect(updateMany).not.toHaveBeenCalled()
    expect(logger.warn).toHaveBeenCalled()
  })

  test('accepts an expanded payment intent object', async () => {
    await paymentsService.handleChargeRefunded({
      id: 'ch_1',
      payment_intent: { id: 'pi_456', object: 'payment_intent' },
      refunded: true,
    } as never)

    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ stripePaymentIntentId: 'pi_456' }) }),
    )
  })
})

describe('paymentsService.handleDisputeCreated', () => {
  test('flags the order for review and logs the reason', async () => {
    await paymentsService.handleDisputeCreated({
      id: 'dp_1',
      charge: 'ch_1',
      payment_intent: 'pi_123',
      amount: 4997,
      currency: 'eur',
      reason: 'fraudulent',
    } as never)

    expect(updateMany).toHaveBeenCalledWith({
      where: { stripePaymentIntentId: 'pi_123' },
      data: { needsReview: true },
    })
    expect(logger.warn).toHaveBeenCalledWith(expect.objectContaining({ reason: 'fraudulent' }), expect.any(String))
  })
})
