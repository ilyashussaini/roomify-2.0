import { request } from './api'

export interface PuterSDK {
  auth: {
    isSignedIn(): boolean
    signIn(): Promise<unknown>
    getMonthlyUsage(): Promise<{ allowanceInfo: { remaining: number } }>
  }
  ai: {
    txt2img(
      prompt: string,
      options: {
        provider: 'gemini'
        model: string
        ratio: { w: number; h: number }
        input_image: Blob
      },
    ): Promise<HTMLImageElement>
  }
}

declare global {
  interface Window {
    puter?: PuterSDK
  }
}

// Only load the official browser SDK when the user chooses Puter.
let loading: Promise<PuterSDK> | undefined
export function loadPuter(): Promise<PuterSDK> {
  if (window.puter) return Promise.resolve(window.puter)
  if (!loading) {
    loading = new Promise<PuterSDK>((resolve, reject) => {
      const script = document.createElement('script')
      const fail = () => {
        clearTimeout(timer)
        script.remove()
        loading = undefined
        reject(new Error('Could not load Puter. Check your connection and try again.'))
      }
      const timer = setTimeout(fail, 20000)
      script.src = 'https://js.puter.com/v2/'
      script.onload = () => {
        clearTimeout(timer)
        if (window.puter) resolve(window.puter)
        else fail()
      }
      script.onerror = fail
      document.head.appendChild(script)
    })
  }
  return loading
}

type Ticket = {
  id: string
  prompt: string
  model: string
  ratio: { w: number; h: number }
  completion_token: string
}
export type PendingImage = { url: string; token: string; image: Blob }

export function savePuterImage(result: PendingImage) {
  return request(result.url + '/puter-result', {
    method: 'PUT',
    headers: { Authorization: 'Bearer ' + result.token },
    body: result.image,
    signal: AbortSignal.timeout(30000),
  })
}

export async function renderPuter(
  sdk: PuterSDK,
  path: string,
  key: string,
  settings: { style: string; lighting: string; floor_finish: string },
  started: (id: string) => void,
): Promise<PendingImage> {
  if (!sdk.auth.isSignedIn()) throw new Error('Sign in to Puter before generating.')
  let remaining: number
  const timeout = AbortSignal.timeout(15000)
  try {
    const usage = await Promise.race([
      sdk.auth.getMonthlyUsage(),
      new Promise<never>((_, reject) =>
        timeout.addEventListener('abort', () => reject(new Error()), { once: true }),
      ),
    ])
    remaining = usage.allowanceInfo.remaining
    if (!Number.isFinite(remaining)) throw new Error()
  } catch {
    throw new Error('Could not verify your Puter allowance. Check your account and try again.')
  }
  if (remaining <= 0) throw new Error('Your Puter allowance is exhausted. No image was requested.')
  const job = await request<Ticket>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: JSON.stringify({ ...settings, provider: 'puter' }),
    signal: AbortSignal.timeout(30000),
  })
  started(job.id)
  const url = path + '/' + job.id
  let reason = 'source'
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const source = await fetch('/api' + path.replace(/\/designs$/, '/image'), {
      signal: AbortSignal.timeout(30000),
    })
    if (!source.ok) throw new Error()
    const plan = await source.blob()
    reason = 'session'
    if (!sdk.auth.isSignedIn()) throw new Error()
    reason = 'provider'
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => {
          reason = 'timeout'
          reject(new Error())
        },
        5 * 60 * 1000,
      )
    })
    const image = await Promise.race([
      sdk.ai.txt2img(job.prompt, {
        provider: 'gemini',
        model: job.model,
        input_image: plan,
        ratio: job.ratio,
      }),
      deadline,
    ])
    if (!image?.src) throw new Error()
    const src = new URL(image.src)
    if (!['data:', 'blob:', 'https:'].includes(src.protocol)) throw new Error()
    const response = await fetch(src, { credentials: 'omit', signal: AbortSignal.timeout(30000) })
    if (!response.ok) throw new Error()
    return { url, token: job.completion_token, image: await response.blob() }
  } catch (err) {
    const providerError = err as { code?: string; error?: { code?: string } | string } | null
    const code =
      typeof providerError?.error === 'string'
        ? providerError.error
        : (providerError?.error?.code ?? providerError?.code)
    if (code && /funds|quota|allowance|billing|payment|usage.limit/i.test(code)) reason = 'allowance'
    await request(url + '/puter-failure?reason=' + reason, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + job.completion_token },
      signal: AbortSignal.timeout(15000),
    }).catch(() => undefined)
    throw new Error(
      reason === 'allowance'
        ? 'Review your Puter allowance before trying again.'
        : reason === 'source'
          ? 'Could not load the source plan.'
          : reason === 'session'
            ? 'Sign in to Puter again.'
            : 'Puter did not return a usable image. Check your usage before trying again.',
    )
  } finally {
    clearTimeout(timer)
  }
}
