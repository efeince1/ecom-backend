# ecom-backend

The **Stripe webhook service** of MiniCommerce (Express 4 + TypeScript).
It verifies Stripe events, writes orders and stock to MongoDB and emails the order confirmation.

The Next.js app (ecom-app) owns the database schema. This service uses the **same MongoDB
database** through a copy of the models it needs.

## Endpoint

`POST /v1/stripe/webhooks`: reads the raw body, and the Stripe signature is always required.

| Situation | Response |
|---|---|
| Missing or invalid signature | `400` |
| Event handled | `200 { received: true }` |
| Event type we do not handle | `200` (so Stripe does not retry) |
| Handling fails (e.g. database error) | `500` (so Stripe retries the event later) |

`GET /ping` is a health check that returns `pong`.

## Handled events

| Event | Effect on the order |
|---|---|
| `checkout.session.completed` | Creates the order: `PAID` (stock decreased, confirmation email sent) if paid, else `PENDING` (no email) |
| `checkout.session.async_payment_succeeded` | `PENDING` → `PAID`, decreases the stock and sends the confirmation email (creates the order if it does not exist yet) |
| `checkout.session.async_payment_failed` | `PENDING` → `CANCELLED` (no stock change) |
| `checkout.session.expired` | Logged only: an unpaid, expired session has no order |
| `charge.refunded` (full) | → `REFUNDED` (stock not restored) |
| `charge.refunded` (partial) | Status unchanged, `needsReview: true` |
| `charge.dispute.created` | `needsReview: true` |
| `payment_intent.payment_failed` | Logged only (happens during checkout, before any order exists) |

### Catalog events

| Event | Effect |
|---|---|
| `product.updated` | Logged only for now, no effect on orders |
| `product.deleted` | Logged only for now, no effect on orders |
| `price.created` | Logged only for now, no effect on orders |

The table lives in `src/resources/stripe/webhooks/handlers.ts`. To handle a new event, add it there
**and** to the `stripe:listen` script (a test checks that they stay in sync).

## Order status flow

```
PENDING → PAID → SHIPPED → DELIVERED
PENDING → CANCELLED
PAID    → REFUNDED
```

`SHIPPED` and `DELIVERED` are set by the admin in ecom-app; all other statuses come from Stripe events.

## Design decisions

- One order per Checkout Session: `stripeSessionId` is unique, duplicate events are skipped.
- Line items are matched by Stripe **product** id (not price id); prices are taken from Stripe.
- The order and the stock change are saved in one transaction.
- Stock is decreased only when the payment is confirmed (`PAID`).
- Every status update requires the current status, so repeated or late events change nothing.
- Events may arrive out of order (e.g. `async_payment_succeeded` before `completed`).
- A refund does not restore stock: it does not mean the item came back (the admin fixes stock by hand).
- Negative stock, unknown products, partial refunds and disputes set `needsReview`.

## Order confirmation email

Sent with [Resend](https://resend.com) when an order is `PAID`: right after a card payment, or when a
delayed payment succeeds. `PENDING` and `CANCELLED` orders get no email.

- **One email per order.** Before sending, the service claims the order by filling
  `confirmationEmailSentAt` in one atomic update that only matches an empty field (`null`, or never
  written: in MongoDB these are two different cases). Of two simultaneous events, only one gets the claim.
  If sending fails, the claim is released.
- **Second lock:** the Resend idempotency key `order-confirmation/<orderId>`.
- **The webhook result never depends on the email.** The email is sent after the order is committed, and a
  failure is only logged. To retry it, resend the `checkout.session.completed` event (also for a delayed
  payment): `stripe events resend evt_...`
- **Trade-off: at most once.** If the server crashes between the claim and the send, the customer gets no
  email, but never two.
- **Limitation:** with Resend's test domain (`onboarding@resend.dev`), emails are delivered only to the
  Resend account owner's address. Other recipients get a `403`, which is logged. With a verified domain,
  only `EMAIL_FROM` changes.

`npm run email:preview` writes a sample email to `tmp/` (HTML and plain text). It needs no `.env` and
sends nothing.

## Database

The service shares the **MongoDB Atlas** database with ecom-app (same `DATABASE_URL`).

`prisma/schema.prisma` is a copy of the models this service needs (Product, Order, the enums and the
embedded types), **without the User model**. ecom-app owns the schema.

When a model changes in ecom-app:

1. Copy the changed blocks into `prisma/schema.prisma` unchanged.
2. Run `npx prisma generate`.
3. Run the tests (`npm test`).

**Never run `prisma db push` from this repository**: the schema and its indexes are managed from ecom-app.

`npx prisma studio` opens a browser view of the data.

## Environment variables

| Variable | Purpose | Where to get it |
|---|---|---|
| `PORT` | HTTP port (default `8000`) | Your choice; hosting platforms set it |
| `NODE_ENV` | `development` or `production` (default `development`) | Your choice |
| `STRIPE_SECRET_KEY` | Stripe API key (`sk_test_...`) | Stripe Dashboard → Developers → API keys (test mode) |
| `STRIPE_WEBHOOK_SECRET` | Verifies webhook signatures (`whsec_...`) | Local: printed by `stripe listen`. Production: the webhook endpoint's signing secret |
| `DATABASE_URL` | MongoDB connection string | The same value as in ecom-app (MongoDB Atlas) |
| `RESEND_API_KEY` | Resend API key (`re_...`) | Resend Dashboard → API Keys |
| `EMAIL_FROM` | Sender of the emails, e.g. `MiniCommerce <onboarding@resend.dev>` | Resend's test domain, or your verified domain |
| `APP_BASE_URL` | Public URL of ecom-app, used for the links in emails | Local: `http://localhost:3000`. Production: the deployed ecom-app |
| `APP_ID` | Name shown in the logs (default `app`) | Your choice, e.g. `ecom-backend` |
| `LOG_LEVEL` | Pino log level (default `info`; `silent` in tests) | Your choice: `debug`, `info`, `warn`... |

`APP_ID` and `LOG_LEVEL` are read by `src/common/logger.ts`, all others by `src/common/config.ts`.
Only `PORT`, `NODE_ENV`, `APP_ID` and `LOG_LEVEL` are optional: the app refuses to start if any other
variable is missing or malformed.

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

`npm run stripe:listen` forwards exactly the events in the handler table to
`localhost:8000/v1/stripe/webhooks` (a test keeps the script and the table in sync).
It prints a `whsec_...` value: put it in `STRIPE_WEBHOOK_SECRET` and restart the server.

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` | Starts the server with nodemon (TypeScript, auto-restart) |
| `npm run build` | Compiles to `dist/` |
| `npm start` | Runs the compiled server (`dist/server.js`) |
| `npm run lint` | ESLint + Prettier checks |
| `npm test` | Unit tests (Jest) |
| `npm run email:preview` | Writes a sample order confirmation email to `tmp/` |

Never run `prisma db push` from this repository (see [Database](#database)).

## Testing

Unit tests mock Prisma, Stripe and Resend: no network, no database and no real keys are needed. Valid webhook
signatures are generated locally with `stripe.webhooks.generateTestHeaderString`.

```bash
npm test
npm run test-coverage
```

### Manual check

With `npm run dev`, `npm run stripe:listen` and ecom-app running:

- [ ] A purchase with test card `4242 4242 4242 4242` creates a `PAID` order and decreases the stock.
- [ ] `stripe events resend evt_...` (the `checkout.session.completed` event) creates no second order.
- [ ] A partial refund in the Stripe Dashboard sets `needsReview: true` (status stays `PAID`).
- [ ] Refunding the rest sets the order to `REFUNDED` (stock unchanged).
- [ ] A request with a fake signature returns `400`:
      `curl -i -X POST localhost:8000/v1/stripe/webhooks -H "Stripe-Signature: t=1,v1=fake" -d "{}"`

## Deployment

Live on [Render](https://render.com): https://minicommerce-backend.onrender.com (`GET /ping` → `pong`).

The free plan sleeps after 15 minutes without traffic, so the first request can take up to about a
minute. If a webhook times out meanwhile, Stripe retries it.

### Render settings

| Setting | Value |
|---|---|
| Type | Web Service, Node 22 |
| Build command | `npm ci --include=dev && npm run build` |
| Start command | `node dist/server.js` |
| Health check path | `/ping` |
| Auto deploy | From `main` |

`--include=dev` is required: with `NODE_ENV=production`, npm skips the devDependencies, and the build
needs `tsc` from there.

### Environment variables in Render

The same names as in [Environment variables](#environment-variables), except `PORT`, which Render sets.
These differ from the local values:

- `NODE_ENV`: `production`
- `APP_BASE_URL`: the storefront, `https://ecom-app-sandy-one.vercel.app`
- `RESEND_API_KEY`: a separate key for production
- `STRIPE_WEBHOOK_SECRET`: the signing secret of the Stripe webhook endpoint, not the one printed by the CLI

### Stripe webhook endpoint

Created in the Stripe Dashboard, in test mode:

- URL: `https://minicommerce-backend.onrender.com/v1/stripe/webhooks`
- Events: the same 10 as in the `stripe:listen` script
- Payload style: snapshot (the handlers need the full object, not a thin event)

Its signing secret goes into `STRIPE_WEBHOOK_SECRET` in Render.

### MongoDB Atlas

Network Access must allow connections from Render. The free plan has no fixed outbound IP addresses.

### Good to know

- Do not run `npm run stripe:listen` during live tests: the local service would handle the same events and
  write to the same database.
- Logs are JSON and contain no customer data: errors are serialized without request bodies.

## Security notes

- Every webhook is signature-verified; there is no way to skip it.
- No customer personal data (email, name, address) is logged; only ids, amounts and statuses.
- `.env` is never committed; `.env.example` has empty values only.
