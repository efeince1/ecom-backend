// Load env variables before anything else
import './common/env'

import express, { Application, Request, Response } from 'express'
import helmet from 'helmet'
import unknownEndpoint from './middlewares/unknownEndpoint'
import errorHandler from './middlewares/errorHandler'

const app: Application = express()

// Security headers (also removes the X-Powered-By header)
app.use(helmet())

// Health check
app.get('/ping', (req: Request, res: Response) => {
  res.status(200).send('pong')
})

// Stripe webhooks: added in step 4 (they need the RAW body, so no JSON parser here)

// Handle unknown endpoints
app.use('*', unknownEndpoint)

// Handle errors (must be the last middleware)
app.use(errorHandler)

export default app
