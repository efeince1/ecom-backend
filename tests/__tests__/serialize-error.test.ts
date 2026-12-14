import { Prisma } from '@prisma/client'
import Stripe from 'stripe'
import logger from '../../src/common/logger'
import { serializeError } from '../../src/common/serialize-error'

const EMAIL = 'customer@example.com'

const catchError = (run: () => unknown): unknown => {
  try {
    run()
  } catch (error) {
    return error
  }
  throw new Error('Expected an error')
}

describe('serializeError', () => {
  test('is what the logger uses for errors', () => {
    expect(logger[Symbol.for('pino.serializers') as never]).toMatchObject({ err: serializeError })
  })

  test('leaves out the webhook body that Stripe attaches to a signature error', () => {
    const stripe = new Stripe('sk_test_fake_key_for_tests')
    const payload = JSON.stringify({ data: { object: { customer_details: { email: EMAIL } } } })
    const error = catchError(() => stripe.webhooks.constructEvent(payload, 't=1,v1=fake', 'whsec_fake'))

    expect(error).toHaveProperty('payload', payload) // the reason for this serializer
    expect(serializeError(error)).toMatchObject({
      type: 'StripeSignatureVerificationError',
      message: expect.stringContaining('signature'),
    })
    expect(JSON.stringify(serializeError(error))).not.toContain(EMAIL)
  })

  test('hides the message of a Prisma validation error', () => {
    const error = new Prisma.PrismaClientValidationError(`Invalid invocation: { customerEmail: "${EMAIL}" }`, {
      clientVersion: '6',
    })

    const logged = serializeError(error)

    expect(logged).toMatchObject({ type: 'PrismaClientValidationError', stack: expect.stringContaining('at ') })
    expect(JSON.stringify(logged)).not.toContain(EMAIL)
  })

  test('keeps the message and the code of other errors', () => {
    const error = Object.assign(new Error('Connection refused'), { code: 'ECONNREFUSED' })

    expect(serializeError(error)).toMatchObject({ type: 'Error', message: 'Connection refused', code: 'ECONNREFUSED' })
  })

  test('does not log a thrown value that is not an Error', () => {
    expect(JSON.stringify(serializeError({ email: EMAIL }))).not.toContain(EMAIL)
  })
})
