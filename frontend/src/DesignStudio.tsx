import { useEffect, useState } from 'react'
import { request } from './api'

type Design = {
  id: string; style: string; provider: string; model: string
  lighting: string; floor_finish: string; attempts: number; retry_at: number | null
  status: 'queued' | 'running' | 'ready' | 'failed'; error: string | null; created_at: number
}
type Library = { live: boolean; styles: string[]; lighting: string[]; floor_finishes: string[]; designs: Design[] }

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
  return <div className="compare">
    <figure><figcaption>Source plan</figcaption><img src={path + '/image'} alt="Uploaded floor plan" /></figure>
    <figure><figcaption>{design.style} · {design.provider === 'mock' ? 'Mock preview' : 'AI concept'}</figcaption>
      {design.status === 'ready'
        ? <img src={path + '/designs/' + design.id + '/image'} alt={design.style + ' architectural visualization'} />
        : <p role="status">{jobMessage(design)}</p>}
    </figure>
  </div>
}

export function DesignStudio({ projectId }: { projectId: string }) {
  const path = '/projects/' + projectId + '/designs'
  const [library, setLibrary] = useState<Library>()
  const [style, setStyle] = useState('Modern')
  const [lighting, setLighting] = useState('Daylight')
  const [floorFinish, setFloorFinish] = useState('Style palette')
  const [live, setLive] = useState(false)
  const [chosen, setChosen] = useState('')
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
        setLibrary(next)
        if (next.designs.some(d => ['queued', 'running'].includes(d.status))) timer = setTimeout(load, 1500)
      } catch {
        if (active) { setLoadError('Could not load designs. Retrying…'); timer = setTimeout(load, 3000) }
        return
      }
      if (active) setLoadError('')
    }
    void load()
    return () => { active = false; clearTimeout(timer) }
  }, [path, version])

  const useOpenAI = live && library?.live === true

  async function generate() {
    setBusy(true)
    setError('')
    try {
      const next = await request<Design>(path, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ style, lighting, floor_finish: floorFinish, provider: useOpenAI ? 'openai' : 'mock' }) })
      setLibrary(current => current && ({ ...current, designs: [next, ...current.designs] }))
      setChosen(next.id)
    } catch (err) { setError(err instanceof Error ? err.message : 'Generation failed.') }
    finally { setBusy(false); reload(value => value + 1) }
  }
  const design = library?.designs.find(d => d.id === chosen) ?? library?.designs[0]
  const pending = library?.designs.some(d => ['queued', 'running'].includes(d.status))
  const action = design ? 'Regenerate' : 'Generate'
  const generateLabel = useOpenAI ? action + ' with OpenAI' : action + ' mock preview'
  return <section className="studio" aria-label="Architectural visualization">
    <h2>Design studio</h2>
    <div className="studio-controls">
      <label>Design style<select value={style} onChange={e => setStyle(e.target.value)}>
        {(library?.styles ?? ['Modern']).map(s => <option key={s}>{s}</option>)}</select></label>
      <label>Lighting<select value={lighting} onChange={e => setLighting(e.target.value)}>
        {(library?.lighting ?? ['Daylight']).map(value => <option key={value}>{value}</option>)}</select></label>
      <label>Floor finish<select value={floorFinish} onChange={e => setFloorFinish(e.target.value)}>
        {(library?.floor_finishes ?? ['Style palette']).map(value => <option key={value}>{value}</option>)}</select></label>
      <label>Renderer<select value={useOpenAI ? 'openai' : 'mock'} onChange={e => setLive(e.target.value === 'openai')}>
        <option value="mock">Local mock</option>{library?.live && <option value="openai">OpenAI</option>}</select></label>
      <button className="primary" disabled={busy || !library || pending} onClick={generate}>
        {pending ? 'Generation in progress' : generateLabel}</button>
    </div>
    {useOpenAI && <p className="muted">Generating sends this plan to OpenAI and uses your API balance. The concept may differ from the plan.</p>}
    {(error || loadError) && <p role="alert" className="error">{error || loadError}</p>}
    {design && <>
      <Comparison projectId={projectId} design={design} />
      <label>Saved designs<select value={design.id} onChange={e => setChosen(e.target.value)}>
        {library?.designs.map(d => <option key={d.id} value={d.id}>{d.style} · {d.provider} · {new Date(d.created_at * 1000).toLocaleString()} · {d.status}</option>)}
      </select></label>
      <div className="saved-settings">
        <span>{design.lighting} · {design.floor_finish}</span>
        <button className="secondary" onClick={() => {
          setStyle(design.style); setLighting(design.lighting); setFloorFinish(design.floor_finish)
        }}>Reuse design settings</button>
      </div>
    </>}
  </section>
}
