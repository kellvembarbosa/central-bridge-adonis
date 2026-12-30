import { ValidationFailedError } from './core/errors.ts'

/** Strict readers for what arrives on the wire. Internal: not exported by the package. */
export type Obj = Record<string, unknown>

export function invalid(field: string): never {
  throw new ValidationFailedError(`Dados inválidos: o campo "${field}" é inválido.`)
}

export function obj(value: unknown, field: string): Obj {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) invalid(field)
  return value as Obj
}

export function str(o: Obj, key: string, path: string): string {
  const value = o[key]
  if (typeof value !== 'string' || value === '') invalid(path + key)
  return value
}

export function strOrNull(o: Obj, key: string, path: string): string | null {
  const value = o[key]
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') invalid(path + key)
  return value
}

export function int(o: Obj, key: string, path: string): number {
  const value = o[key]
  if (typeof value !== 'number' || !Number.isInteger(value)) invalid(path + key)
  return value
}

export function intOrNull(o: Obj, key: string, path: string): number | null {
  const value = o[key]
  if (value === undefined || value === null) return null
  return int(o, key, path)
}

export function bool(o: Obj, key: string, path: string): boolean {
  const value = o[key]
  if (typeof value !== 'boolean') invalid(path + key)
  return value
}
