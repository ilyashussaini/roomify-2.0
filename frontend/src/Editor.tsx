import { useEffect, useRef, useState, type PointerEvent } from 'react'
import {
  Check,
  Crosshair,
  Focus,
  Layers2,
  Minus,
  MousePointer2,
  Save,
  SquareDashed,
  ZoomIn,
} from 'lucide-react'
import { request, type Project, type Room } from './api'

type Point = { x: number; y: number }
type Draft = { start: Point; end: Point }
const geometry = ['x', 'y', 'width', 'height'] as const
const box = ({ start, end }: Draft) => ({
  x: Math.min(start.x, end.x),
  y: Math.min(start.y, end.y),
  width: Math.abs(start.x - end.x),
  height: Math.abs(start.y - end.y),
})
const position = (room: ReturnType<typeof box>) => ({
  left: room.x * 100 + '%',
  top: room.y * 100 + '%',
  width: room.width * 100 + '%',
  height: room.height * 100 + '%',
})
const message = (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong.')

export function Editor({
  project,
  onSaved,
  onDirty,
}: {
  project: Project
  onSaved: (p: Project) => void
  onDirty: (v: boolean) => void
}) {
  const [rooms, setRooms] = useState(project.rooms)
  const [selected, setSelected] = useState<string | null>(project.rooms[0]?.id ?? null)
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [zoom, setZoom] = useState(1)
  const active = rooms.find((r) => r.id === selected)
  const editable = project.status !== 'queued' && !busy

  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  function updateRooms(next: Room[]) {
    setRooms(next)
    setDirty(true)
    onDirty(true)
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
    return {
      x: clamp((event.clientX - bounds.left) / bounds.width),
      y: clamp((event.clientY - bounds.top) / bounds.height),
    }
  }

  async function save() {
    const invalid = rooms.some(
      (room) =>
        !room.name.trim() ||
        room.width <= 0 ||
        room.height <= 0 ||
        room.x < 0 ||
        room.y < 0 ||
        room.x + room.width > 1.000000001 ||
        room.y + room.height > 1.000000001,
    )
    if (invalid) {
      setError('Name every room and keep each rectangle inside the plan.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const next = await request<Project>('/projects/' + project.id + '/rooms', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision: project.revision, rooms }),
      })
      if (!mounted.current) return
      onSaved(next)
      setRooms(next.rooms)
      setDirty(false)
      onDirty(false)
    } catch (err) {
      if (mounted.current) setError(message(err))
    } finally {
      if (mounted.current) setBusy(false)
    }
  }

  return (
    <div className="editor-layout">
      <section className="canvas-panel">
        <div className="canvas-tools">
          <div className="tools-left">
            <button
              aria-pressed={!adding}
              onClick={() => {
                setAdding(false)
                setDraft(null)
              }}
            >
              <MousePointer2 />
              Select
            </button>
            <button
              disabled={!editable || rooms.length >= 100}
              aria-pressed={adding}
              onClick={() => {
                setAdding(!adding)
                setSelected(null)
              }}
            >
              <SquareDashed />
              {adding ? 'Cancel drawing' : 'Draw room'}
            </button>
          </div>
          <div className="zoom-controls">
            <button
              aria-label="Zoom out"
              disabled={zoom <= 1}
              onClick={() => setZoom((z) => Math.max(1, z - 0.25))}
            >
              <Minus />
            </button>
            <output>{Math.round(zoom * 100)}%</output>
            <button
              aria-label="Zoom in"
              disabled={zoom >= 2}
              onClick={() => setZoom((z) => Math.min(2, z + 0.25))}
            >
              <ZoomIn />
            </button>
            <button aria-label="Fit plan" onClick={() => setZoom(1)}>
              <Focus />
            </button>
          </div>
        </div>
        <div className="canvas-scroll">
          <div
            className="board"
            style={{ width: zoom * 100 + '%', minHeight: `calc(var(--board-min, 430px) * ${zoom})` }}
          >
            <div
              className={'plan ' + (adding ? 'drawing' : '')}
              style={{
                aspectRatio: project.width + '/' + project.height,
                width: 'min(100%, ' + Math.round((570 * zoom * project.width) / project.height) + 'px)',
              }}
              onPointerDown={(event) => {
                if (!adding || !editable || event.button !== 0) return
                const start = point(event)
                event.currentTarget.setPointerCapture(event.pointerId)
                setDraft({ start, end: start })
              }}
              onPointerMove={(event) => {
                if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
                const end = point(event)
                setDraft((current) => (current ? { ...current, end } : null))
              }}
              onPointerCancel={() => setDraft(null)}
              onPointerUp={(event) => {
                if (!draft || !event.currentTarget.hasPointerCapture(event.pointerId)) return
                const next = box({ start: draft.start, end: point(event) })
                if (next.width > 0.01 && next.height > 0.01) appendRoom(next)
                setDraft(null)
              }}
            >
              <img
                src={'/api/projects/' + project.id + '/image'}
                alt={'Original floor plan for ' + project.name}
                draggable={false}
              />
              {rooms.map((room, index) => (
                <button
                  type="button"
                  className="overlay"
                  key={room.id}
                  style={position(room)}
                  aria-label={'Select ' + room.name}
                  aria-pressed={selected === room.id}
                  disabled={adding || !editable}
                  onClick={() => setSelected(room.id)}
                >
                  <span>{index + 1}</span>
                </button>
              ))}
              {draft && <div className="overlay preview" style={position(box(draft))} />}
            </div>
          </div>
        </div>
        <div className="canvas-status">
          <span role="status">
            <i className={'dot ' + (dirty ? 'queued' : 'ready')} />
            {project.status === 'queued'
              ? 'Detecting rooms…'
              : project.status === 'failed'
                ? 'Detection failed · manual editing available'
                : adding
                  ? 'Drag to draw a room'
                  : dirty
                    ? 'Unsaved edits'
                    : 'All changes saved'}
          </span>
          <small>
            {project.width} × {project.height} px
          </small>
        </div>
      </section>
      <aside className="inspector">
        <header className="panel-head">
          <h2>Room inspector</h2>
          <Layers2 />
        </header>
        <div className="inspector-content">
          <div className="field-title">
            Rooms <span className="count">{rooms.length}</span>
          </div>
          <div className="room-list">
            {rooms.map((room, index) => (
              <button
                key={room.id}
                disabled={!editable}
                aria-pressed={selected === room.id}
                onClick={() => {
                  setSelected(room.id)
                  setAdding(false)
                }}
              >
                <span className="room-number">{String(index + 1).padStart(2, '0')}</span>
                {room.name}
                {selected === room.id && <Check />}
              </button>
            ))}
          </div>
          {!rooms.length && (
            <p className="hint">
              {project.status === 'queued'
                ? 'Detecting room boundaries…'
                : 'Draw a room or add one at the center.'}
            </p>
          )}
          <button
            className="text-btn add-centered"
            disabled={!editable || rooms.length >= 100}
            onClick={() => appendRoom({ x: 0.35, y: 0.35, width: 0.3, height: 0.3 })}
          >
            <Crosshair />
            Add centered room
          </button>
          {active && (
            <fieldset className="room-fields" disabled={!editable}>
              <legend>Selected room</legend>
              <label>
                Name
                <input
                  value={active.name}
                  maxLength={80}
                  onChange={(event) =>
                    updateRooms(
                      rooms.map((room) =>
                        room.id === active.id ? { ...room, name: event.target.value } : room,
                      ),
                    )
                  }
                />
              </label>
              <div className="bounds">
                {geometry.map((field) => (
                  <label key={field} className="capitalize">
                    {field} (%)
                    <input
                      type="number"
                      step="any"
                      min="0"
                      max="100"
                      value={Number((active[field] * 100).toFixed(3))}
                      onChange={(event) => {
                        const value = Number(event.target.value) / 100
                        updateRooms(
                          rooms.map((room) => (room.id === active.id ? { ...room, [field]: value } : room)),
                        )
                      }}
                    />
                  </label>
                ))}
              </div>
              <button
                className="remove"
                onClick={() => {
                  updateRooms(rooms.filter((room) => room.id !== active.id))
                  setSelected(null)
                }}
              >
                Remove room
              </button>
            </fieldset>
          )}
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <button className="primary save" onClick={save} disabled={!dirty || !editable}>
            <Save />
            Save edits
          </button>
        </div>
      </aside>
    </div>
  )
}
