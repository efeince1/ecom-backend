// Fake values so the app can load in tests (locally and in GitHub Actions).
// Tests never call the real Stripe API; webhook signatures are checked locally.
process.env.STRIPE_SECRET_KEY = 'sk_test_fake_key_for_tests'
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_fake_secret_for_tests'

// Keep the test output clean (Pino supports "silent")
process.env.LOG_LEVEL = 'silent'
