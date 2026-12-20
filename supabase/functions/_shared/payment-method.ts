export type AccountReferenceMode = 'NONE' | 'FIXED' | 'CUSTOMER_INPUT'

export function resolveAccountReference(params: {
  mode: AccountReferenceMode
  configuredReference: string | null
  submittedReference: unknown
  legacyAccount: boolean
  idempotencyKey: string
}): string {
  const { mode, configuredReference, submittedReference, legacyAccount, idempotencyKey } = params

  if (mode === 'FIXED') {
    if (typeof configuredReference !== 'string' || !/^[A-Za-z0-9]{1,12}$/.test(configuredReference)) {
      throw new Error('The configured fixed account reference is invalid')
    }
    return configuredReference
  }

  if (mode === 'CUSTOMER_INPUT') {
    if (typeof submittedReference !== 'string' || !/^[A-Za-z0-9]{1,12}$/.test(submittedReference)) {
      throw new Error('Enter an account reference of 1 to 12 letters or numbers')
    }
    return submittedReference
  }

  if (mode === 'NONE') {
    if (legacyAccount && typeof submittedReference === 'string' && submittedReference.trim()) {
      return submittedReference
    }
    return `SP${idempotencyKey.slice(0, 10)}`
  }

  throw new Error('Payment method has an unsupported account reference mode')
}
