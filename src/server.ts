// Load and validate the configuration first: the app won't start with missing env variables
import config from './common/config'

import * as os from 'os'
import app from './app'
import logger from './common/logger'

app.listen(config.port, () => {
  logger.info(`up and running in ${config.nodeEnv} @: ${os.hostname()} on port ${config.port}`)
})
