import { Resend } from 'resend'
import config from '../../common/config'
import logger from '../../common/logger'

// One Resend client for the whole app
const resend = new Resend(config.email.resendApiKey)

type EmailMessage = {
  to: string
  subject: string
  html: string
  text: string
  // Resend sends only one email per key, even if we ask twice
  idempotencyKey: string
}

type EmailResult = { ok: true; id: string } | { ok: false; reason: string }

/**
 * Sends one email. Never throws: a failed email must not fail the caller (e.g. a webhook).
 * Error messages are not logged or returned, because Resend can include an email address in them.
 */
async function sendEmail({ to, subject, html, text, idempotencyKey }: EmailMessage): Promise<EmailResult> {
  try {
    const { data, error } = await resend.emails.send(
      { from: config.email.from, to, subject, html, text },
      { idempotencyKey },
    )

    // The SDK returns API errors (e.g. 403 validation_error) instead of throwing them
    if (error) {
      logger.warn({ errorName: error.name, statusCode: error.statusCode }, 'Email not sent')
      return { ok: false, reason: error.name }
    }

    logger.info({ emailId: data.id }, 'Email sent')
    return { ok: true, id: data.id }
  } catch (error) {
    const errorName = error instanceof Error ? error.name : 'UnknownError'
    logger.warn({ errorName }, 'Email not sent')
    return { ok: false, reason: errorName }
  }
}

export default { sendEmail }
