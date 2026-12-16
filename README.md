# ecom-backend

Stripe webhook service of MiniCommerce (Express 4 + TypeScript).

- Live: https://minicommerce-backend.onrender.com/ping (health check, returns `pong`; the service has no page at `/`)
- Storefront and admin: [ecom-app](https://github.com/efeince1/ecom-app), live at https://ecom-app-sandy-one.vercel.app

The service verifies Stripe events, writes orders and stock to MongoDB and emails the order confirmation.
It shares the MongoDB Atlas database with ecom-app, which owns the schema.

## How it fits

```mermaid
sequenceDiagram
    participant Stripe
    participant Webhook as POST /v1/stripe/webhooks
    participant Handler as Event handler
    participant DB as MongoDB
    participant Resend

    Stripe->>Webhook: event (raw body + Stripe-Signature)
    Webhook->>Webhook: verify signature (400 if invalid)
    Webhook->>Handler: event by type
    Handler->>DB: one transaction: create order + decrease stock
    DB-->>Handler: committed
    Handler->>Resend: order confirmation email (at most once)
    Resend-->>Handler: sent, or failure logged
    Handler-->>Webhook: done
    Webhook-->>Stripe: 200 received
```

The email is sent after the commit and before the response. It never throws, so a failed email does not
turn into a `500`.

| Situation | Response |
|---|---|
| Missing or invalid signature | `400` |
| Event handled, or an event type we do not handle | `200` (so Stripe does not retry) |
| Handling fails (e.g. database error) | `500` (so Stripe retries the event later) |

## Handled events

| Event | Effect |
|---|---|
| `checkout.session.completed` | Creates the order: `PAID` (stock decreased, confirmation email) if paid, else `PENDING` (no email) |
| `checkout.session.async_payment_succeeded` | `PENDING` → `PAID`, decreases the stock, sends the email (creates the order if it does not exist yet) |
| `checkout.session.async_payment_failed` | `PENDING` → `CANCELLED` (no stock change) |
| `checkout.session.expired` | Logged only: an unpaid, expired session has no order |
| `charge.refunded` (full) | → `REFUNDED` (stock not restored) |
| `charge.refunded` (partial) | Status unchanged, `needsReview: true` |
| `charge.dispute.created` | `needsReview: true` |
| `payment_intent.payment_failed` | Logged only (happens during checkout, before any order exists) |
| `product.updated` | Logged only (the catalog is managed in ecom-app) |
| `product.deleted` | Logged only (the catalog is managed in ecom-app) |
| `price.created` | Logged only (the catalog is managed in ecom-app) |

The table lives in `src/resources/stripe/webhooks/handlers.ts`. A new event must be added there **and** to
the `stripe:listen` script; a test checks that they stay in sync.

## Order status flow

```
PENDING → PAID → SHIPPED → DELIVERED
PENDING → CANCELLED
PAID    → REFUNDED
```

`SHIPPED` and `DELIVERED` are set by the admin in ecom-app; all other statuses come from Stripe events.

## Design decisions

- **Idempotency:** one order per Checkout Session. `stripeSessionId` is unique, so a repeated event is skipped.
- **One transaction:** the order and the stock change are saved together. Stock is decreased only when the
  payment is confirmed (`PAID`).
- **Current-status conditions:** every status update requires the current status in its `where` clause, so
  repeated or late events change nothing.
- **Out-of-order events:** `async_payment_succeeded` may arrive before `completed`; either one can create the order.
- **Prices from Stripe:** line items are matched by Stripe **product** id, and prices are taken from Stripe.
- **No restock on refund:** a refund does not mean the item came back; the admin fixes stock by hand.
- **needsReview:** negative stock, unknown products, partial refunds and disputes flag the order for the
  admin in ecom-app.
- **At-most-once email:** before sending, the service claims the order by filling `confirmationEmailSentAt`
  in one atomic update that only matches an empty field. If sending fails, the claim is released. The Resend
  idempotency key `order-confirmation/<orderId>` is a second lock. The webhook result never depends on the
  email. Trade-off: if the server crashes between the claim and the send, the customer gets no email, but
  never two.
- **Shop time zone and country names:** like the storefront, the email shows dates in `Europe/Stockholm`
  ("11 March 2026") and countries by name ("DE" → "Germany"); unknown codes are shown unchanged.

## Environment variables

| Variable | Purpose | Where to get it |
|---|---|---|
| `PORT` | HTTP port (default `8000`) | Optional; hosting platforms set it |
| `NODE_ENV` | `development` or `production` (default `development`) | Optional |
| `STRIPE_SECRET_KEY` | Stripe API key (`sk_test_...`) | Stripe Dashboard → Developers → API keys (test mode) |
| `STRIPE_WEBHOOK_SECRET` | Verifies webhook signatures (`whsec_...`) | Local: printed by `stripe listen`. Production: the webhook endpoint's signing secret |
| `DATABASE_URL` | MongoDB connection string | The same value as in ecom-app |
| `RESEND_API_KEY` | Resend API key (`re_...`) | Resend Dashboard → API Keys |
| `EMAIL_FROM` | Sender, e.g. `MiniCommerce <onboarding@resend.dev>` | Resend's test domain, or a verified domain |
| `APP_BASE_URL` | Public URL of ecom-app, for the links in emails | Local: `http://localhost:3000` |
| `APP_ID` | Name shown in the logs (default `app`) | Optional |
| `LOG_LEVEL` | Pino log level (default `info`) | Optional |

The app refuses to start if a required variable is missing or malformed. `.env.example` lists them all with
empty values.

## Run locally

Requirements: Node.js 22, a Stripe account in test mode and the [Stripe CLI](https://docs.stripe.com/stripe-cli).

```bash
npm install
cp .env.example .env     # then fill in the values
npm run dev

# In a second terminal
stripe login             # once
npm run stripe:listen
```

`npm run stripe:listen` forwards exactly the handled events to `localhost:8000/v1/stripe/webhooks`. It
prints a `whsec_...` value: put it in `STRIPE_WEBHOOK_SECRET` and restart the server.

### Database

`prisma/schema.prisma` is a copy of the models this service needs, **without the User model**. When a model
changes in ecom-app, copy the changed blocks unchanged, run `npx prisma generate` and run the tests.

**Never run `prisma db push` from this repository**: the schema and its indexes are managed from ecom-app.

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` | Starts the server with nodemon (auto-restart) |
| `npm run build` | Compiles to `dist/` |
| `npm start` | Runs the compiled server (`dist/server.js`) |
| `npm run lint` | ESLint + Prettier checks |
| `npm test` | Unit tests (Jest) |
| `npm run test-coverage` | Unit tests with a coverage report |
| `npm run stripe:listen` | Forwards the handled Stripe events to the local server |
| `npm run email:preview` | Writes a sample confirmation email to `tmp/` (HTML and text); needs no `.env`, sends nothing |

## Testing

94 unit tests (Jest + supertest). They mock Prisma, Stripe and Resend: no network, database or real keys
are needed. Valid webhook signatures are generated locally with `stripe.webhooks.generateTestHeaderString`.

Tests run with `TZ=UTC`, like the server on Render (set in `jest.config.js`), so the shop time zone is
really tested.

Manual check, with `npm run dev`, `npm run stripe:listen` and ecom-app running:

- [ ] A purchase with test card `4242 4242 4242 4242` creates a `PAID` order and decreases the stock.
- [ ] `stripe events resend evt_...` (the `checkout.session.completed` event) creates no second order.
- [ ] A partial refund sets `needsReview: true`; refunding the rest sets `REFUNDED` (stock unchanged).
- [ ] A fake signature returns `400`:
      `curl -i -X POST localhost:8000/v1/stripe/webhooks -H "Stripe-Signature: t=1,v1=fake" -d "{}"`

## Deployment

Live on [Render](https://render.com): https://minicommerce-backend.onrender.com/ping. Every merge to `main`
is deployed.

| Setting | Value |
|---|---|
| Type | Web Service, Node 22 |
| Build command | `npm ci --include=dev && npm run build` |
| Start command | `node dist/server.js` |
| Health check path | `/ping` |
| Auto deploy | From `main` |

`--include=dev` is required: with `NODE_ENV=production`, npm skips the devDependencies, and the build needs
`tsc`.

Render uses the same variables as above, except `PORT`, which Render sets. These differ from the local values:
`NODE_ENV=production`, `APP_BASE_URL=https://ecom-app-sandy-one.vercel.app`, a separate production
`RESEND_API_KEY`, and the endpoint's own `STRIPE_WEBHOOK_SECRET` (not the one printed by the CLI).

**Stripe webhook endpoint** (Stripe Dashboard, test mode):

- URL: `https://minicommerce-backend.onrender.com/v1/stripe/webhooks`
- Events: the same 10 as in the `stripe:listen` script
- Payload style: snapshot (the handlers need the full object)

**MongoDB Atlas:** Network Access must allow connections from Render (the free plan has no fixed outbound IPs).

Do not run `npm run stripe:listen` during live tests: the local service would handle the same events and
write to the same database.

## Security

- Every webhook is signature-verified; there is no way to skip it.
- Logs are JSON and contain no customer data (email, name, address): only ids, amounts and statuses.
  Errors are serialized without request bodies.
- `.env` is never committed; `.env.example` has empty values only.

## Known limitations

- **Render free plan sleeps** after 15 minutes without traffic: the first request can take up to about a
  minute. If a webhook times out meanwhile, Stripe retries it.
- **Resend test domain** (`onboarding@resend.dev`): emails are delivered only to the Resend account owner's
  address. Other recipients get a `403`, which is logged. With a verified domain, only `EMAIL_FROM` changes.
- **Catalog events are only logged:** changes made directly in the Stripe Dashboard are not synced to MongoDB.
- **Failed email is not retried automatically:** resend the `checkout.session.completed` event
  (`stripe events resend evt_...`) to try again.
