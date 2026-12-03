import supertest from 'supertest'
import Stripe from 'stripe'
import app from '../../src/app'
import { handledEventTypes } from '../../src/resources/stripe/webhooks/handlers'
import checkoutService from '../../src/services/checkout/service'
import paymentsService from '../../src/services/payments/service'
import catalogService from '../../src/services/catalog/service'
import packageJson from '../../package.json'

// Replace the services with mocks: here we only test the webhook (signature, routing, status codes)
jest.mock('../../src/services/checkout/service')
jest.mock('../../src/services/payments/service')
jest.mock('../../src/services/catalog/service')

const request = supertest(app)

// The same fake secret the app uses in tests (tests/setup-env.ts)
const WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET as string

// Only used to sign test payloads locally, never calls the Stripe API
const stripe = new Stripe('sk_test_fake_key_for_tests')

const fakeEvent = (type: string, object: Record<string, unknown>) => ({
  id: 'evt_test_123',
  object: 'event',
  type,
  data: { object },
})

// Sends an event like Stripe does: raw JSON + Stripe-Signature header
const sendEvent = (event: object, options: { secret?: string; signature?: string } = {}) => {
  const payload = JSON.stringify(event)
  const signature =
    options.signature ?? stripe.webhooks.generateTestHeaderString({ payload, secret: options.secret ?? WEBHOOK_SECRET })

  return request
    .post('/v1/stripe/webhooks')
    .set('Content-Type', 'application/json')
    .set('Stripe-Signature', signature)
    .send(payload)
}

beforeEach(() => {
  jest.clearAllMocks()
})

describe('Stripe webhooks: security', () => {
  const event = fakeEvent('checkout.session.completed', { id: 'cs_test_1' })

  test('rejects a request without a signature', async () => {
    const response = await request
      .post('/v1/stripe/webhooks')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify(event))

    expect(response.status).toBe(400)
    expect(response.body).toEqual({ error: 'Missing Stripe-Signature header' })
    expect(checkoutService.handleCheckoutCompleted).not.toHaveBeenCalled()
  })

  test('rejects a fake signature', async () => {
    const response = await sendEvent(event, { signature: 't=1700000000,v1=fakesignature' })

    expect(response.status).toBe(400)
    expect(response.body).toEqual({ error: 'Invalid signature' })
    expect(checkoutService.handleCheckoutCompleted).not.toHaveBeenCalled()
  })

  test('rejects an event signed with another secret', async () => {
    const response = await sendEvent(event, { secret: 'whsec_someone_else' })

    expect(response.status).toBe(400)
    expect(checkoutService.handleCheckoutCompleted).not.toHaveBeenCalled()
  })

  test('rejects a payload that was changed after signing', async () => {
    const original = JSON.stringify(event)
    const signature = stripe.webhooks.generateTestHeaderString({ payload: original, secret: WEBHOOK_SECRET })
    const tampered = original.replace('cs_test_1', 'cs_test_HACKED')

    const response = await request
      .post('/v1/stripe/webhooks')
      .set('Content-Type', 'application/json')
      .set('Stripe-Signature', signature)
      .send(tampered)

    expect(response.status).toBe(400)
    expect(checkoutService.handleCheckoutCompleted).not.toHaveBeenCalled()
  })

  test('rejects a body that is not JSON', async () => {
    const response = await request
      .post('/v1/stripe/webhooks')
      .set('Content-Type', 'text/plain')
      .set('Stripe-Signature', 't=1700000000,v1=fakesignature')
      .send('hello')

    expect(response.status).toBe(400)
  })
})

describe('Stripe webhooks: routing events to services', () => {
  test.each([
    ['checkout.session.completed', checkoutService.handleCheckoutCompleted, { id: 'cs_test_1' }],
    ['checkout.session.async_payment_succeeded', checkoutService.handleAsyncPaymentSucceeded, { id: 'cs_test_2' }],
    ['checkout.session.async_payment_failed', checkoutService.handleAsyncPaymentFailed, { id: 'cs_test_3' }],
    ['checkout.session.expired', checkoutService.handleCheckoutExpired, { id: 'cs_test_4' }],
    ['charge.refunded', paymentsService.handleChargeRefunded, { id: 'ch_test_1' }],
    ['payment_intent.payment_failed', paymentsService.handlePaymentFailed, { id: 'pi_test_1' }],
    ['charge.dispute.created', paymentsService.handleDisputeCreated, { id: 'dp_test_1' }],
    ['product.updated', catalogService.handleProductUpdated, { id: 'prod_test_1' }],
    ['product.deleted', catalogService.handleProductDeleted, { id: 'prod_test_2' }],
    ['price.created', catalogService.handlePriceCreated, { id: 'price_test_1' }],
  ])('%s → calls its service with the event object', async (type, serviceFunction, object) => {
    const response = await sendEvent(fakeEvent(type, object))

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ received: true })
    expect(serviceFunction).toHaveBeenCalledTimes(1)
    expect(serviceFunction).toHaveBeenCalledWith(object)
  })

  test('answers 200 to event types we do not handle (so Stripe stops sending them)', async () => {
    const response = await sendEvent(fakeEvent('customer.created', { id: 'cus_test_1' }))

    expect(response.status).toBe(200)
    expect(checkoutService.handleCheckoutCompleted).not.toHaveBeenCalled()
  })

  test('answers 500 when a service fails, so Stripe retries the event later', async () => {
    jest.mocked(checkoutService.handleCheckoutCompleted).mockRejectedValueOnce(new Error('Database is down'))

    const response = await sendEvent(fakeEvent('checkout.session.completed', { id: 'cs_test_1' }))

    expect(response.status).toBe(500)
    expect(response.body).toEqual({ error: 'Failed to handle event' })
  })

  test('the stripe:listen script listens to exactly the handled event types', () => {
    const script = packageJson.scripts['stripe:listen']
    const listened = script.split('--events ')[1].split(',')

    expect(listened.sort()).toEqual([...handledEventTypes].sort())
  })
})
