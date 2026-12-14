import pino from 'pino'
import { serializeError } from './serialize-error'

const logger = pino({
  name: process.env.APP_ID || 'app',
  level: process.env.LOG_LEVEL || 'info',
  serializers: { err: serializeError },
})

export default logger
