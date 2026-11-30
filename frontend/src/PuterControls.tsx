import { useEffect, useState, useSyncExternalStore } from 'react'
import { downloadPuterImage, loadPuter, renderPuter, savePuterImage, type PendingImage, type PuterSDK } from './puter'

// A render can finish while its controls are unmounted. Keep the operation in this tab.
type Operation = { busy: boolean; waiting?: boolean; result?: PendingImage; error?: string }
const operations = new Map<string, Operation>()
const changes = new EventTarget()
function update(path: string, state?: Operation) {
  if (state) operations.set(path, state)
  else operations.delete(path)
  changes.dispatchEvent(new Event('change'))
}
function subscribe(listener: () => void) {
  changes.addEventListener('change', listener)
  return () => changes.removeEventListener('change', listener)
}

export function PuterControls({
  path,
  settings,
  pending,
  onStart,
  refresh,
}: {
  path: string
  settings: { style: string; lighting: string; floor_finish: string }
  pending: boolean
  onStart: (id: string) => void
  refresh: () => void
}) {
  const [sdk, setSdk] = useState<PuterSDK>()
  const [signedIn, setSignedIn] = useState(false)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [signingIn, setSigningIn] = useState(false)
  const [key, setKey] = useState('')
  const [approved, setApproved] = useState(false)
  const [error, setError] = useState('')
  const operation = useSyncExternalStore(subscribe, () => operations.get(path))
  const result = operation?.result
  const busy = signingIn || Boolean(operation?.busy)
  const [download, setDownload] = useState('')
  useEffect(() => {
    let active = true
    setError('')
    loadPuter()
      .then((api) => {
        if (active) {
          setSdk(api)
          setSignedIn(api.auth.isSignedIn())
        }
      })
      .catch((e: Error) => {
        if (active) setError(e.message)
      })
    return () => {
      active = false
    }
  }, [loadAttempt])
  useEffect(() => {
    if (!result?.image) {
      setDownload('')
      return
    }
    const url = URL.createObjectURL(result.image)
    setDownload(url)
    return () => URL.revokeObjectURL(url)
  }, [result])

  async function signIn() {
    if (!sdk) return
    setError('')
    setSigningIn(true)
    try {
      await sdk.auth.signIn()
      setSignedIn(sdk.auth.isSignedIn())
    } catch {
      setError('Sign-in did not finish. Allow the Puter popup and try again.')
    } finally {
      setSigningIn(false)
    }
  }

  async function submit() {
    if (operations.get(path)?.busy || signingIn) return
    if (!result && (!approved || !key || pending)) return
    setError('')
    let image = result
    update(path, { busy: true, result: image })
    try {
      if (!image) {
        if (!sdk) throw new Error('Sign in to Puter before generating.')
        setApproved(false)
        image = await renderPuter(sdk, path, key, settings, onStart, () =>
          update(path, { busy: true, waiting: true }),
        )
        update(path, { busy: true, result: image })
      }
      const bytes = image.image ?? (await downloadPuterImage(image.src))
      image = { ...image, image: bytes }
      update(path, { busy: true, result: image })
      await savePuterImage(image, bytes)
      update(path)
    } catch (e) {
      if (image) {
        const message = image.image
          ? 'The image is available in this tab. Retry saving or download a copy before closing it.'
          : 'Puter returned an image, but the download failed. Retry while the image link is available.'
        update(path, { busy: false, result: image, error: message })
      } else {
        update(path, { busy: false, error: e instanceof Error ? e.message : 'Could not start this study.' })
      }
    } finally {
      setSignedIn(sdk?.auth.isSignedIn() ?? false)
      refresh()
    }
  }

  return (
    <>
      <p className="hint">
        Puter sends your plan and saved room guidance to Gemini. Check your{' '}
        <a href="https://puter.com/dashboard" target="_blank" rel="noreferrer">
          Puter allowance
        </a>{' '}
        before each render. Your Puter account covers any charges. Keep this tab open until the image is
        saved.
      </p>
      {result ? (
        <>
          <button className="primary generate" disabled={busy} onClick={submit}>
            {busy
              ? (result.image ? 'Saving image…' : 'Downloading image…')
              : (result.image ? 'Retry saving image' : 'Retry image download and save')}
          </button>
          {!result.image && result.src.startsWith('https:') && (
            <a href={result.src} target="_blank" rel="noreferrer">Open returned image</a>
          )}
          {download && (
            <a href={download} download="roomify-puter-concept">
              Download returned image
            </a>
          )}
          <button
            className="text-btn"
            disabled={busy}
            onClick={() => {
              update(path)
              setError('')
            }}
          >
            Dismiss local copy
          </button>
        </>
      ) : !sdk && error ? (
        <button className="text-btn" onClick={() => setLoadAttempt((n) => n + 1)}>
          Retry loading Puter
        </button>
      ) : !signedIn ? (
        <button className="primary generate" disabled={!sdk || busy} onClick={signIn}>
          Sign in to Puter
        </button>
      ) : (
        <>
          <label>
            Roomify publishing key
            <input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} />
          </label>
          <label className="puter-consent">
            <input
              type="checkbox"
              checked={approved}
              disabled={busy}
              onChange={(e) => setApproved(e.target.checked)}
            />
            I checked my Puter allowance and authorize one image.
          </label>
          <button
            className="primary generate"
            disabled={busy || pending || !approved || !key}
            onClick={submit}
          >
            {pending || busy ? 'Generation in progress' : 'Generate with Puter AI'}
          </button>
        </>
      )}
      {operation?.waiting && (
        <p role="status">Puter has not confirmed the outcome. Keep this tab open to receive the image.</p>
      )}
      {(operation?.error || error) && (
        <p role="alert" className="error">
          {operation?.error || error}
        </p>
      )}
    </>
  )
}
