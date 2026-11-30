import { useEffect, useState, type FormEvent, type PointerEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { request, samplePlan, type Project, type ProjectCard, type Room } from './api'
import './style.css'
import { DesignStudio } from './DesignStudio'

type Point = { x: number; y: number }
type Draft = { start: Point; end: Point }
const geometry = ['x', 'y', 'width', 'height'] as const
const box = ({ start, end }: Draft) => ({
  x: Math.min(start.x, end.x), y: Math.min(start.y, end.y),
  width: Math.abs(start.x - end.x), height: Math.abs(start.y - end.y),
})
const position = (room: ReturnType<typeof box>) => ({
  left: room.x * 100 + '%', top: room.y * 100 + '%',
  width: room.width * 100 + '%', height: room.height * 100 + '%',
})
const message = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong.'

function App() {
  const [projects, setProjects] = useState<ProjectCard[]>([])
  const [project, setProject] = useState<Project | null>(null)
  const [rooms, setRooms] = useState<Room[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)
  const active = rooms.find(room => room.id === selected)
  const editable = Boolean(project && project.status !== 'queued' && !busy)

  function show(next: Project | null) {
    setProject(next)
    setRooms(next?.rooms ?? [])
    setSelected(null)
    setAdding(false)
    setDraft(null)
    setDirty(false)
  }

  async function refresh() {
    setProjects(await request<ProjectCard[]>('/projects'))
  }

  useEffect(() => { void refresh().catch(err => setError(message(err))) }, [])

  useEffect(() => {
    if (project?.status !== 'queued') return
    let disposed = false
    const timer = window.setInterval(async () => {
      try {
        const next = await request<Project>('/projects/' + project.id)
        if (!disposed && next.status !== 'queued') {
          window.clearInterval(timer)
          show(next)
          setProjects(items => items.map(item => item.id === next.id ? next : item))
        }
      } catch (err) {
        if (!disposed) setError(message(err))
      }
    }, 1000)
    return () => { disposed = true; window.clearInterval(timer) }
  }, [project])

  useEffect(() => {
    if (!dirty) return
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  function canLeave() {
    return !dirty || window.confirm('Discard unsaved room edits?')
  }

  async function action(run: () => Promise<void>) {
    setError('')
    setBusy(true)
    try { await run() } catch (err) { setError(message(err)) }
    finally { setBusy(false) }
  }

  function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    void action(() => create(form))
  }

  async function create(form: FormData) {
    const next = await request<Project>('/projects', { method: 'POST', body: form })
    show(next)
    setProjects(items => [...items, next].sort((a, b) => a.name.localeCompare(b.name)))
  }

  function updateRooms(next: Room[]) {
    setRooms(next)
    setDirty(true)
  }

  function appendRoom(bounds: ReturnType<typeof box>) {
    const id = crypto.randomUUID()
    updateRooms([...rooms, { ...bounds, id, name: 'New room' }])
    setSelected(id)
    setAdding(false)
  }

  function point(event: PointerEvent<HTMLDivElement>): Point {
    const bounds = event.currentTarget.getBoundingClientRect()
    const clamp = (n: number) => Math.max(0, Math.min(1, n))
    return { x: clamp((event.clientX - bounds.left) / bounds.width), y: clamp((event.clientY - bounds.top) / bounds.height) }
  }

  function save() {
    if (!project) return
    const invalid = rooms.some(room => !room.name.trim() || room.width <= 0 || room.height <= 0 ||
      room.x < 0 || room.y < 0 || room.x + room.width > 1.000000001 || room.y + room.height > 1.000000001)
    if (invalid) {
      setError('Name every room and keep each rectangle inside the plan.')
      return
    }
    void action(async () => {
      const next = await request<Project>('/projects/' + project.id + '/rooms', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision: project.revision, rooms }),
      })
      setProject(next)
      setRooms(next.rooms)
      setDirty(false)
    })
  }

  return (
    <>
      <header className="masthead"><div className="brand"><span aria-hidden="true" className="mark">◫</span> Roomify <small>2.0</small></div>
        <button className="primary" disabled={busy} onClick={() => { if (canLeave()) { setError(''); show(null) } }}>+ New project</button>
      </header>
      <main className="workspace">
        <aside className="panel library">
          <h2>Projects</h2>
          {projects.length === 0 && <p className="muted">Saved plans will appear here.</p>}
          {projects.map(item => <button key={item.id} className="row" aria-current={project?.id === item.id ? 'true' : undefined}
            disabled={busy} onClick={() => {
              if (canLeave()) void action(async () => show(await request<Project>('/projects/' + item.id)))
            }}>{item.name}<span>{item.status === 'queued' ? 'Queued' : '›'}</span></button>)}
        </aside>
        <section className="panel stage" aria-label="Floor plan workspace">
          {error && <p role="alert" className="error">{error}</p>}
          {project ? <>
            <div className="flex flex-wrap justify-between items-start gap-3">
              <div><h1>{project.name}</h1><p className="muted">{project.width} × {project.height} px</p></div>
              <button className="primary" disabled={!editable || !dirty} onClick={save}>Save edits</button>
            </div>
            <div className="board">
              <div className={'plan ' + (adding ? 'drawing' : '')} style={{ aspectRatio: project.width + '/' + project.height, width: 'min(100%, ' + Math.round(520 * project.width / project.height) + 'px)' }}
                onPointerDown={event => {
                  if (!adding || !editable || event.button !== 0) return
                  const start = point(event)
                  event.currentTarget.setPointerCapture(event.pointerId)
                  setDraft({ start, end: start })
                }}
                onPointerMove={event => {
                  if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
                  const end = point(event)
                  setDraft(current => current ? { ...current, end } : null)
                }}
                onPointerCancel={() => setDraft(null)}
                onPointerUp={event => {
                  if (!draft || !event.currentTarget.hasPointerCapture(event.pointerId)) return
                  const next = box({ start: draft.start, end: point(event) })
                  if (next.width > 0.01 && next.height > 0.01) appendRoom(next)
                  setDraft(null)
                }}>
                <img src={'/api/projects/' + project.id + '/image'} alt={'Original floor plan for ' + project.name} draggable={false} />
                {rooms.map((room, index) => <button type="button" className="overlay" key={room.id} style={position(room)}
                  aria-label={'Select ' + room.name} aria-pressed={selected === room.id} disabled={adding || !editable}
                  onClick={() => setSelected(room.id)}><span>{index + 1}</span></button>)}
                {draft && <div className="overlay preview" style={position(box(draft))} />}
              </div>
            </div>
            <p className="muted" role="status">{project.status === 'queued' ? 'Detecting candidate rooms…' :
              project.status === 'failed' ? 'Detection failed. Add rooms manually.' :
              adding ? 'Drag a rectangle on the plan.' : dirty ? 'Unsaved edits' : 'All changes saved'}</p>
            <DesignStudio key={project.id} projectId={project.id} />
          </> : <div className="welcome">
            <div className="plan-art" aria-hidden="true"><div /><div /><div /></div>
            <h1>Open a floor plan</h1>
            <p className="muted">Upload a PNG or JPEG to detect candidate rooms and adjust their boundaries.</p>
            <form onSubmit={upload} className="grid gap-3">
              <label>Project name<input required name="name" placeholder="e.g. Apartment layout" maxLength={100} /></label>
              <label>Floor plan<input required type="file" name="image" accept="image/png,image/jpeg" /></label>
              <button className="primary" disabled={busy}>{busy ? 'Working…' : 'Upload floor plan'}</button>
            </form>
            <button className="sample" disabled={busy} onClick={() => void action(async () => {
              const form = new FormData()
              form.set('name', 'Courtyard sample')
              form.set('image', await samplePlan())
              await create(form)
            })}>Try a sample plan</button>
          </div>}
        </section>
        <aside className="panel inspector">
          <h2>Rooms {project && <small>{rooms.length}</small>}</h2>
          {rooms.length === 0 && <p className="muted">{project ? 'No room boundaries yet.' : 'Open a project to edit rooms.'}</p>}
          {rooms.map((room, index) => <button className="row" aria-pressed={selected === room.id} key={room.id}
            disabled={!editable} onClick={() => { setAdding(false); setSelected(room.id) }}>
            <span className="room-index">{index + 1}</span> {room.name}</button>)}
          {editable && rooms.length < 100 && <div className="mt-4 grid gap-2">
            <button className="secondary" onClick={() => { setAdding(!adding); setSelected(null) }}>{adding ? 'Cancel drawing' : '+ Draw room'}</button>
            <button className="secondary" onClick={() => appendRoom({ x: 0.35, y: 0.35, width: 0.3, height: 0.3 })}>Add centered room</button>
          </div>}
          {active && <fieldset className="mt-5 grid gap-3" disabled={!editable}>
            <legend>Edit selected room</legend>
            <label>Name<input value={active.name} maxLength={80} onChange={event =>
              updateRooms(rooms.map(room => room.id === active.id ? { ...room, name: event.target.value } : room))} /></label>
            <div className="grid grid-cols-2 gap-2">
              {geometry.map(field => <label key={field} className="capitalize">{field} (%)
                <input type="number" step="any" min="0" max="100" value={Number((active[field] * 100).toFixed(3))}
                  onChange={event => {
                    const value = Number(event.target.value) / 100
                    updateRooms(rooms.map(room => room.id === active.id ? { ...room, [field]: value } : room))
                  }} /></label>)}
            </div>
            <button className="remove" onClick={() => { updateRooms(rooms.filter(room => room.id !== active.id)); setSelected(null) }}>Remove room</button>
          </fieldset>}
        </aside>
      </main>
    </>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
