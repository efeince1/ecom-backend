// Load and validate the configuration first: the app won't start with missing env variables
import config from './common/config'

import * as os from 'os'
import app from './app'
import logger from './common/logger'
import prisma from './common/prisma'

const server = app.listen(config.port, () => {
  logger.info(`up and running in ${config.nodeEnv} @: ${os.hostname()} on port ${config.port}`)
})

// Stop taking new requests, let open ones finish (e.g. a webhook), then close the database connection
function shutdown(signal: NodeJS.Signals) {
  logger.info({ signal }, 'Shutting down')
  server.close(async () => {
    await prisma.$disconnect()
    logger.info('Server and database connection closed')
    process.exit(0)
  })
  // If something keeps the server open, exit anyway after 10 seconds
  setTimeout(() => process.exit(1), 10_000).unref()
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
