import Stripe from 'stripe'
import checkoutService from '../../../services/checkout/service'
import paymentsService from '../../../services/payments/service'
import catalogService from '../../../services/catalog/service'

// The Stripe event type with the given name, e.g. EventOfType<'charge.refunded'>
type EventOfType<T extends Stripe.Event['type']> = Extract<Stripe.Event, { type: T }>

// For each event type we handle: the function that handles it
type EventHandlers = {
  [T in Stripe.Event['type']]?: (event: EventOfType<T>) => Promise<void>
}

export type EventHandler = (event: Stripe.Event) => Promise<void>

export const eventHandlers: EventHandlers = {
  // Checkout
  'checkout.session.completed': (event) => checkoutService.handleCheckoutCompleted(event.data.object),
  'checkout.session.async_payment_succeeded': (event) => checkoutService.handleAsyncPaymentSucceeded(event.data.object),
  'checkout.session.async_payment_failed': (event) => checkoutService.handleAsyncPaymentFailed(event.data.object),
  'checkout.session.expired': (event) => checkoutService.handleCheckoutExpired(event.data.object),

  // Payments (useful for the admin)
  'charge.refunded': (event) => paymentsService.handleChargeRefunded(event.data.object),
  'payment_intent.payment_failed': (event) => paymentsService.handlePaymentFailed(event.data.object),
  'charge.dispute.created': (event) => paymentsService.handleDisputeCreated(event.data.object),

  // Catalog changes made in the Stripe Dashboard
  'product.updated': (event) => catalogService.handleProductUpdated(event.data.object),
  'product.deleted': (event) => catalogService.handleProductDeleted(event.data.object),
  'price.created': (event) => catalogService.handlePriceCreated(event.data.object),
}

// The event types to enable on the webhook endpoint in the Stripe Dashboard
export const handledEventTypes = Object.keys(eventHandlers)
