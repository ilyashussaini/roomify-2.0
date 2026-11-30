import { useEffect, useState } from 'react'
import { request } from './api'

type Design = {
  id: string; style: string; provider: string; model: string
  status: 'queued' | 'running' | 'ready' | 'failed'; error: string | null; created_at: number
}
type Library = { live: boolean; styles: string[]; designs: Design[] }

export function Comparison({ projectId, design }: { projectId: string; design: Design }) {
  const path = '/api/projects/' + projectId
  return <div className="compare">
    <figure><figcaption>Source plan</figcaption><img src={path + '/image'} alt="Uploaded floor plan" /></figure>
    <figure><figcaption>{design.style} · {design.provider === 'mock' ? 'Mock preview' : 'AI concept'}</figcaption>
      {design.status === 'ready'
        ? <img src={path + '/designs/' + design.id + '/image'} alt={design.style + ' architectural visualization'} />
        : <p role="status">{design.error || (design.status === 'queued' ? 'Queued for rendering…' : 'Rendering your plan…')}</p>}
    </figure>
  </div>
}

export function DesignStudio({ projectId }: { projectId: string }) {
  const path = '/projects/' + projectId + '/designs'
  const [library, setLibrary] = useState<Library>()
  const [style, setStyle] = useState('Modern')
  const [live, setLive] = useState(false)
  const [chosen, setChosen] = useState('')
  const [busy, setBusy] = useState(false)
  const [version, reload] = useState(0)
  const [error, setError] = useState('')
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
        if (active) { setError('Could not load designs. Retrying…'); timer = setTimeout(load, 3000) }
        return
      }
      if (active) setError('')
    }
    void load()
    return () => { active = false; clearTimeout(timer) }
  }, [path, version])

  async function generate() {
    setBusy(true)
    setError('')
    try {
      const next = await request<Design>(path, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ style, provider: live ? 'openai' : 'mock' }) })
      setLibrary(current => current && ({ ...current, designs: [next, ...current.designs] }))
      setChosen(next.id)
      reload(value => value + 1)
    } catch (err) { setError(err instanceof Error ? err.message : 'Generation failed.') }
    finally { setBusy(false) }
  }
  const design = library?.designs.find(d => d.id === chosen) ?? library?.designs[0]
  const pending = library?.designs.some(d => ['queued', 'running'].includes(d.status))
  return <section className="studio" aria-label="Architectural visualization">
    <h2>Design studio</h2>
    <div className="studio-controls">
      <label>Design style<select value={style} onChange={e => setStyle(e.target.value)}>
        {(library?.styles ?? ['Modern']).map(s => <option key={s}>{s}</option>)}</select></label>
      <label>Renderer<select value={live ? 'openai' : 'mock'} onChange={e => setLive(e.target.value === 'openai')}>
        <option value="mock">Local mock</option>{library?.live && <option value="openai">OpenAI</option>}</select></label>
      <button className="primary" disabled={busy || !library || pending} onClick={generate}>
        {pending ? 'Generation in progress' : live ? 'Generate with OpenAI' : 'Generate mock preview'}</button>
    </div>
    {live && <p className="muted">Generating sends this plan to OpenAI and uses your API balance.</p>}
    {error && <p role="alert" className="error">{error}</p>}
    {design && <>
      <Comparison projectId={projectId} design={design} />
      <label>Saved designs<select value={design.id} onChange={e => setChosen(e.target.value)}>
        {library?.designs.map(d => <option key={d.id} value={d.id}>{d.style} · {d.provider} · {new Date(d.created_at * 1000).toLocaleString()} · {d.status}</option>)}
      </select></label>
    </>}
  </section>
}
