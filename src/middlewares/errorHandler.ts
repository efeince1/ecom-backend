import { NextFunction, Request, Response } from 'express'
import logger from '../common/logger'

// Errors from express.json() (body-parser) carry an HTTP status and a type
interface HttpError extends Error {
  status?: number
  statusCode?: number
  type?: string
}

// Express recognizes an error handler by its FOUR parameters, so `next` must stay
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const errorHandler = (err: HttpError, req: Request, res: Response, next: NextFunction) => {
  // The body is not valid JSON
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Request body is not valid JSON' })
  }

  // The body is larger than REQUEST_LIMIT
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request body is too large' })
  }

  const status = err.status ?? err.statusCode ?? 500

  if (status >= 500) {
    // Log the full error on the server, but never send details to the client
    logger.error({ err, method: req.method, url: req.originalUrl }, 'Unhandled error')
    return res.status(500).json({ error: 'Internal server error' })
  }

  res.status(status).json({ error: err.message })
}

export default errorHandler
