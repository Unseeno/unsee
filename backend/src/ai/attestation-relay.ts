import { AppError } from '../errors.ts'

interface AttestationRelayOptions {
  intelUrl: string
  intelRootCrlUrl: string
  nvidiaUrl: string
  amdUrl: string
}

export const CHIP_MAKERS: AttestationRelayOptions = {
  intelUrl: 'https://api.trustedservices.intel.com',
  intelRootCrlUrl: 'https://certificates.trustedservices.intel.com/IntelSGXRootCA.der',
  nvidiaUrl: 'https://nras.attestation.nvidia.com/v3/attest/gpu',
  amdUrl: 'https://kdsintf.amd.com',
}

const ROOT_CRL_PATH = '/sgx/certification/v4/rootcacrl'
const INTEL_PATH =
  /^\/(sgx|tdx)\/certification\/v4\/(pckcrl\?ca=(platform|processor)&encoding=der|tcb\?fmspc=[0-9a-fA-F]{12}|qe\/identity\?update=standard)$/
const AMD_PATH = /^\/vcek\/v1\/\w+\/(crl|cert_chain|[0-9a-f]{16,128}\?\w+SPL=\d{1,3}(&\w+SPL=\d{1,3})*)$/

/** Certificates are checked against the chain in these headers, so the browser has to see them. */
export const ISSUER_CHAIN_HEADERS = [
  'SGX-PCK-CRL-Issuer-Chain',
  'SGX-TCB-Info-Issuer-Chain',
  'TCB-Info-Issuer-Chain',
  'SGX-Enclave-Identity-Issuer-Chain',
]

const CACHE_MS = 60 * 60 * 1_000

/**
 * Browsers get what they need to verify an enclave through us: Intel and NVIDIA refuse requests from websites, and AMD
 * soon refuses anyone who asks often.
 * Everything here is signed by the chip maker and checked in the browser: we can withhold it, but not forge it.
 */
export class AttestationRelay {
  readonly #options: AttestationRelayOptions
  readonly #cache = new Map<string, { response: Response; expiresAt: number }>()

  constructor(options: AttestationRelayOptions) {
    this.#options = options
  }

  /** Answers like Intel's certificate service does for `path`. */
  certificate(path: string): Promise<Response> {
    return this.#cached(path, () => (path === ROOT_CRL_PATH ? this.#rootRevocationList() : this.#intelCertificate(path)))
  }

  /** Answers like AMD's certificate service does for `path`. */
  amdCertificate(path: string): Promise<Response> {
    return this.#cached(path, async () => {
      if (!AMD_PATH.test(path)) throw unknownCertificate()
      const certificate = await request(this.#options.amdUrl + path)
      return new Response(await certificate.arrayBuffer(), { headers: { 'content-type': 'application/octet-stream' } })
    })
  }

  /** Lets NVIDIA judge GPU evidence. The answer is a token with NVIDIA's signature. */
  async gpuVerdict(evidence: unknown): Promise<Response> {
    const body = JSON.stringify(evidence)
    const verdict = await request(this.#options.nvidiaUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body })
    return new Response(await verdict.arrayBuffer(), { headers: { 'content-type': 'application/json' } })
  }

  /** An old certificate beats none: the browser rejects it by itself once it has expired. */
  async #cached(path: string, load: () => Promise<Response>): Promise<Response> {
    const known = this.#cache.get(path)
    if (known && known.expiresAt > Date.now()) return known.response.clone()
    try {
      const response = await load()
      this.#cache.set(path, { response, expiresAt: Date.now() + CACHE_MS })
      return response.clone()
    } catch (error) {
      if (known) return known.response.clone()
      throw error
    }
  }

  async #intelCertificate(path: string): Promise<Response> {
    if (!INTEL_PATH.test(path)) throw unknownCertificate()
    const certificate = await request(this.#options.intelUrl + path)
    const headers = new Headers()
    for (const name of ['content-type', ...ISSUER_CHAIN_HEADERS]) {
      const value = certificate.headers.get(name)
      if (value !== null) headers.set(name, value)
    }
    return new Response(await certificate.arrayBuffer(), { headers })
  }

  async #rootRevocationList(): Promise<Response> {
    const list = await request(this.#options.intelRootCrlUrl)
    return new Response(Buffer.from(await list.arrayBuffer()).toString('hex'), { headers: { 'content-type': 'text/plain' } })
  }
}

function unknownCertificate(): AppError {
  return new AppError(404, 'UNKNOWN_CERTIFICATE', 'Unknown certificate path')
}

async function request(url: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) }).catch(() => undefined)
  if (response?.status === 400 || response?.status === 422) {
    throw new AppError(400, 'EVIDENCE_REFUSED', 'The chip maker refused this evidence as malformed')
  }
  if (!response?.ok) throw new AppError(502, 'ATTESTATION_UNAVAILABLE', 'The chip maker did not answer. Try again in a moment.')
  return response
}
