const encoder = new TextEncoder()

export type DarajaCredentials = {
  consumer_key: string
  consumer_secret: string
  passkey: string
}

function bytesToBase64(bytes: Uint8Array) {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function base64ToBytes(value: string) {
  const binary = atob(value)
  return Uint8Array.from(binary, (character) => character.charCodeAt(0))
}

function getEncryptionKey() {
  const encodedKey = Deno.env.get('PAYMENT_CREDENTIALS_ENCRYPTION_KEY')
  if (!encodedKey) throw new Error('Payment encryption key is not configured')
  const rawKey = base64ToBytes(encodedKey)
  if (rawKey.byteLength !== 32) throw new Error('Payment encryption key must be 32 bytes')
  return rawKey
}

export async function encryptCredentials(credentials: DarajaCredentials) {
  const rawKey = getEncryptionKey()
  const key = await crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['encrypt'])
  const nonce = crypto.getRandomValues(new Uint8Array(12))
  const plaintext = encoder.encode(JSON.stringify(credentials))
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, plaintext)

  return {
    ciphertextBase64: bytesToBase64(new Uint8Array(ciphertext)),
    nonceBase64: bytesToBase64(nonce),
  }
}

export async function decryptCredentials(ciphertextBase64: string, nonceBase64: string): Promise<DarajaCredentials> {
  const rawKey = getEncryptionKey()
  const key = await crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['decrypt'])
  const ciphertext = base64ToBytes(ciphertextBase64)
  const nonce = base64ToBytes(nonceBase64)
  if (nonce.byteLength !== 12) throw new Error('Invalid nonce length')
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, ciphertext)
  const decoded = new TextDecoder().decode(plaintext)
  const credentials: unknown = JSON.parse(decoded)
  if (
    typeof credentials !== 'object' ||
    credentials === null ||
    typeof (credentials as Record<string, unknown>).consumer_key !== 'string' ||
    typeof (credentials as Record<string, unknown>).consumer_secret !== 'string' ||
    typeof (credentials as Record<string, unknown>).passkey !== 'string'
  ) {
    throw new Error('Stored Daraja credentials are incomplete')
  }
  return credentials as DarajaCredentials
}