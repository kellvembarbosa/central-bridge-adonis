import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { CentralApiError, CentralClient } from '../src/client.ts'
import { emailToWire, type SendEmailInput } from '../src/emails.ts'
import { existsSync, readFileSync } from 'node:fs'
import { TOKEN } from './helpers.ts'

interface Vectors {
  send_input: Omit<SendEmailInput, 'attachments'> & {
    attachments: { filename: string; content: string }[]
  }
  send_wire: unknown
  email_wire: unknown
  email_parsed: unknown
}
// Standalone repo: ./test-vectors. Monorepo: ../bridge-test-vectors (canonical).
const local = new URL('../test-vectors/email.json', import.meta.url)
const canonical = new URL('../../bridge-test-vectors/email.json', import.meta.url)
const vectors = JSON.parse(readFileSync(existsSync(local) ? local : canonical, 'utf8')) as Vectors
const input: SendEmailInput = {
  ...vectors.send_input,
  attachments: vectors.send_input.attachments.map((file) => ({
    ...file,
    content: new TextEncoder().encode(file.content),
  })),
}

function clientWith(respond: () => Response) {
  const calls: { url: URL; init: RequestInit }[] = []
  const client = new CentralClient({
    baseUrl: 'https://central.test',
    token: TOKEN,
    product: 'demo',
    fetch: (async (url: URL, init: RequestInit) => {
      calls.push({ url, init })
      return respond()
    }) as typeof fetch,
  })
  return { client, calls }
}

describe('e-mails (bridge-test-vectors/email.json)', () => {
  it('maps both ways and carries the idempotency key', async () => {
    const { client, calls } = clientWith(() =>
      Response.json({ data: vectors.email_wire }, { status: 201 })
    )
    assert.deepEqual(await client.sendEmail(input, 'k-1'), vectors.email_parsed)
    assert.equal(calls[0].init.method, 'POST')
    assert.equal(calls[0].url.pathname, '/api/v1/emails')
    assert.equal((calls[0].init.headers as Record<string, string>)['X-Idempotency-Key'], 'k-1')
    assert.deepEqual(JSON.parse(calls[0].init.body as string), vectors.send_wire)
  })

  it('encodes a file bigger than one piece', () => {
    const content = new Uint8Array(100_000).map((_, i) => i % 256)
    const wire = emailToWire({ ...input, attachments: [{ filename: 'a.pdf', content }] })
    const [file] = wire.attachments as { content: string }[]
    assert.deepEqual(new Uint8Array(Buffer.from(file.content, 'base64')), content)
  })

  it('an e-mail that did not leave is email_failed', async () => {
    const error = { code: 'email_failed', message: 'O e-mail não foi enviado.' }
    const { client } = clientWith(() => Response.json({ error }, { status: 502 }))
    await assert.rejects(
      client.sendEmail(input, 'k'),
      (e) => e instanceof CentralApiError && e.code === 'email_failed' && e.status === 502
    )
  })
})
