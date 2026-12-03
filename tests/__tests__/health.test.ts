import supertest from 'supertest'
import app from '../../src/app'

const request = supertest(app)

describe('Health check', () => {
  test('GET /ping responds with pong', async () => {
    const response = await request.get('/ping')

    expect(response.status).toBe(200)
    expect(response.text).toBe('pong')
  })

  test('Unknown routes respond with 404', async () => {
    const response = await request.get('/does-not-exist')

    expect(response.status).toBe(404)
    expect(response.body).toEqual({ error: 'unknown endpoint' })
  })
})
