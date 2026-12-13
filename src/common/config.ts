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

// Like requireEnv, for a web address. Returned without a trailing slash, so paths can be appended
function requireUrlEnv(name: string): string {
  const value = requireEnv(name)

  if (!/^https?:\/\//.test(value) || !URL.canParse(value)) {
    throw new Error(`Environment variable ${name} should be a valid http(s) URL. Check for a copy-paste mistake.`)
  }

  return value.replace(/\/+$/, '')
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
  email: {
    resendApiKey: requireEnv('RESEND_API_KEY', 're_'),
    from: requireEnv('EMAIL_FROM'),
    appBaseUrl: requireUrlEnv('APP_BASE_URL'),
  },
}

export default config
