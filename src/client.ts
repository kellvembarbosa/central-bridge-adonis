import { randomUUID } from 'node:crypto'
import { sign } from './core/signature.ts'
import {
  createPaymentToWire,
  parsePaymentRecord,
  parsePlan,
  type CreatePaymentInput,
  type PaymentRecord,
  type Plan,
} from './checkout.ts'
import { emailToWire, parseSentEmail, type SendEmailInput, type SentEmail } from './emails.ts'
import {
  parseShortLink,
  parseShortLinkDetail,
  shortLinkToWire,
  type CreateShortLinkInput,
  type ShortLink,
  type ShortLinkDetail,
  type ShortLinkPage,
  type UpdateShortLinkInput,
} from './short_links.ts'

/**
 * Client for the Central API — invoicing (§9), checkout (§10), short links (§11) and
 * e-mails (§12): product → Central, signed with the same token and scheme as the Bridge plus `X-Central-Product`.
 */

export interface IssueInvoiceInput {
  taker: { document: string; name: string; email?: string | null }
  amountCents: number
  description: string
  serviceCode?: string | null
  reference?: string | null
}

export interface CentralClientOptions {
  /** Central base URL (CENTRAL_URL), e.g. https://central.example.com */
  baseUrl: string
  /** Same token as CENTRAL_BRIDGE_TOKEN. */
  token: string
  /** Product slug (CENTRAL_BRIDGE_PRODUCT). */
  product: string
  /** Defaults to global fetch. */
  fetch?: typeof fetch
  /** Unix seconds. Defaults to Date.now(). */
  now?: () => number
  /** Request timeout in ms (default 30000). */
  timeoutMs?: number
}

/** Error returned by the Central (or a transport failure, status 0). */
export class CentralApiError extends Error {
  readonly code: string
  readonly status: number

  constructor(code: string, message: string, status: number) {
    super(message)
    this.name = 'CentralApiError'
    this.code = code
    this.status = status
  }
}

type ResponseKind = 'json' | 'buffer' | 'text'

export class CentralClient {
  #baseUrl: string
  #token: string
  #product: string
  #fetch: typeof fetch
  #now: () => number
  #timeoutMs: number

  constructor(options: CentralClientOptions) {
    if (!options.baseUrl) {
      throw new CentralApiError('invalid_config', 'Informe a URL da Central (CENTRAL_URL).', 0)
    }
    if (!options.token || !options.product) {
      throw new CentralApiError(
        'invalid_config',
        'Informe o token e o produto da Central (CENTRAL_BRIDGE_TOKEN / CENTRAL_BRIDGE_PRODUCT).',
        0
      )
    }
    this.#baseUrl = options.baseUrl.replace(/\/+$/, '')
    this.#token = options.token
    this.#product = options.product
    this.#fetch = options.fetch ?? globalThis.fetch
    this.#now = options.now ?? (() => Math.floor(Date.now() / 1000))
    this.#timeoutMs = options.timeoutMs ?? 30_000
  }

  /** POST /api/v1/invoices */
  issueInvoice(input: IssueInvoiceInput, idempotencyKey: string): Promise<any> {
    return this.#request('POST', '/api/v1/invoices', 'json', {
      idempotencyKey,
      body: {
        taker: {
          document: input.taker.document,
          name: input.taker.name,
          ...(input.taker.email !== undefined ? { email: input.taker.email } : {}),
        },
        amount_cents: input.amountCents,
        description: input.description,
        ...(input.serviceCode !== undefined ? { service_code: input.serviceCode } : {}),
        ...(input.reference !== undefined ? { reference: input.reference } : {}),
      },
    })
  }

  /** GET /api/v1/invoices?page= */
  listInvoices(page = 1): Promise<any> {
    return this.#request('GET', `/api/v1/invoices?page=${encodeURIComponent(String(page))}`, 'json')
  }

  /** GET /api/v1/invoices/{id} */
  getInvoice(id: string | number): Promise<any> {
    return this.#request('GET', `/api/v1/invoices/${encodeURIComponent(String(id))}`, 'json')
  }

  /** GET /api/v1/invoices/{id}/pdf → DANFSe bytes */
  invoicePdf(id: string | number): Promise<Buffer> {
    return this.#request('GET', `/api/v1/invoices/${encodeURIComponent(String(id))}/pdf`, 'buffer')
  }

  /** GET /api/v1/invoices/{id}/xml → authorized XML */
  invoiceXml(id: string | number): Promise<string> {
    return this.#request('GET', `/api/v1/invoices/${encodeURIComponent(String(id))}/xml`, 'text')
  }

  /** POST /api/v1/invoices/{id}/cancel — reason with 15–255 characters. */
  cancelInvoice(id: string | number, reason: string, idempotencyKey: string): Promise<any> {
    return this.#request(
      'POST',
      `/api/v1/invoices/${encodeURIComponent(String(id))}/cancel`,
      'json',
      { idempotencyKey, body: { reason } }
    )
  }

  /** GET /api/v1/plans — plans on sale, in display order (§10). */
  async listPlans(): Promise<Plan[]> {
    const body = await this.#request('GET', '/api/v1/plans', 'json')
    return (Array.isArray(body?.data) ? body.data : []).map(parsePlan)
  }

  /**
   * POST /api/v1/payments — the Central creates the charge with its own
   * gateway keys. Same key + same input returns the same payment; use a new
   * key for a new attempt (e.g. after `status: "failed"`).
   */
  async createPayment(input: CreatePaymentInput, idempotencyKey: string): Promise<PaymentRecord> {
    const body = await this.#request('POST', '/api/v1/payments', 'json', {
      idempotencyKey,
      body: createPaymentToWire(input),
    })
    return parsePaymentRecord(body?.data)
  }

  /** GET /api/v1/payments/{id} — current status (pending ones are re-checked at the gateway). */
  async getPayment(id: string): Promise<PaymentRecord> {
    const body = await this.#request('GET', `/api/v1/payments/${encodeURIComponent(id)}`, 'json')
    return parsePaymentRecord(body?.data)
  }

  /**
   * POST /api/v1/short-links — a short link with a destination for each device
   * (§11). Same key + same input returns the same link. An ending in use →
   * `address_taken` (409).
   */
  async createShortLink(input: CreateShortLinkInput, idempotencyKey: string): Promise<ShortLink> {
    const body = await this.#request('POST', '/api/v1/short-links', 'json', {
      idempotencyKey,
      body: shortLinkToWire(input),
    })
    return parseShortLink(body?.data)
  }

  /** GET /api/v1/short-links — 25 per page, newest first. `clicks` may be 15 minutes old. */
  async listShortLinks(
    options: { page?: number; productUserRef?: string | number } = {}
  ): Promise<ShortLinkPage> {
    const query = new URLSearchParams({ page: String(options.page ?? 1) })
    if (options.productUserRef !== undefined) {
      query.set('product_user_ref', String(options.productUserRef))
    }
    const body = await this.#request('GET', `/api/v1/short-links?${query}`, 'json')
    const links = (Array.isArray(body?.data) ? body.data : []).map(parseShortLink)
    return {
      links,
      total: body?.meta?.total ?? links.length,
      currentPage: body?.meta?.currentPage ?? 1,
      lastPage: body?.meta?.lastPage ?? 1,
    }
  }

  /** GET /api/v1/short-links/{id} — with the clicks by period, read now. */
  async getShortLink(id: string): Promise<ShortLinkDetail> {
    const path = `/api/v1/short-links/${encodeURIComponent(id)}`
    return parseShortLinkDetail((await this.#request('GET', path, 'json'))?.data)
  }

  /** PATCH /api/v1/short-links/{id} — only the fields sent change. */
  async updateShortLink(id: string, changes: UpdateShortLinkInput): Promise<ShortLink> {
    const path = `/api/v1/short-links/${encodeURIComponent(id)}`
    const body = await this.#request('PATCH', path, 'json', { body: shortLinkToWire(changes) })
    return parseShortLink(body?.data)
  }

  /** DELETE /api/v1/short-links/{id} — the link stops working at once and its clicks are lost. */
  async deleteShortLink(id: string): Promise<void> {
    await this.#request('DELETE', `/api/v1/short-links/${encodeURIComponent(id)}`, 'json')
  }

  /**
   * POST /api/v1/emails — the Central sends it with the product's name (§12).
   * It did not leave → `email_failed` (502): try again with the same key, which
   * never sends the same e-mail twice.
   */
  async sendEmail(input: SendEmailInput, idempotencyKey: string): Promise<SentEmail> {
    const body = await this.#request('POST', '/api/v1/emails', 'json', {
      idempotencyKey,
      body: emailToWire(input),
    })
    return parseSentEmail(body?.data)
  }

  async #request(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    path: string,
    kind: ResponseKind,
    options: { body?: unknown; idempotencyKey?: string } = {}
  ): Promise<any> {
    const url = new URL(`${this.#baseUrl}${path}`)
    const pathWithQuery = `${url.pathname}${url.search}`
    const rawBody = options.body === undefined ? '' : JSON.stringify(options.body)
    const timestamp = String(this.#now())

    const headers: Record<string, string> = {
      'Accept': kind === 'json' ? 'application/json' : '*/*',
      'X-Central-Product': this.#product,
      'X-Central-Timestamp': timestamp,
      'X-Central-Signature': sign(this.#token, method, pathWithQuery, timestamp, rawBody),
      'X-Central-Request-Id': randomUUID(),
    }
    if (rawBody) headers['Content-Type'] = 'application/json'
    if (method === 'POST') {
      const key = options.idempotencyKey ?? ''
      if (key.length < 1 || key.length > 128) {
        throw new CentralApiError(
          'validation_failed',
          'Informe uma chave de idempotência com 1 a 128 caracteres.',
          0
        )
      }
      headers['X-Idempotency-Key'] = key
    }

    let response: Response
    try {
      response = await this.#fetch(url, {
        method,
        headers,
        body: rawBody || undefined,
        signal: AbortSignal.timeout(this.#timeoutMs),
      })
    } catch (error) {
      throw new CentralApiError(
        'network_error',
        `Não foi possível falar com a Central: ${(error as Error)?.message ?? String(error)}`,
        0
      )
    }

    if (!response.ok) throw await this.#toError(response)

    if (kind === 'buffer') return Buffer.from(await response.arrayBuffer())
    if (kind === 'text') return response.text()
    const text = await response.text()
    if (!text) return null
    try {
      return JSON.parse(text)
    } catch {
      throw new CentralApiError(
        'invalid_response',
        'A Central respondeu com um JSON inválido.',
        response.status
      )
    }
  }

  async #toError(response: Response): Promise<CentralApiError> {
    let code = response.status >= 500 ? 'internal_error' : 'http_error'
    let message = `A Central respondeu com HTTP ${response.status}.`
    try {
      const body = (await response.json()) as { error?: { code?: unknown; message?: unknown } }
      if (body?.error && typeof body.error.code === 'string') code = body.error.code
      if (body?.error && typeof body.error.message === 'string') message = body.error.message
    } catch {
      // body is not JSON: keep the generic error
    }
    return new CentralApiError(code, message, response.status)
  }
}
