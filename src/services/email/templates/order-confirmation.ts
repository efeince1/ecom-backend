import type { Address, Currency, Order, OrderItem } from '@prisma/client'
import { formatCountry } from '../../../common/countries'
import { formatDate } from '../../../common/dates'
import escapeHtml from '../escape-html'

export type OrderConfirmationData = Pick<
  Order,
  'id' | 'createdAt' | 'amountTotal' | 'currency' | 'shippingName' | 'shippingAddress'
> & {
  items: Pick<OrderItem, 'name' | 'quantity' | 'priceCents'>[]
}

const FOOTER = 'You receive this email because you placed an order at MiniCommerce.'

// Same rule as in ecom-app: "#E059A519"
function shortOrderId(id: string) {
  return `#${id.slice(-8).toUpperCase()}`
}

function formatPrice(priceCents: number, currency: Currency) {
  return new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(priceCents / 100)
}

// The address as printable lines, without the empty ones
function addressLines(address: Address | null): string[] {
  if (!address) return []

  return [address.line1, address.line2, `${address.postalCode} ${address.city}`, formatCountry(address.country)]
    .map((line) => line?.trim())
    .filter((line) => Boolean(line))
}

/**
 * Builds the order confirmation email. A pure function: it reads no config and sends nothing.
 * Product names, the customer's name and the address are user input: every value is escaped in the html.
 */
export function buildOrderConfirmationEmail(order: OrderConfirmationData, appBaseUrl: string) {
  const orderNumber = shortOrderId(order.id)
  const orderDate = formatDate(order.createdAt)
  const orderUrl = `${appBaseUrl}/orders/${order.id}`
  const shippingName = order.shippingName?.trim()
  const greeting = shippingName ? `Hello ${shippingName},` : 'Hello,'
  // The amount Stripe charged, not a sum of the items
  const total = formatPrice(order.amountTotal, order.currency)
  const items = order.items.map((item) => ({
    name: item.name,
    quantityAndPrice: `${item.quantity} × ${formatPrice(item.priceCents, order.currency)}`,
    lineTotal: formatPrice(item.priceCents * item.quantity, order.currency),
  }))
  const address = addressLines(order.shippingAddress)
  const recipientLines = shippingName ? [shippingName, ...address] : address

  const subject = `Your MiniCommerce order ${orderNumber} is confirmed`

  return {
    subject,
    html: buildHtml(),
    text: buildText(),
  }

  // Email clients ignore most CSS: table layout, inline styles only, no images
  function buildHtml() {
    const itemRows = items
      .map(
        (item) => `
                <tr>
                  <td style="padding:12px 12px 12px 0;border-bottom:1px solid #e4e4e7;word-break:break-word;overflow-wrap:anywhere;">
                    ${escapeHtml(item.name)}<br>
                    <span style="color:#71717a;font-size:14px;">${escapeHtml(item.quantityAndPrice)}</span>
                  </td>
                  <td width="110" align="right" valign="top" style="padding:12px 0;border-bottom:1px solid #e4e4e7;">${escapeHtml(item.lineTotal)}</td>
                </tr>`,
      )
      .join('')

    const addressSection =
      address.length > 0
        ? `
              <h2 style="margin:24px 0 8px;font-size:16px;">Shipping address</h2>
              <p style="margin:0;word-break:break-word;overflow-wrap:anywhere;">${recipientLines.map(escapeHtml).join('<br>')}</p>`
        : ''

    return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escapeHtml(subject)}</title>
  </head>
  <body style="margin:0;padding:0;background-color:#f4f4f5;">
    <div style="display:none;max-height:0;overflow:hidden;">Thank you for your order ${escapeHtml(orderNumber)}. Total: ${escapeHtml(total)}</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f4f4f5;">
      <tr>
        <td align="center" style="padding:24px 12px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background-color:#ffffff;border-radius:8px;">
            <tr>
              <td align="left" style="padding:24px;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.5;color:#18181b;">
              <h1 style="margin:0 0 16px;font-size:22px;">Your order is confirmed</h1>
              <p style="margin:0 0 8px;word-break:break-word;overflow-wrap:anywhere;">${escapeHtml(greeting)}</p>
              <p style="margin:0 0 16px;">Thank you for your order. Here is a summary.</p>
              <p style="margin:0 0 16px;">Order number: <strong>${escapeHtml(orderNumber)}</strong><br>Order date: ${escapeHtml(orderDate)}</p>
              <table width="100%" cellpadding="0" cellspacing="0" border="0" style="table-layout:fixed;font-size:16px;line-height:1.5;">${itemRows}
                <tr>
                  <td style="padding:12px 12px 12px 0;"><strong>Total</strong></td>
                  <td width="110" align="right" style="padding:12px 0;"><strong>${escapeHtml(total)}</strong></td>
                </tr>
              </table>${addressSection}
              <p style="margin:28px 0;"><a href="${escapeHtml(orderUrl)}" style="display:inline-block;padding:12px 24px;background-color:#18181b;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:bold;">View your order</a></p>
              <p style="margin:0;color:#71717a;font-size:13px;">${escapeHtml(FOOTER)}</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>
`
  }

  // Plain text has no markup to protect, so nothing is escaped here
  function buildText() {
    const itemLines = items.map((item) => `- ${item.name}\n  ${item.quantityAndPrice} = ${item.lineTotal}`)

    const sections = [
      greeting,
      'Thank you for your order. Here is a summary.',
      `Order number: ${orderNumber}\nOrder date: ${orderDate}`,
      itemLines.join('\n'),
      `Total: ${total}`,
      address.length > 0 ? `Shipping address:\n${recipientLines.join('\n')}` : '',
      `View your order: ${orderUrl}`,
      FOOTER,
    ]

    return `${sections.filter((section) => section !== '').join('\n\n')}\n`
  }
}
