import { Prisma } from '@prisma/client'
import stripe from '../../src/common/stripe'
import logger from '../../src/common/logger'
import prisma from '../../src/common/prisma'
import checkoutService from '../../src/services/checkout/service'
import orderConfirmationService from '../../src/services/email/order-confirmation'

// Replace the Stripe client, the logger and Prisma: no network, no database
jest.mock('../../src/common/stripe', () => ({
  __esModule: true,
  default: { checkout: { sessions: { retrieve: jest.fn() } } },
}))
jest.mock('../../src/common/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}))
jest.mock('../../src/common/prisma', () => {
  const client = {
    product: { findMany: jest.fn(), update: jest.fn() },
    order: { create: jest.fn(), update: jest.fn(), findUnique: jest.fn(), updateMany: jest.fn() },
    $transaction: jest.fn(),
  }
  // The interactive transaction gets a tx object with the same mocked methods
  client.$transaction.mockImplementation((callback: (tx: unknown) => unknown) => callback(client))
  return { __esModule: true, default: client }
})

// The email has its own tests: here we only check when it is sent
jest.mock('../../src/services/email/order-confirmation', () => ({
  __esModule: true,
  default: { sendOrderConfirmation: jest.fn() },
}))

const sendOrderConfirmation = jest.mocked(orderConfirmationService.sendOrderConfirmation)
const retrieveSession = jest.mocked(stripe.checkout.sessions.retrieve)
const db = jest.mocked(prisma, { shallow: false })

// Products as stored in MongoDB
const mug = {
  id: '65f000000000000000000001',
  name: 'Mug',
  imageUrls: ['https://blob/mug.png'],
  stripeProductId: 'prod_mug',
}
const shirt = { id: '65f000000000000000000002', name: 'Shirt', imageUrls: [], stripeProductId: 'prod_shirt' }

function lineItem(productId: string, priceId: string, unitAmount: number, quantity: number, description = 'Item') {
  return {
    description,
    quantity,
    amount_total: unitAmount * quantity,
    price: { id: priceId, product: productId, unit_amount: unitAmount },
  }
}

function paidSession(overrides: Record<string, unknown> = {}) {
  return {
    id: 'cs_test_1',
    payment_status: 'paid',
    payment_intent: 'pi_123',
    metadata: { auth0UserId: 'auth0|123' },
    customer_details: { email: 'buyer@example.com' },
    customer_email: null,
    amount_total: 4997,
    currency: 'eur',
    collected_information: {
      shipping_details: {
        name: 'Jane Doe',
        address: {
          line1: 'Main Street 1',
          line2: null,
          city: 'Berlin',
          postal_code: '10115',
          country: 'DE',
        },
      },
    },
    line_items: {
      data: [lineItem('prod_mug', 'price_mug', 1999, 2), lineItem('prod_shirt', 'price_shirt', 999, 1)],
    },
    ...overrides,
  }
}

// order.create / order.update return what they were given, with an id
function savedOrder(data: Record<string, unknown>) {
  return { id: 'order_1', needsReview: false, ...data }
}

beforeEach(() => {
  jest.clearAllMocks()
  db.product.findMany.mockResolvedValue([mug, shirt] as never)
  db.product.update.mockResolvedValue({ stock: 5 } as never)
  db.order.create.mockImplementation((({ data }: { data: Record<string, unknown> }) =>
    Promise.resolve(savedOrder(data))) as never)
  db.order.update.mockImplementation((({ data }: { data: Record<string, unknown> }) =>
    Promise.resolve(savedOrder({ status: 'PAID', amountTotal: 4997, ...data }))) as never)
})

describe('checkoutService.fulfillCheckout', () => {
  test('saves a paid order with a snapshot of the items and decrements the stock', async () => {
    retrieveSession.mockResolvedValueOnce(paidSession() as never)

    await checkoutService.fulfillCheckout('cs_test_1')

    expect(retrieveSession).toHaveBeenCalledWith('cs_test_1', { expand: ['line_items'] })
    expect(db.product.findMany).toHaveBeenCalledWith({
      where: { stripeProductId: { in: ['prod_mug', 'prod_shirt'] } },
      select: { id: true, name: true, imageUrls: true, stripeProductId: true },
    })
    expect(db.order.create).toHaveBeenCalledWith({
      data: {
        stripeSessionId: 'cs_test_1',
        stripePaymentIntentId: 'pi_123',
        auth0UserId: 'auth0|123',
        customerEmail: 'buyer@example.com',
        items: [
          { productId: mug.id, name: 'Mug', imageUrl: 'https://blob/mug.png', priceCents: 1999, quantity: 2 },
          { productId: shirt.id, name: 'Shirt', imageUrl: null, priceCents: 999, quantity: 1 },
        ],
        amountTotal: 4997,
        currency: 'EUR',
        status: 'PAID',
        shippingName: 'Jane Doe',
        shippingAddress: { line1: 'Main Street 1', line2: null, city: 'Berlin', postalCode: '10115', country: 'DE' },
        needsReview: false,
      },
    })
    expect(db.product.update).toHaveBeenCalledTimes(2)
    expect(db.product.update).toHaveBeenCalledWith({
      where: { id: mug.id },
      data: { stock: { decrement: 2 } },
      select: { stock: true },
    })
    expect(db.product.update).toHaveBeenCalledWith({
      where: { id: shirt.id },
      data: { stock: { decrement: 1 } },
      select: { stock: true },
    })
    expect(db.order.update).not.toHaveBeenCalled()
    expect(logger.info).toHaveBeenCalledWith(
      { orderId: 'order_1', sessionId: 'cs_test_1', items: 2, amountTotal: 4997, status: 'PAID', needsReview: false },
      'Order created',
    )
  })

  test('matches line items by Stripe product id, even when the price id changed', async () => {
    // The DB still has an older stripePriceId; the product id is what counts
    retrieveSession.mockResolvedValueOnce(
      paidSession({ line_items: { data: [lineItem('prod_mug', 'price_new_after_edit', 2499, 1)] } }) as never,
    )

    await checkoutService.fulfillCheckout('cs_test_1')

    const { data } = db.order.create.mock.calls[0][0]
    expect(data.items).toEqual([
      { productId: mug.id, name: 'Mug', imageUrl: 'https://blob/mug.png', priceCents: 2499, quantity: 1 },
    ])
    expect(data.needsReview).toBe(false)
  })

  test('saves an unpaid session as PENDING without touching the stock', async () => {
    retrieveSession.mockResolvedValueOnce(paidSession({ payment_status: 'unpaid' }) as never)

    await checkoutService.fulfillCheckout('cs_test_1')

    expect(db.order.create).toHaveBeenCalledWith({ data: expect.objectContaining({ status: 'PENDING' }) })
    expect(db.product.update).not.toHaveBeenCalled()
  })

  test('ignores a session without auth0UserId (not created by MiniCommerce)', async () => {
    retrieveSession.mockResolvedValueOnce(paidSession({ metadata: {} }) as never)

    await checkoutService.fulfillCheckout('cs_test_1')

    expect(logger.warn).toHaveBeenCalledWith(
      { sessionId: 'cs_test_1' },
      'Checkout session was not created by MiniCommerce, ignoring',
    )
    expect(db.product.findMany).not.toHaveBeenCalled()
    expect(db.$transaction).not.toHaveBeenCalled()
    expect(db.order.create).not.toHaveBeenCalled()
  })

  test('keeps an unknown product with a placeholder id and flags the order for review', async () => {
    retrieveSession.mockResolvedValueOnce(
      paidSession({
        line_items: {
          data: [lineItem('prod_mug', 'price_mug', 1999, 1), lineItem('prod_deleted', 'price_old', 500, 3, 'Old lamp')],
        },
      }) as never,
    )

    await checkoutService.fulfillCheckout('cs_test_1')

    const { data } = db.order.create.mock.calls[0][0]
    expect(data.items).toEqual([
      { productId: mug.id, name: 'Mug', imageUrl: 'https://blob/mug.png', priceCents: 1999, quantity: 1 },
      { productId: '000000000000000000000000', name: 'Old lamp', imageUrl: null, priceCents: 500, quantity: 3 },
    ])
    expect(data.needsReview).toBe(true)
    expect(logger.warn).toHaveBeenCalledWith(
      { sessionId: 'cs_test_1', stripeProductId: 'prod_deleted' },
      expect.any(String),
    )
    // Only the known product's stock changes
    expect(db.product.update).toHaveBeenCalledTimes(1)
    expect(db.product.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: mug.id } }))
  })

  test('flags the order for review when a stock goes below zero', async () => {
    retrieveSession.mockResolvedValueOnce(paidSession() as never)
    db.product.update.mockResolvedValueOnce({ stock: -1 } as never)

    await checkoutService.fulfillCheckout('cs_test_1')

    expect(db.order.update).toHaveBeenCalledWith({ where: { id: 'order_1' }, data: { needsReview: true } })
    expect(logger.info).toHaveBeenCalledWith(expect.objectContaining({ needsReview: true }), 'Order created')
  })

  test('skips a duplicate event when the order already exists', async () => {
    retrieveSession.mockResolvedValueOnce(paidSession() as never)
    db.$transaction.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' }),
    )

    await expect(checkoutService.fulfillCheckout('cs_test_1')).resolves.toBeUndefined()

    expect(logger.info).toHaveBeenCalledWith({ sessionId: 'cs_test_1' }, 'Order already exists, skipping')
  })

  test('rethrows other database errors so the webhook answers 500', async () => {
    retrieveSession.mockResolvedValueOnce(paidSession() as never)
    db.$transaction.mockRejectedValueOnce(new Error('Database is down'))

    await expect(checkoutService.fulfillCheckout('cs_test_1')).rejects.toThrow('Database is down')
  })
})

describe('checkoutService.handleAsyncPaymentSucceeded', () => {
  const pendingOrder = {
    id: 'order_1',
    status: 'PENDING',
    items: [
      { productId: mug.id, name: 'Mug', imageUrl: null, priceCents: 1999, quantity: 2 },
      { productId: '000000000000000000000000', name: 'Old lamp', imageUrl: null, priceCents: 500, quantity: 1 },
    ],
  }

  test('marks a PENDING order as PAID and decrements the stock of known products', async () => {
    db.order.findUnique.mockResolvedValueOnce(pendingOrder as never)
    db.order.updateMany.mockResolvedValueOnce({ count: 1 } as never)

    await checkoutService.handleAsyncPaymentSucceeded({ id: 'cs_test_1' } as never)

    expect(db.order.findUnique).toHaveBeenCalledWith({
      where: { stripeSessionId: 'cs_test_1' },
      select: { id: true, status: true, items: true },
    })
    expect(db.order.updateMany).toHaveBeenCalledWith({
      where: { id: 'order_1', status: 'PENDING' },
      data: { status: 'PAID' },
    })
    // The placeholder item is skipped
    expect(db.product.update).toHaveBeenCalledTimes(1)
    expect(db.product.update).toHaveBeenCalledWith({
      where: { id: mug.id },
      data: { stock: { decrement: 2 } },
      select: { stock: true },
    })
    expect(db.order.update).not.toHaveBeenCalled()
    expect(logger.info).toHaveBeenCalledWith(
      { orderId: 'order_1', sessionId: 'cs_test_1', needsReview: false },
      'Delayed payment confirmed',
    )
    expect(retrieveSession).not.toHaveBeenCalled()
  })

  test('flags the order for review when a stock goes below zero', async () => {
    db.order.findUnique.mockResolvedValueOnce(pendingOrder as never)
    db.order.updateMany.mockResolvedValueOnce({ count: 1 } as never)
    db.product.update.mockResolvedValueOnce({ stock: -1 } as never)

    await checkoutService.handleAsyncPaymentSucceeded({ id: 'cs_test_1' } as never)

    expect(db.order.update).toHaveBeenCalledWith({ where: { id: 'order_1' }, data: { needsReview: true } })
  })

  test('does not decrement the stock again when the order is not PENDING anymore', async () => {
    db.order.findUnique.mockResolvedValueOnce({ ...pendingOrder, status: 'PAID' } as never)
    db.order.updateMany.mockResolvedValueOnce({ count: 0 } as never)

    await checkoutService.handleAsyncPaymentSucceeded({ id: 'cs_test_1' } as never)

    expect(db.product.update).not.toHaveBeenCalled()
    expect(logger.info).toHaveBeenCalledWith({ sessionId: 'cs_test_1' }, 'Order is not pending anymore, skipping')
  })

  test('creates the order through fulfillCheckout when it does not exist yet', async () => {
    db.order.findUnique.mockResolvedValueOnce(null as never)
    retrieveSession.mockResolvedValueOnce(paidSession() as never)

    await checkoutService.handleAsyncPaymentSucceeded({ id: 'cs_test_1' } as never)

    expect(db.order.updateMany).not.toHaveBeenCalled()
    expect(retrieveSession).toHaveBeenCalledWith('cs_test_1', { expand: ['line_items'] })
    expect(db.order.create).toHaveBeenCalledWith({ data: expect.objectContaining({ status: 'PAID' }) })
    expect(db.product.update).toHaveBeenCalledTimes(2)
  })
})

describe('checkoutService.handleAsyncPaymentFailed', () => {
  test('cancels only a PENDING order, without touching the stock', async () => {
    db.order.updateMany.mockResolvedValueOnce({ count: 1 } as never)

    await checkoutService.handleAsyncPaymentFailed({ id: 'cs_test_1' } as never)

    expect(db.order.updateMany).toHaveBeenCalledWith({
      where: { stripeSessionId: 'cs_test_1', status: 'PENDING' },
      data: { status: 'CANCELLED' },
    })
    expect(db.product.update).not.toHaveBeenCalled()
    expect(logger.info).toHaveBeenCalledWith(
      { sessionId: 'cs_test_1' },
      'Order cancelled after a failed delayed payment',
    )
  })

  test('logs that nothing changed when there is no pending order', async () => {
    db.order.updateMany.mockResolvedValueOnce({ count: 0 } as never)

    await checkoutService.handleAsyncPaymentFailed({ id: 'cs_test_1' } as never)

    expect(logger.info).not.toHaveBeenCalledWith(expect.anything(), 'Order cancelled after a failed delayed payment')
  })
})

describe('order confirmation email', () => {
  const duplicateError = new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
  })

  // Records when the transaction ends and when the email is sent
  function recordOrderOfEvents() {
    const events: string[] = []
    db.$transaction.mockImplementationOnce((async (callback: (tx: unknown) => Promise<unknown>) => {
      const result = await callback(db)
      events.push('committed')
      return result
    }) as never)
    sendOrderConfirmation.mockImplementationOnce(async () => {
      events.push('email')
    })
    return events
  }

  test('is sent for a paid order, after the transaction has committed', async () => {
    const events = recordOrderOfEvents()
    retrieveSession.mockResolvedValueOnce(paidSession() as never)

    await checkoutService.fulfillCheckout('cs_test_1')

    expect(sendOrderConfirmation).toHaveBeenCalledTimes(1)
    expect(sendOrderConfirmation).toHaveBeenCalledWith('order_1')
    expect(events).toEqual(['committed', 'email'])
  })

  test('is not sent for a PENDING order', async () => {
    retrieveSession.mockResolvedValueOnce(paidSession({ payment_status: 'unpaid' }) as never)

    await checkoutService.fulfillCheckout('cs_test_1')

    expect(db.order.create).toHaveBeenCalled()
    expect(sendOrderConfirmation).not.toHaveBeenCalled()
  })

  test('is not sent when the order could not be saved', async () => {
    retrieveSession.mockResolvedValueOnce(paidSession() as never)
    db.$transaction.mockRejectedValueOnce(new Error('Database is down'))

    await expect(checkoutService.fulfillCheckout('cs_test_1')).rejects.toThrow('Database is down')

    expect(sendOrderConfirmation).not.toHaveBeenCalled()
  })

  test('is tried again for a duplicate event', async () => {
    retrieveSession.mockResolvedValueOnce(paidSession() as never)
    db.$transaction.mockRejectedValueOnce(duplicateError)
    db.order.findUnique.mockResolvedValueOnce({ id: 'order_1' } as never)

    await checkoutService.fulfillCheckout('cs_test_1')

    expect(db.order.findUnique).toHaveBeenCalledWith({
      where: { stripeSessionId: 'cs_test_1' },
      select: { id: true },
    })
    expect(sendOrderConfirmation).toHaveBeenCalledWith('order_1')
  })

  test('does not fail a duplicate event when the order cannot be loaded for the email', async () => {
    retrieveSession.mockResolvedValueOnce(paidSession() as never)
    db.$transaction.mockRejectedValueOnce(duplicateError)
    db.order.findUnique.mockRejectedValueOnce(new Error('Database is down'))

    await expect(checkoutService.fulfillCheckout('cs_test_1')).resolves.toBeUndefined()
  })

  test('is sent when a delayed payment succeeds, after the transaction has committed', async () => {
    const events = recordOrderOfEvents()
    db.order.findUnique.mockResolvedValueOnce({ id: 'order_1', status: 'PENDING', items: [] } as never)
    db.order.updateMany.mockResolvedValueOnce({ count: 1 } as never)

    await checkoutService.handleAsyncPaymentSucceeded({ id: 'cs_test_1' } as never)

    expect(sendOrderConfirmation).toHaveBeenCalledWith('order_1')
    expect(events).toEqual(['committed', 'email'])
  })

  test('is not sent when the delayed payment changed nothing', async () => {
    db.order.findUnique.mockResolvedValueOnce({ id: 'order_1', status: 'CANCELLED', items: [] } as never)
    db.order.updateMany.mockResolvedValueOnce({ count: 0 } as never)

    await checkoutService.handleAsyncPaymentSucceeded({ id: 'cs_test_1' } as never)

    expect(sendOrderConfirmation).not.toHaveBeenCalled()
  })

  test('does not change the webhook result when the email fails', async () => {
    // The real function, whose claim fails in the database: the webhook must still succeed
    const actual = jest.requireActual<{ default: typeof orderConfirmationService }>(
      '../../src/services/email/order-confirmation',
    )
    sendOrderConfirmation.mockImplementationOnce(actual.default.sendOrderConfirmation)
    retrieveSession.mockResolvedValueOnce(paidSession() as never)
    db.order.updateMany.mockRejectedValueOnce(new Error('Database is down'))

    await expect(checkoutService.handleCheckoutCompleted({ id: 'cs_test_1' } as never)).resolves.toBeUndefined()

    expect(logger.info).toHaveBeenCalledWith(expect.objectContaining({ orderId: 'order_1' }), 'Order created')
    expect(logger.error).toHaveBeenCalledWith(
      { orderId: 'order_1', errorName: 'Error' },
      'Order confirmation failed unexpectedly',
    )
  })
})
