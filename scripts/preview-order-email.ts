// Writes the order confirmation email of a sample order to tmp/, to check it in a browser.
// Run with: npm run email:preview (needs no .env and sends nothing)
import * as fs from 'fs'
import * as path from 'path'
import { buildOrderConfirmationEmail, OrderConfirmationData } from '../src/services/email/templates/order-confirmation'

const sampleOrder: OrderConfirmationData = {
  id: '6b1bd6f090295dbbe059a519',
  // Still 10 December in UTC, already 11 December in Stockholm: the email must show 11 December
  createdAt: new Date('2026-12-10T23:30:00Z'),
  // Less than the sum of the items (103.97), e.g. after a discount: the email must show this amount
  amountTotal: 9897,
  currency: 'EUR',
  shippingName: 'Jane Doe',
  shippingAddress: { line1: 'Main Street 1', line2: null, city: 'Berlin', postalCode: '10115', country: 'DE' },
  items: [
    { name: 'Mug with <b>tags</b> & "quotes"', quantity: 2, priceCents: 1999 },
    {
      name: 'Extra long product name to check that the table does not overflow on a small phone screen, ExtraLongWordWithoutAnySpacesInsideIt',
      quantity: 1,
      priceCents: 6399,
    },
  ],
}

const outputDir = path.join(__dirname, '..', 'tmp')
const { subject, html, text } = buildOrderConfirmationEmail(sampleOrder, 'http://localhost:3000')

fs.mkdirSync(outputDir, { recursive: true })
fs.writeFileSync(path.join(outputDir, 'order-confirmation.html'), html)
fs.writeFileSync(path.join(outputDir, 'order-confirmation.txt'), text)

console.log(`Subject: ${subject}`)
console.log('Written: tmp/order-confirmation.html and tmp/order-confirmation.txt')
