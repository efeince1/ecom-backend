# ecom-backend

Node.js + Express backend for the **MiniCommerce** e-commerce app.
It receives **Stripe webhooks**, verifies them and routes each event to a service.

> Lesson 42: services are placeholders. They only log what they would do.
> The database and email connections come in the next lessons.

## Tech stack

Express 4 · TypeScript · Stripe Node SDK · Pino · Jest + Supertest · ESLint + Prettier · Husky · GitHub Actions

## Routes

| Method | Path | Description |
|---|---|---|
| GET | `/ping` | Health check, returns `pong` |
| POST | `/v1/stripe/webhooks` | Stripe webhook endpoint (raw body + signature verification) |

### Webhook responses

| Situation | Status |
|---|---|
| Missing / invalid signature, or body is not raw JSON | `400` |
| Event handled successfully | `200 { received: true }` |
| Event type not handled by this app | `200` (so Stripe does not retry) |
| A service throws | `500` (so Stripe retries the event later) |

## Handled events

| Event | Service | What it will do |
|---|---|---|
| `checkout.session.completed` | checkout | Fulfill the order (if paid) |
| `checkout.session.async_payment_succeeded` | checkout | Fulfill a delayed payment |
| `checkout.session.async_payment_failed` | checkout | Mark the order as failed |
| `checkout.session.expired` | checkout | Clean up an abandoned checkout |
| `charge.refunded` | payments | Mark the order as refunded |
| `payment_intent.payment_failed` | payments | Record the failed payment |
| `charge.dispute.created` | payments | Alert the admin about a dispute |
| `product.updated` | catalog | Sync the product (via `metadata.mongoId`) |
| `product.deleted` | catalog | Deactivate the product |
| `price.created` | catalog | Sync the new price |

The table lives in `src/resources/stripe/webhooks/handlers.ts`. To handle a new event,
add it there **and** to the `stripe:listen` script (a test checks they stay in sync).

## Project structure

```
src/
  app.ts                         Express app (helmet, routes, error handling)
  server.ts                      Starts the server
  common/                        env, config (fail-fast), logger, stripe client
  middlewares/                   unknownEndpoint, errorHandler
  resources/stripe/webhooks/     routes, controller, event → handler table
  services/
    checkout/                    fulfillCheckout + checkout session events
    payments/                    refunds, failed payments, disputes
    catalog/                     product and price sync
tests/
  setup-env.ts                   Fake env values for tests
  __tests__/                     health, webhooks, checkout service
```

## Getting started

Requirements: Node.js 20+, a Stripe account (test mode) and the [Stripe CLI](https://docs.stripe.com/stripe-cli).

```bash
npm install
cp .env.example .env
```

Fill in `.env`:

| Variable | Where to get it |
|---|---|
| `STRIPE_SECRET_KEY` | Stripe Dashboard → Developers → API keys (`sk_test_...`) |
| `STRIPE_WEBHOOK_SECRET` | `stripe listen --print-secret` (`whsec_...`) |
| `DATABASE_URL` | The same MongoDB Atlas connection string as ecom-app (`mongodb+srv://...`) |

The app refuses to start if one of them is missing.

## Database

The backend shares the **MongoDB Atlas** database with ecom-app (same `DATABASE_URL`).

`prisma/schema.prisma` is a copy of the models this backend needs (Product, Order, the enums and the
embedded types). **ecom-app owns the schema.**

When a model changes in ecom-app:

1. Copy the changed blocks into `prisma/schema.prisma` unchanged.
2. Run `npx prisma generate`.
3. Run the tests (`npm test`).

Never run `prisma db push` from this repo: the indexes are created from ecom-app.

`npx prisma studio` opens a browser view of the data.

## Running locally with Stripe CLI

```bash
# Terminal 1: the API
npm run dev

# Terminal 2: forward Stripe events to the API
stripe login          # once
npm run stripe:listen

# Terminal 3: send test events
stripe trigger checkout.session.completed
stripe trigger charge.refunded
stripe trigger payment_intent.payment_failed
```

Or pay in the MiniCommerce app with test card `4242 4242 4242 4242`.

## Tests

```bash
npm test
npm run test-coverage
```

Tests need no network, no Stripe CLI and no real keys: valid signatures are generated locally
with `stripe.webhooks.generateTestHeaderString`, and Stripe calls are mocked.

## Production webhook (later)

1. Deploy the API.
2. Stripe Dashboard → Developers → Webhooks → **Add endpoint**: `https://<your-domain>/v1/stripe/webhooks`
3. Subscribe only to the events in the table above.
4. Put that endpoint's signing secret in `STRIPE_WEBHOOK_SECRET` on the server.
   It is **different** from the CLI secret.

## Security notes

- Every webhook is signature-verified; there is no way to skip it.
- The webhook route reads the raw body itself (`express.raw`), so the signature stays valid.
- No customer personal data is logged; only IDs, amounts and event types.
- `.env` is never committed; `.env.example` holds placeholders only.
