import { Request, Response } from 'express'
import Stripe from 'stripe'
import config from '../../../common/config'
import logger from '../../../common/logger'
import stripe from '../../../common/stripe'
import { EventHandler, eventHandlers } from './handlers'

// POST /v1/stripe/webhooks
const receiveEvent = async (req: Request, res: Response) => {
  // 1. Requests without a signature can't be from Stripe
  const signature = req.headers['stripe-signature']
  if (typeof signature !== 'string') {
    return res.status(400).json({ error: 'Missing Stripe-Signature header' })
  }

  // 2. The signature is calculated from the raw bytes, so the body must be a Buffer
  if (!Buffer.isBuffer(req.body)) {
    return res.status(400).json({ error: 'Webhook body must be raw JSON (Content-Type: application/json)' })
  }

  // 3. Verify that the event really comes from Stripe (and is not older than 5 minutes)
  let event: Stripe.Event
  try {
    event = stripe.webhooks.constructEvent(req.body, signature, config.stripe.webhookSecret)
  } catch (error) {
    logger.warn({ err: error }, 'Stripe webhook signature verification failed')
    return res.status(400).json({ error: 'Invalid signature' })
  }

  logger.info({ eventId: event.id, type: event.type }, 'Stripe event received')

  // 4. Find the handler for this event type
  const handler = eventHandlers[event.type] as EventHandler | undefined

  if (!handler) {
    // Not an event we care about: answer 200 so Stripe doesn't keep retrying it
    logger.debug({ eventId: event.id, type: event.type }, 'Unhandled Stripe event type')
    return res.status(200).json({ received: true })
  }

  // 5. Run it. If it fails, answer 500 so Stripe retries the event later (nothing gets lost)
  try {
    await handler(event)
  } catch (error) {
    logger.error({ err: error, eventId: event.id, type: event.type }, 'Failed to handle Stripe event')
    return res.status(500).json({ error: 'Failed to handle event' })
  }

  res.status(200).json({ received: true })
}

export default {
  receiveEvent,
}
