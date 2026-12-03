import stripe from '../../src/common/stripe'
import logger from '../../src/common/logger'
import checkoutService from '../../src/services/checkout/service'

// Replace the Stripe client and the logger: no network, and we can check what was logged
jest.mock('../../src/common/stripe', () => ({
  __esModule: true,
  default: { checkout: { sessions: { retrieve: jest.fn() } } },
}))
jest.mock('../../src/common/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}))

const retrieveSession = jest.mocked(stripe.checkout.sessions.retrieve)

beforeEach(() => {
  jest.clearAllMocks()
})

describe('checkoutService.fulfillCheckout', () => {
  test('retrieves the session with its line items and fulfills a paid order', async () => {
    retrieveSession.mockResolvedValueOnce({
      id: 'cs_test_1',
      payment_status: 'paid',
      metadata: { auth0UserId: 'auth0|123' },
      amount_total: 3998,
      currency: 'eur',
      line_items: { data: [{ price: { id: 'price_1' }, quantity: 2 }] },
    } as never)

    await checkoutService.fulfillCheckout('cs_test_1')

    expect(retrieveSession).toHaveBeenCalledWith('cs_test_1', { expand: ['line_items'] })
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'auth0|123',
        amountTotal: 3998,
        items: [{ priceId: 'price_1', quantity: 2 }],
      }),
      'Fulfilling order (placeholder)',
    )
  })

  test('does not fulfill a session that is not paid yet', async () => {
    retrieveSession.mockResolvedValueOnce({
      id: 'cs_test_2',
      payment_status: 'unpaid',
      metadata: {},
    } as never)

    await checkoutService.fulfillCheckout('cs_test_2')

    expect(logger.info).toHaveBeenCalledWith({ sessionId: 'cs_test_2' }, expect.stringContaining('not paid'))
    expect(logger.info).not.toHaveBeenCalledWith(expect.anything(), 'Fulfilling order (placeholder)')
  })
})
