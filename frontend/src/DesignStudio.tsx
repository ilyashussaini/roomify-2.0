import { useEffect, useRef, useState } from 'react'
import { request } from './api'
import {
  AlertCircle,
  Check,
  Columns2,
  Image as ImageIcon,
  Layers2,
  LoaderCircle,
  Play,
  SlidersHorizontal,
  Sun,
  SwatchBook,
} from 'lucide-react'
import { PuterControls } from './PuterControls'
import { ImageCompare } from './Compare'

type Design = {
  id: string
  style: string
  provider: string
  model: string
  source_revision?: number | null
  quality?: string | null
  lighting: string
  floor_finish: string
  attempts: number
  retry_at: number | null
  status: 'queued' | 'running' | 'ready' | 'failed'
  error: string | null
  created_at: number
}
type Library = {
  puter?: boolean
  live: boolean
  styles: string[]
  lighting: string[]
  floor_finishes: string[]
  designs: Design[]
}

function jobMessage(design: Design) {
  if (design.retry_at) {
    const when = new Date(design.retry_at * 1000).toLocaleTimeString()
    return `${design.error ?? 'Temporary failure.'} Retry scheduled for ${when}.`
  }
  if (design.status === 'failed') return design.error ?? 'Generation failed.'
  if (design.status === 'queued') return 'Queued for rendering…'
  return design.attempts > 1 ? 'Rendering your plan again…' : 'Rendering your plan…'
}

export function Comparison({ projectId, design }: { projectId: string; design: Design }) {
  const path = '/api/projects/' + projectId
  const live = design.provider !== 'mock'
  const [view, setView] = useState<'concept' | 'slider' | 'pair'>(live ? 'concept' : 'slider')
  const output =
    design.provider === 'puter'
      ? 'Puter AI concept'
      : design.provider === 'mock'
        ? 'Mock preview'
        : 'AI concept'
  const before = { src: path + '/image', label: 'Source plan', alt: 'Uploaded floor plan' }
  const after = {
    src: path + '/designs/' + design.id + '/image',
    label: output,
    alt: design.style + ' architectural visualization',
  }
  return (
    <section className="preview-panel">
      <header className="panel-head">
        <h2>{live && view === 'concept' ? 'Architectural concept' : 'Design comparison'}</h2>
        {design.status === 'ready' && (
          <div className="segmented">
            {live && (
              <button
                aria-label="Full concept"
                aria-pressed={view === 'concept'}
                onClick={() => setView('concept')}
              >
                <ImageIcon />
              </button>
            )}
            <button
              aria-label="Comparison slider"
              aria-pressed={view === 'slider'}
              onClick={() => setView('slider')}
            >
              <SlidersHorizontal />
            </button>
            <button aria-label="Side by side" aria-pressed={view === 'pair'} onClick={() => setView('pair')}>
              <Columns2 />
            </button>
          </div>
        )}
      </header>
      {design.status === 'ready' ? (
        view === 'concept' ? (
          <div className="source-stage">
            <img src={after.src} alt={after.alt} />
            <span className="image-label left">{output}</span>
          </div>
        ) : (
          <ImageCompare before={before} after={after} sideBySide={view === 'pair'} />
        )
      ) : (
        <div className="source-stage">
          <img src={before.src} alt={before.alt} />
          <span className="image-label left">Source plan</span>
        </div>
      )}
      <div className="preview-footer">
        {design.status === 'ready' ? (
          <>
            <Layers2 />
            <div>
              <strong>{design.style} study</strong>
              <small>
                {output} · {design.lighting} · {design.floor_finish}
                {live && ' · Conceptual geometry'}
                {live &&
                  design.source_revision != null &&
                  ` · Plan revision ${design.source_revision} · ${design.quality} quality`}
              </small>
            </div>
          </>
        ) : (
          <p role="status">
            {design.status === 'failed' ? <AlertCircle /> : <LoaderCircle className="spin" />}
            {jobMessage(design)}
          </p>
        )}
      </div>
    </section>
  )
}

export function DesignStudio({ projectId, initialDesign }: { projectId: string; initialDesign?: string }) {
  const path = '/projects/' + projectId + '/designs'
  const [library, setLibrary] = useState<Library>()
  const [style, setStyle] = useState('Modern')
  const [lighting, setLighting] = useState('Daylight')
  const [floorFinish, setFloorFinish] = useState('Style palette')
  const [renderer, setRenderer] = useState('mock')
  const restoreDesign = useRef(initialDesign)
  const [chosen, setChosen] = useState(initialDesign ?? '')
  const [busy, setBusy] = useState(false)
  const [version, reload] = useState(0)
  const [error, setError] = useState('')
  const [loadError, setLoadError] = useState('')
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    async function load() {
      try {
        const next = await request<Library>(path)
        if (!active) return
        if (restoreDesign.current) {
          const saved = next.designs.find((entry) => entry.id === restoreDesign.current)
          if (saved) {
            setStyle(saved.style)
            setLighting(saved.lighting)
            setFloorFinish(saved.floor_finish)
          }
          restoreDesign.current = undefined
        }
        setLibrary(next)
        if (next.designs.some((d) => ['queued', 'running'].includes(d.status))) timer = setTimeout(load, 1500)
      } catch {
        if (active) {
          setLoadError('Could not load designs. Retrying…')
          timer = setTimeout(load, 3000)
        }
        return
      }
      if (active) setLoadError('')
    }
    void load()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [path, version])

  const useOpenAI = renderer === 'openai' && library?.live === true
  const usePuter = renderer === 'puter' && library?.puter === true

  async function generate() {
    setBusy(true)
    setError('')
    try {
      const next = await request<Design>(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          style,
          lighting,
          floor_finish: floorFinish,
          provider: useOpenAI ? 'openai' : 'mock',
        }),
      })
      setLibrary((current) => current && { ...current, designs: [next, ...current.designs] })
      setChosen(next.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Generation failed.')
    } finally {
      setBusy(false)
      reload((value) => value + 1)
    }
  }
  const design = library?.designs.find((d) => d.id === chosen) ?? library?.designs[0]
  const pending = library?.designs.some((d) => ['queued', 'running'].includes(d.status))
  const action = design ? 'Regenerate' : 'Generate'
  const generateLabel = useOpenAI ? action + ' with OpenAI' : action + ' mock preview'
  return (
    <section className="studio-layout" aria-label="Architectural visualization">
      {design ? (
        <Comparison key={design.id} projectId={projectId} design={design} />
      ) : (
        <section className="preview-panel">
          <header className="panel-head">
            <h2>Plan reference</h2>
            <ImageIcon />
          </header>
          <div className="source-stage">
            <img src={'/api/projects/' + projectId + '/image'} alt="Uploaded floor plan" />
            <span className="image-label left">Source plan</span>
          </div>
          <div className="preview-footer">
            <Layers2 />
            <div>
              <strong>{library ? 'Ready for a design study' : 'Loading designs…'}</strong>
              <small>Choose a style and renderer to create a visualization.</small>
            </div>
          </div>
        </section>
      )}
      <aside className="settings">
        <div className="panel-head">
          <h2>Design settings</h2>
          <SlidersHorizontal />
        </div>
        <fieldset className="style-options">
          <legend>Style references</legend>
          <div className="style-grid">
            {(library?.styles ?? ['Modern', 'Scandinavian', 'Minimalist', 'Industrial']).map((s) => (
              <button key={s} aria-pressed={style === s} onClick={() => setStyle(s)}>
                <img src={'/references/' + s.toLowerCase() + '.webp'} alt="" />
                <span>
                  {s}
                  {style === s && <Check />}
                </span>
              </button>
            ))}
          </div>
        </fieldset>
        <label>
          <span>
            <Sun />
            Lighting
          </span>
          <select value={lighting} onChange={(e) => setLighting(e.target.value)}>
            {(library?.lighting ?? ['Daylight']).map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <label>
          <span>
            <SwatchBook />
            Floor finish
          </span>
          <select value={floorFinish} onChange={(e) => setFloorFinish(e.target.value)}>
            {(library?.floor_finishes ?? ['Style palette']).map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <label>
          <span>
            <Layers2 />
            Renderer
          </span>
          <select value={renderer} onChange={(e) => setRenderer(e.target.value)}>
            <option value="mock">Local mock</option>
            <option value="puter" disabled={!library?.puter}>
              Puter AI{library?.puter ? '' : ' · setup required'}
            </option>
            {library?.live && <option value="openai">Real AI · OpenAI (paid)</option>}
          </select>
        </label>
        {usePuter ? (
          <PuterControls
            path={path}
            settings={{ style, lighting, floor_finish: floorFinish }}
            pending={Boolean(pending)}
            onStart={(id) => {
              setChosen(id)
              reload((n) => n + 1)
            }}
            refresh={() => reload((n) => n + 1)}
          />
        ) : (
          <>
            <p className="hint">
              {useOpenAI
                ? 'Sends your plan and saved room guidance to OpenAI and uses your API balance. AI concepts can change walls and dimensions.'
                : 'Free schematic rendering of your floor plan.'}
            </p>
            <button className="primary generate" disabled={busy || !library || pending} onClick={generate}>
              {pending ? <LoaderCircle className="spin" /> : <Play />}
              {pending ? 'Generation in progress' : generateLabel}
            </button>
          </>
        )}
        {design && (
          <button
            className="text-btn reuse"
            onClick={() => {
              setStyle(design.style)
              setLighting(design.lighting)
              setFloorFinish(design.floor_finish)
            }}
          >
            Reuse selected design settings
          </button>
        )}
        {(error || loadError) && (
          <p role="alert" className="error">
            {error || loadError}
          </p>
        )}
      </aside>
      <section className="history">
        <div className="section-head">
          <h2>
            Saved designs <span className="count">{library?.designs.length ?? 0}</span>
          </h2>
        </div>
        {library?.designs.length ? (
          <div className="history-list">
            {library.designs.map((d) => (
              <button key={d.id} aria-pressed={design?.id === d.id} onClick={() => setChosen(d.id)}>
                {d.status === 'ready' ? (
                  <img src={'/api' + path + '/' + d.id + '/image?thumbnail=true'} alt="" />
                ) : (
                  <Layers2 />
                )}
                <span>
                  <strong>{d.style}</strong>
                  <small>
                    {d.provider === 'puter'
                      ? 'Puter AI concept'
                      : d.provider === 'mock'
                        ? 'Mock preview'
                        : 'AI concept'}{' '}
                    · {d.status} · {new Date(d.created_at * 1000).toLocaleString()}
                  </small>
                </span>
                {design?.id === d.id && <Check />}
              </button>
            ))}
          </div>
        ) : (
          <p className="muted">{library ? 'Your generated studies will appear here.' : 'Loading history…'}</p>
        )}
      </section>
    </section>
  )
}
