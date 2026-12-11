import { PrismaClient } from '@prisma/client'
// Importing config validates DATABASE_URL at startup (fail fast with a clear message)
import './config'

// One client for the whole app: Node caches modules, so every import gets this same instance
const prisma = new PrismaClient()

export default prisma
