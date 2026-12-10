// Load env variables before reading them
import './env'

// Throws a clear error at startup instead of failing later in a webhook
function requireEnv(name: string, expectedPrefix?: string): string {
  const value = process.env[name]

  if (!value) {
    throw new Error(`Missing environment variable ${name}. Copy .env.example to .env and fill it in.`)
  }
  if (expectedPrefix && !value.startsWith(expectedPrefix)) {
    throw new Error(
      `Environment variable ${name} should start with "${expectedPrefix}". Check for a copy-paste mistake.`,
    )
  }

  return value
}

const config = {
  port: Number(process.env.PORT) || 8000,
  nodeEnv: process.env.NODE_ENV || 'development',
  stripe: {
    secretKey: requireEnv('STRIPE_SECRET_KEY', 'sk_'),
    webhookSecret: requireEnv('STRIPE_WEBHOOK_SECRET', 'whsec_'),
  },
  database: {
    url: requireEnv('DATABASE_URL', 'mongodb'),
  },
}

export default config
