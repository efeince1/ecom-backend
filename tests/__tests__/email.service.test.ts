import logger from '../../src/common/logger'
import emailService from '../../src/services/email/service'

// Replace the Resend SDK and the logger: no real emails, and we can check what was logged
const mockSend = jest.fn()
jest.mock('resend', () => ({
  // The service creates its client on import, so mockSend is only read when an email is sent
  Resend: jest.fn(() => ({ emails: { send: (...args: unknown[]) => mockSend(...args) } })),
}))
jest.mock('../../src/common/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}))

const message = {
  to: 'buyer@example.com',
  subject: 'Your order is confirmed',
  html: '<p>Thank you</p>',
  text: 'Thank you',
  idempotencyKey: 'order-confirmation/order_1',
}

// Everything that was passed to the logger, at any level
function loggedText() {
  const calls = [logger.info, logger.warn, logger.error, logger.debug].flatMap((log) => jest.mocked(log).mock.calls)
  // Error objects are empty in JSON, so their message is added by hand
  return JSON.stringify(calls, (_key, value) => (value instanceof Error ? `${value.name}: ${value.message}` : value))
}

beforeEach(() => {
  jest.clearAllMocks()
})

describe('emailService.sendEmail', () => {
  test('sends the email with its idempotency key and returns the Resend id', async () => {
    mockSend.mockResolvedValueOnce({ data: { id: 'email_1' }, error: null })

    await expect(emailService.sendEmail(message)).resolves.toEqual({ ok: true, id: 'email_1' })

    expect(mockSend).toHaveBeenCalledWith(
      {
        from: 'MiniCommerce <onboarding@resend.dev>',
        to: 'buyer@example.com',
        subject: 'Your order is confirmed',
        html: '<p>Thank you</p>',
        text: 'Thank you',
      },
      { idempotencyKey: 'order-confirmation/order_1' },
    )
    expect(logger.info).toHaveBeenCalledWith({ emailId: 'email_1' }, 'Email sent')
  })

  test('returns ok: false when Resend rejects the email', async () => {
    mockSend.mockResolvedValueOnce({
      data: null,
      error: { name: 'validation_error', statusCode: 403, message: 'You can only send testing emails to yourself' },
    })

    await expect(emailService.sendEmail(message)).resolves.toEqual({ ok: false, reason: 'validation_error' })

    expect(logger.warn).toHaveBeenCalledWith({ errorName: 'validation_error', statusCode: 403 }, 'Email not sent')
  })

  test('returns ok: false when the SDK throws', async () => {
    mockSend.mockRejectedValueOnce(new TypeError('fetch failed'))

    await expect(emailService.sendEmail(message)).resolves.toEqual({ ok: false, reason: 'TypeError' })

    expect(logger.warn).toHaveBeenCalledWith({ errorName: 'TypeError' }, 'Email not sent')
  })

  test('never logs the recipient, the subject or the body', async () => {
    mockSend.mockResolvedValueOnce({ data: { id: 'email_1' }, error: null })
    await emailService.sendEmail(message)

    // Error messages can contain the address too
    mockSend.mockResolvedValueOnce({
      data: null,
      error: { name: 'validation_error', statusCode: 403, message: `Not allowed: ${message.to}` },
    })
    await emailService.sendEmail(message)

    mockSend.mockRejectedValueOnce(new Error(`Could not send to ${message.to}`))
    await emailService.sendEmail(message)

    const logged = loggedText()
    expect(logged).toContain('email_1')
    expect(logged).not.toContain(message.to)
    expect(logged).not.toContain(message.subject)
    expect(logged).not.toContain(message.text)
  })
})
