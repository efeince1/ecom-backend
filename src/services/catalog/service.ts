import Stripe from 'stripe'
import logger from '../../common/logger'

// MiniCommerce stores our MongoDB id on each Stripe product as metadata.mongoId (Lesson 40)

async function handleProductUpdated(product: Stripe.Product) {
  logger.info(
    { productId: product.id, mongoId: product.metadata.mongoId, productName: product.name, active: product.active },
    'Product updated in Stripe (placeholder)',
  )
  // TODO (DB): if the change came from the Stripe Dashboard, sync name and active status to MongoDB.
  // Our own admin also triggers this event, so only write when the values really differ (no update loops).
}

async function handleProductDeleted(product: Stripe.Product) {
  logger.warn({ productId: product.id, mongoId: product.metadata.mongoId }, 'Product deleted in Stripe (placeholder)')
  // TODO (DB): deactivate the product in MongoDB so it can't be bought anymore
}

async function handlePriceCreated(price: Stripe.Price) {
  logger.info(
    { priceId: price.id, productId: price.product, unitAmount: price.unit_amount, currency: price.currency },
    'Price created in Stripe (placeholder)',
  )
  // TODO (DB): if it became the product's default price, update stripePriceId and priceCents in MongoDB
}

export default {
  handleProductUpdated,
  handleProductDeleted,
  handlePriceCreated,
}
