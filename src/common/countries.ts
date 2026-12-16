const regionNames = new Intl.DisplayNames('en', { type: 'region' })

/**
 * "DE" -> "Germany", "TR" -> "Türkiye". Stripe stores shipping countries as ISO codes.
 * Anything that is not a known two-letter code comes back unchanged: DisplayNames throws on
 * text like "Germany" and answers "Unknown Region" for "ZZ". Same rule as in ecom-app.
 */
export function formatCountry(code: string): string {
  if (!/^[a-z]{2}$/i.test(code)) return code

  try {
    const name = regionNames.of(code.toUpperCase())
    return name && name !== code.toUpperCase() && name !== 'Unknown Region' ? name : code
  } catch {
    return code
  }
}
