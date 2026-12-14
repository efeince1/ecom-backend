// What we log about an error: only these fields, never the whole error object.
// Some libraries attach customer data (email, name, address) to their errors:
// - Stripe puts the request body on its signature errors (error.payload)
// - Prisma prints the query arguments in the message of its validation errors
export function serializeError(error: unknown) {
  if (!(error instanceof Error)) {
    return { type: typeof error, message: 'A value that is not an Error was thrown' }
  }

  const type = error.constructor.name
  const { code } = error as { code?: unknown }
  // The stack starts with the message, so keep only its "at file:line" lines
  const stack = error.stack
    ?.split('\n')
    .filter((line) => /^\s+at /.test(line))
    .join('\n')

  return {
    type,
    message:
      type === 'PrismaClientValidationError'
        ? 'Invalid query arguments (hidden: can hold customer data)'
        : error.message,
    ...(typeof code === 'string' && { code }),
    stack,
  }
}
