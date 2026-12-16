import Stripe from 'stripe'
import logger from '../../common/logger'

// MiniCommerce stores our MongoDB id on each Stripe product as metadata.mongoId (Lesson 40)

/*
 * These catalog events are only logged, on purpose. The catalog is managed in the ecom-app admin,
 * which writes MongoDB and Stripe itself, so this service never changes products or prices.
 * The logs keep a record of changes made directly in the Stripe Dashboard.
 */

async function handleProductUpdated(product: Stripe.Product) {
  logger.info(
    { productId: product.id, mongoId: product.metadata.mongoId, productName: product.name, active: product.active },
    'Product updated in Stripe (logged only, the catalog is managed in ecom-app)',
  )
}

async function handleProductDeleted(product: Stripe.Product) {
  logger.warn(
    { productId: product.id, mongoId: product.metadata.mongoId },
    'Product deleted in Stripe (logged only, the catalog is managed in ecom-app)',
  )
}

async function handlePriceCreated(price: Stripe.Price) {
  logger.info(
    { priceId: price.id, productId: price.product, unitAmount: price.unit_amount, currency: price.currency },
    'Price created in Stripe (logged only, the catalog is managed in ecom-app)',
  )
}

export default {
  handleProductUpdated,
  handleProductDeleted,
  handlePriceCreated,
}
