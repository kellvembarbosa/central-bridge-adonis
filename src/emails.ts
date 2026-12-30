import { obj, str, strOrNull } from './wire.ts'

/** E-mails the product sends through the Central (contract §12). */

export interface EmailAttachment {
  /** Ends in `.pdf`. */
  filename: string
  /** The bytes of the PDF. */
  content: Uint8Array
}

export interface SendEmailInput {
  to: string
  /** One line, up to 200 characters. */
  subject: string
  html: string
  /** The same content without HTML. */
  text: string
  replyTo?: string | null
  /** Up to 3 PDFs, 10 MB together. */
  attachments?: EmailAttachment[]
}

export interface SentEmail {
  id: string
  to: string
  subject: string
  status: string
  sentAt: string | null
}

function base64(bytes: Uint8Array): string {
  let binary = ''
  // In pieces: a whole PDF does not fit in the arguments of one call.
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

export function emailToWire(input: SendEmailInput): Record<string, unknown> {
  const { to, subject, html, text, replyTo, attachments } = input
  return {
    to,
    subject,
    html,
    text,
    ...(replyTo ? { reply_to: replyTo } : {}),
    ...(attachments?.length
      ? {
          attachments: attachments.map((file) => ({
            filename: file.filename,
            content: base64(file.content),
          })),
        }
      : {}),
  }
}

export function parseSentEmail(wire: unknown): SentEmail {
  const p = 'email.'
  const o = obj(wire, 'email')
  return {
    id: str(o, 'id', p),
    to: str(o, 'to', p),
    subject: str(o, 'subject', p),
    status: str(o, 'status', p),
    sentAt: strOrNull(o, 'sent_at', p),
  }
}
