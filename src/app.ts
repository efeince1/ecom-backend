// Load env variables before anything else
import './common/env'

import express, { Application, Request, Response } from 'express'
import helmet from 'helmet'
import unknownEndpoint from './middlewares/unknownEndpoint'
import errorHandler from './middlewares/errorHandler'
import stripeWebhooksRouter from './resources/stripe/webhooks/routes'

const app: Application = express()

// Security headers (also removes the X-Powered-By header)
app.use(helmet())

// Health check
app.get('/ping', (req: Request, res: Response) => {
  res.status(200).send('pong')
})

// Stripe webhooks (the route reads the RAW body itself)
app.use('/v1/stripe/webhooks', stripeWebhooksRouter)

// Handle unknown endpoints
app.use('*', unknownEndpoint)

// Handle errors (must be the last middleware)
app.use(errorHandler)

export default app
