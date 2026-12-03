import express, { Router } from 'express'
import controller from './controller'

const router: Router = Router()

// Stripe signs the RAW body, so this route must receive a Buffer, not parsed JSON.
// express.raw only runs for this route, so other routes are not affected.
router.post('/', express.raw({ type: 'application/json', limit: '1mb' }), controller.receiveEvent)

export default router
