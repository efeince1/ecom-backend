// Fake values so the app can load in tests (locally and in GitHub Actions).
// Tests never call the real Stripe API; webhook signatures are checked locally.
process.env.STRIPE_SECRET_KEY = 'sk_test_fake_key_for_tests'
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_fake_secret_for_tests'
// Creating a PrismaClient does not connect: tests never need a database and keep mocking Prisma
process.env.DATABASE_URL = 'mongodb://localhost:27017/minicommerce-test'

// Keep the test output clean (Pino supports "silent")
process.env.LOG_LEVEL = 'silent'
