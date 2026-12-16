import escapeHtml from '../../src/services/email/escape-html'
import {
  buildOrderConfirmationEmail,
  OrderConfirmationData,
} from '../../src/services/email/templates/order-confirmation'

const APP_BASE_URL = 'https://shop.example.com'

const order: OrderConfirmationData = {
  id: '6b1bd6f090295dbbe059a519',
  createdAt: new Date('2026-12-11T12:00:00Z'),
  // The items add up to 49.97: the email must show the charged amount
  amountTotal: 4497,
  currency: 'EUR',
  shippingName: 'Jane Doe',
  shippingAddress: { line1: 'Main Street 1', line2: 'Floor 2', city: 'Berlin', postalCode: '10115', country: 'DE' },
  items: [
    { name: 'Mug', quantity: 2, priceCents: 1999 },
    { name: 'Shirt', quantity: 1, priceCents: 999 },
  ],
}

function build(overrides: Partial<OrderConfirmationData> = {}) {
  return buildOrderConfirmationEmail({ ...order, ...overrides }, APP_BASE_URL)
}

describe('buildOrderConfirmationEmail', () => {
  test('has the short order id in the subject', () => {
    expect(build().subject).toBe('Your MiniCommerce order #E059A519 is confirmed')
  })

  test.each(['html', 'text'] as const)('shows the whole order in the %s version', (version) => {
    const content = build()[version]

    expect(content).toContain('Hello Jane Doe,')
    expect(content).toContain('#E059A519')
    expect(content).toContain('11 December 2026')
    expect(content).toContain('Mug')
    expect(content).toContain('2 × €19.99')
    expect(content).toContain('€39.98')
    expect(content).toContain('Shirt')
    expect(content).toContain('1 × €9.99')
    for (const line of ['Main Street 1', 'Floor 2', '10115 Berlin', 'Germany']) {
      expect(content).toContain(line)
    }
    expect(content).toContain('You receive this email because you placed an order at MiniCommerce.')
  })

  test.each(['html', 'text'] as const)('takes the total from amountTotal in the %s version', (version) => {
    const content = build()[version]

    expect(content).toContain('€44.97')
    expect(content).not.toContain('€49.97')
  })

  test('escapes an item name in the html and keeps it as is in the text', () => {
    const name = '<img src=x onerror=alert(1)>'
    const { html, text } = build({ items: [{ name, quantity: 1, priceCents: 999 }] })

    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(text).toContain(name)
  })

  test('escapes the shipping name and the address in the html', () => {
    const link = '<a href="https://evil.example">Confirm your payment</a>'
    const { html } = build({
      shippingName: link,
      shippingAddress: { line1: link, line2: link, city: link, postalCode: link, country: link },
    })

    expect(html).not.toContain('<a href="https://evil.example"')
    // The only real link is our own button
    expect(html.match(/<a /g)).toHaveLength(1)
    expect(html).toContain('&lt;a href=&quot;https://evil.example&quot;&gt;')
  })

  test('links to the order page in both versions', () => {
    const { html, text } = build()

    expect(html).toContain(`href="${APP_BASE_URL}/orders/${order.id}"`)
    expect(text).toContain(`View your order: ${APP_BASE_URL}/orders/${order.id}`)
  })

  test('skips the missing name and address', () => {
    const { html, text } = build({ shippingName: null, shippingAddress: null })

    for (const content of [html, text]) {
      expect(content).toContain('Hello,')
      expect(content).not.toContain('Shipping address')
      expect(content).not.toMatch(/undefined|null/)
    }
  })

  test('skips empty address lines', () => {
    const { html, text } = build({
      shippingAddress: { line1: 'Main Street 1', line2: null, city: '', postalCode: '', country: 'DE' },
    })

    expect(html).toContain('Jane Doe<br>Main Street 1<br>Germany</p>')
    expect(text).toContain('Jane Doe\nMain Street 1\nGermany\n')
    expect(html + text).not.toMatch(/undefined|null/)
  })

  // Same rules as the storefront: the shop's time zone and the country by name
  test.each(['html', 'text'] as const)('shows the Stockholm date and the country name in the %s version', (version) => {
    const content = build({ createdAt: new Date('2026-03-10T23:30:00Z') })[version]

    expect(content).toContain('11 March 2026')
    expect(content).not.toContain('10 March 2026')
    expect(content).toContain('Germany')
    expect(content).not.toMatch(/\bDE\b/)
  })

  test('keeps a country it does not know as it is', () => {
    const { html, text } = build({
      shippingAddress: { line1: 'Main Street 1', line2: null, city: 'Berlin', postalCode: '10115', country: 'ZZ' },
    })

    expect(html).toContain('Berlin<br>ZZ</p>')
    expect(text).toContain('Berlin\nZZ\n')
  })
})

describe('escapeHtml', () => {
  test.each([
    ['&', '&amp;'],
    ['<', '&lt;'],
    ['>', '&gt;'],
    ['"', '&quot;'],
    ["'", '&#39;'],
  ])('escapes %s', (character, escaped) => {
    expect(escapeHtml(character)).toBe(escaped)
  })

  test('escapes every occurrence, once', () => {
    expect(escapeHtml('<b>Salt & "Pepper"</b>')).toBe('&lt;b&gt;Salt &amp; &quot;Pepper&quot;&lt;/b&gt;')
    expect(escapeHtml('&lt;')).toBe('&amp;lt;')
  })

  test('leaves other characters alone', () => {
    expect(escapeHtml('Çay bardağı 2 × €19.99')).toBe('Çay bardağı 2 × €19.99')
  })
})
