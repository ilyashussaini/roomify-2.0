import { useEffect, useState } from 'react'
import { loadPuter, renderPuter, savePuterImage, type PendingImage, type PuterSDK } from './puter'

// Retain a returned image across Studio navigation if the connection to Roomify fails.
const unsaved = new Map<string, PendingImage>()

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
  const [busy, setBusy] = useState(false)
  const [key, setKey] = useState('')
  const [approved, setApproved] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState(() => unsaved.get(path))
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
    if (!result) return
    const url = URL.createObjectURL(result.image)
    setDownload(url)
    return () => URL.revokeObjectURL(url)
  }, [result])

  async function signIn() {
    if (!sdk) return
    setError('')
    setBusy(true)
    try {
      await sdk.auth.signIn()
      setSignedIn(sdk.auth.isSignedIn())
    } catch {
      setError('Sign-in did not finish. Allow the Puter popup and try again.')
    } finally {
      setBusy(false)
    }
  }

  async function submit() {
    if (busy || (!sdk && !result)) return
    setBusy(true)
    setError('')
    let image = result
    try {
      if (!image) {
        if (!sdk || !approved || !key || pending) return
        setApproved(false)
        image = await renderPuter(sdk, path, key, settings, onStart)
        unsaved.set(path, image)
      }
      await savePuterImage(image)
      unsaved.delete(path)
      setResult(undefined)
    } catch (e) {
      if (image) {
        setResult(image)
        setError('The image is available in this tab. Retry saving or download a copy before closing it.')
      } else {
        setError(e instanceof Error ? e.message : 'Could not start this study.')
      }
    } finally {
      setSignedIn(sdk?.auth.isSignedIn() ?? false)
      setBusy(false)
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
            Retry saving image
          </button>
          {download && (
            <a href={download} download="roomify-puter-concept">
              Download returned image
            </a>
          )}
          <button
            className="text-btn"
            disabled={busy}
            onClick={() => {
              unsaved.delete(path)
              setResult(undefined)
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
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </>
  )
}
