import Stripe from 'stripe'
import config from './config'

// One Stripe client for the whole app
const stripe = new Stripe(config.stripe.secretKey)

export default stripe
