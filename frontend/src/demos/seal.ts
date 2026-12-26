const NONCE_BYTES = 12

/** Encrypts with a key that is thrown away at once, so nobody can ever open the result. */
export async function sealForDisplay(text: string): Promise<string> {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt'])
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE_BYTES))
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, new TextEncoder().encode(text))
  return btoa(String.fromCharCode(...nonce, ...new Uint8Array(sealed)))
}
