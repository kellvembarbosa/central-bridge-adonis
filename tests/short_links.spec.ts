import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { CentralApiError, CentralClient } from '../src/client.ts'
import { parseShortLink, shortLinkToWire, type CreateShortLinkInput } from '../src/short_links.ts'
import { ValidationFailedError } from '../src/core/errors.ts'
import { verifySignature } from '../src/core/signature.ts'
import { existsSync, readFileSync } from 'node:fs'
import { TOKEN } from './helpers.ts'

interface Vectors {
  create_input: CreateShortLinkInput
  create_wire: unknown
  update_input: Partial<CreateShortLinkInput>
  update_wire: unknown
  link_wire: Record<string, unknown>
  link_parsed: { id: string }
  periods: unknown
}
const NOW = 1_763_200_000
// Standalone repo: ./test-vectors. Monorepo: ../bridge-test-vectors (canonical).
const local = new URL('../test-vectors/short_link.json', import.meta.url)
const canonical = new URL('../../bridge-test-vectors/short_link.json', import.meta.url)
const vectors = JSON.parse(readFileSync(existsSync(local) ? local : canonical, 'utf8')) as Vectors
const PATH = `/api/v1/short-links/${vectors.link_parsed.id}`

function clientWith(respond: () => Response) {
  const calls: { url: URL; init: RequestInit; headers: Record<string, string> }[] = []
  const client = new CentralClient({
    baseUrl: 'https://central.test',
    token: TOKEN,
    product: 'demo',
    now: () => NOW,
    fetch: (async (url: URL, init: RequestInit) => {
      calls.push({ url, init, headers: init.headers as Record<string, string> })
      return respond()
    }) as typeof fetch,
  })
  return { client, calls }
}

describe('short links (bridge-test-vectors/short_link.json)', () => {
  it('maps both ways; null clears and undefined is left out', () => {
    assert.deepEqual(shortLinkToWire(vectors.create_input), vectors.create_wire)
    assert.deepEqual(
      shortLinkToWire({ ...vectors.update_input, androidTarget: undefined }),
      vectors.update_wire
    )
    assert.deepEqual(parseShortLink(vectors.link_wire), vectors.link_parsed)
    assert.throws(
      () => parseShortLink({ ...vectors.link_wire, clicks: '7' }),
      ValidationFailedError
    )
  })

  it('signs every method; only POST carries the idempotency key', async () => {
    const data = { ...vectors.link_wire, stats_at: null, periods: vectors.periods }
    const { client, calls } = clientWith(() => Response.json({ data }))
    assert.deepEqual(await client.createShortLink(vectors.create_input, 'k-1'), vectors.link_parsed)
    assert.deepEqual(
      await client.updateShortLink(vectors.link_parsed.id, vectors.update_input),
      vectors.link_parsed
    )
    assert.deepEqual(await client.getShortLink(vectors.link_parsed.id), {
      ...vectors.link_parsed,
      statsAt: null,
      periods: vectors.periods,
    })
    assert.equal(await client.deleteShortLink(vectors.link_parsed.id), undefined)

    assert.deepEqual(
      calls.map((c) => [c.init.method, c.url.pathname, c.headers['X-Idempotency-Key']]),
      [
        ['POST', '/api/v1/short-links', 'k-1'],
        ['PATCH', PATH, undefined],
        ['GET', PATH, undefined],
        ['DELETE', PATH, undefined],
      ]
    )
    assert.deepEqual(JSON.parse(calls[1].init.body as string), vectors.update_wire)
    for (const { url, init, headers } of calls) {
      const verified = await verifySignature({
        token: TOKEN,
        method: init.method!,
        pathWithQuery: url.pathname + url.search,
        rawBody: (init.body as string) ?? '',
        timestamp: headers['X-Central-Timestamp'],
        signature: headers['X-Central-Signature'],
        now: NOW,
      })
      assert.equal(verified, 'valid')
    }
  })

  it('lists by page and user', async () => {
    const meta = { total: 26, currentPage: 2, lastPage: 2 }
    const { client, calls } = clientWith(() => Response.json({ data: [vectors.link_wire], meta }))
    assert.deepEqual(await client.listShortLinks({ page: 2, productUserRef: 'a b' }), {
      links: [vectors.link_parsed],
      ...meta,
    })
    assert.equal(calls[0].url.search, '?page=2&product_user_ref=a+b')
  })

  it('an ending in use is address_taken', async () => {
    const error = { code: 'address_taken', message: 'Este endereço já está em uso.' }
    const { client } = clientWith(() => Response.json({ error }, { status: 409 }))
    await assert.rejects(
      client.createShortLink({ target: 'https://a.test' }, 'k'),
      (e) => e instanceof CentralApiError && e.code === 'address_taken' && e.status === 409
    )
  })
})
