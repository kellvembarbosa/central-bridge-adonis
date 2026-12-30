import { bool, int, obj, str, strOrNull } from './wire.ts'

/** Short links the product creates on the Central (contract §11). */

export interface CreateShortLinkInput {
  /** Where the link goes: `https://…` or an app link. */
  target: string
  /** Where Android goes instead (Play Store, `market://…`). */
  androidTarget?: string | null
  /** Where iPhone and iPad go instead (App Store, `itms-apps://…`). */
  iosTarget?: string | null
  /** Custom ending: letters, numbers, `-` and `_`, up to 64. Made up when omitted. */
  address?: string | null
  /** One of the domains registered in the Central. The default one when omitted. */
  domain?: string | null
  description?: string | null
  /** 3 to 64 characters, asked before the link opens. */
  password?: string | null
  /** ISO 8601 with offset. The link is deleted at that time. */
  expiresAt?: string | null
  /** Who the link belongs to in the product: filters `listShortLinks`. */
  productUserRef?: string | number | null
}

/**
 * Only the fields sent change. `null` in `androidTarget`, `iosTarget` or
 * `password` takes it off; the other fields can be replaced, not cleared.
 */
export type UpdateShortLinkInput = Partial<Omit<CreateShortLinkInput, 'domain' | 'productUserRef'>>

export interface ShortLink {
  id: string
  /** The short URL to share. */
  link: string
  address: string
  domain: string | null
  target: string
  androidTarget: string | null
  iosTarget: string | null
  description: string | null
  clicks: number
  hasPassword: boolean
  /** Taken down by the link server. */
  blocked: boolean
  expiresAt: string | null
  productUserRef: string | null
  createdAt: string
}

export interface ShortLinkCount {
  key: string
  clicks: number
}

export interface ShortLinkPeriod {
  clicks: number
  series: { at: string; clicks: number }[]
  browsers: ShortLinkCount[]
  systems: ShortLinkCount[]
  countries: ShortLinkCount[]
  referrers: ShortLinkCount[]
}

export interface ShortLinkDetail extends ShortLink {
  statsAt: string | null
  periods: Record<'day' | 'week' | 'month' | 'year', ShortLinkPeriod>
}

export interface ShortLinkPage {
  links: ShortLink[]
  total: number
  currentPage: number
  lastPage: number
}

const WIRE_KEYS = {
  target: 'target',
  androidTarget: 'android_target',
  iosTarget: 'ios_target',
  address: 'address',
  domain: 'domain',
  description: 'description',
  password: 'password',
  expiresAt: 'expires_at',
} as const

/** `undefined` is left out (unchanged); `null` is sent (cleared). */
export function shortLinkToWire(
  input: Partial<CreateShortLinkInput>
): Record<string, string | null> {
  const wire: Record<string, string | null> = {}
  for (const [key, name] of Object.entries(WIRE_KEYS)) {
    const value = input[key as keyof typeof WIRE_KEYS]
    if (value !== undefined) wire[name] = value
  }
  if (input.productUserRef !== undefined) {
    wire.product_user_ref = input.productUserRef === null ? null : String(input.productUserRef)
  }
  return wire
}

export function parseShortLink(wire: unknown): ShortLink {
  const p = 'short_link.'
  const o = obj(wire, 'short_link')
  return {
    id: str(o, 'id', p),
    link: str(o, 'link', p),
    address: str(o, 'address', p),
    domain: strOrNull(o, 'domain', p),
    target: str(o, 'target', p),
    androidTarget: strOrNull(o, 'android_target', p),
    iosTarget: strOrNull(o, 'ios_target', p),
    description: strOrNull(o, 'description', p),
    clicks: int(o, 'clicks', p),
    hasPassword: bool(o, 'has_password', p),
    blocked: bool(o, 'blocked', p),
    expiresAt: strOrNull(o, 'expires_at', p),
    productUserRef: strOrNull(o, 'product_user_ref', p),
    createdAt: str(o, 'created_at', p),
  }
}

export function parseShortLinkDetail(wire: unknown): ShortLinkDetail {
  const o = obj(wire, 'short_link')
  return {
    ...parseShortLink(o),
    statsAt: strOrNull(o, 'stats_at', 'short_link.'),
    periods: obj(o.periods, 'short_link.periods') as ShortLinkDetail['periods'],
  }
}
