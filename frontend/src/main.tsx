import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Box,
  ChevronRight,
  FileImage,
  FolderOpen,
  GalleryHorizontalEnd,
  Grid2X2,
  LayoutDashboard,
  PanelsTopLeft,
  Plus,
  Scan,
  Upload,
  Workflow,
} from 'lucide-react'
import '@fontsource-variable/dm-sans/wght.css'
import '@fontsource/instrument-serif/latin-400.css'
import './style.css'
import { request, samplePlan, type Project, type ProjectCard, type Room } from './api'
import { Library, type View } from './Library'
import { Editor } from './Editor'
import { DesignStudio } from './DesignStudio'
import { Dialog } from './Dialog'

const sections = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'projects', label: 'Projects', icon: FolderOpen },
  { id: 'gallery', label: 'Gallery', icon: GalleryHorizontalEnd },
] as const
const readRoute = () => window.location.hash.slice(1) || '/overview'
const message = (err: unknown) => (err instanceof Error ? err.message : 'Could not complete this request.')
function initialRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem('roomify.recent') || '[]')
    return Array.isArray(v) ? v.filter((id) => typeof id === 'string') : []
  } catch {
    return []
  }
}

function App() {
  const [route, setRoute] = useState(readRoute)
  const routeRef = useRef(route)
  const navigationVersion = useRef(0)
  const dirty = useRef(false)
  const [projects, setProjects] = useState<ProjectCard[]>([])
  const [loaded, setLoaded] = useState(false)
  const [recent, setRecent] = useState(initialRecent)
  const [project, setProject] = useState<Project | null>(null)
  const [listError, setListError] = useState('')
  const [detailError, setDetailError] = useState('')
  const [sampleFailure, setSampleFailure] = useState<{ message: string; image?: File } | null>(null)
  const [listAttempt, retryList] = useState(0)
  const [detailAttempt, retryDetail] = useState(0)
  const [saving, setSaving] = useState<Set<string>>(() => new Set())
  const [upload, setUpload] = useState(false)
  const [busy, setBusy] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [name, setName] = useState('')
  const [formError, setFormError] = useState('')
  const [, section, id, designId] = route.split('/')
  const inProject = (section === 'editor' || section === 'studio') && !!id
  const page: View = section === 'projects' || section === 'gallery' ? section : 'overview'
  const current = inProject && project?.id === id ? project : null

  function applyProject(snapshot: Project) {
    // A detail GET can arrive after a newer PUT for the same project.
    setProject((previous) =>
      previous?.id === snapshot.id && previous.revision > snapshot.revision ? previous : snapshot,
    )
  }

  useEffect(() => {
    const change = () => {
      const next = readRoute()
      if (next === routeRef.current) return
      if (dirty.current && !window.confirm('Discard unsaved room edits?')) {
        window.history.replaceState(null, '', '#' + routeRef.current)
        return
      }
      dirty.current = false
      if (next.split('/')[2] !== routeRef.current.split('/')[2]) setProject(null)
      navigationVersion.current++
      routeRef.current = next
      setRoute(next)
      setUpload(false)
      setDetailError('')
      setSampleFailure(null)
      window.scrollTo(0, 0)
    }
    function before(event: BeforeUnloadEvent) {
      if (dirty.current) {
        event.preventDefault()
        event.returnValue = true
      }
    }
    window.addEventListener('hashchange', change)
    window.addEventListener('beforeunload', before)
    return () => {
      window.removeEventListener('hashchange', change)
      window.removeEventListener('beforeunload', before)
    }
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    request<ProjectCard[]>('/projects', { signal: controller.signal })
      .then((items) => {
        // A creation can finish while the initial library snapshot is in flight.
        setProjects((known) => [...new Map([...items, ...known].map((item) => [item.id, item])).values()])
        setListError('')
        setLoaded(true)
      })
      .catch((err) => {
        if (!controller.signal.aborted) setListError(message(err))
      })
    return () => controller.abort()
  }, [listAttempt])
  useEffect(() => {
    if (!inProject) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function load() {
      try {
        const p = await request<Project>('/projects/' + id, { signal: controller.signal })
        if (controller.signal.aborted) return
        applyProject(p)
        setProjects((prev) => prev.map((item) => (item.id === id ? p : item)))
        setDetailError('')
        if (p.status === 'queued') timer = setTimeout(load, 1000)
      } catch (err) {
        if (!controller.signal.aborted) setDetailError(message(err))
      }
    }
    void load()
    setRecent((prev) => {
      const next = [id, ...prev.filter((key) => key !== id)].slice(0, 50)
      try {
        localStorage.setItem('roomify.recent', JSON.stringify(next))
      } catch {
        /* Browser storage is optional. */
      }
      return next
    })
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [id, inProject, detailAttempt])
  useEffect(() => {
    document.title =
      (current?.name ?? (inProject ? 'Project' : sections.find((s) => s.id === page)?.label)) + ' · Roomify'
  }, [current, inProject, page])
  const go = (next: string) => {
    window.location.hash = next
  }
  function openUpload() {
    if (busy) return
    setFile(null)
    setName('')
    setFormError('')
    setUpload(true)
  }
  async function create(sample = false, retryImage?: File) {
    if (busy || (!sample && !file)) return
    if (dirty.current && !window.confirm('Discard unsaved room edits and open a new project?')) return
    let image = sample ? retryImage : file
    const origin = navigationVersion.current
    setBusy(true)
    setFormError('')
    setSampleFailure(null)
    try {
      image ??= await samplePlan()
      const data = new FormData()
      data.set('name', sample ? 'Courtyard House' : name.trim())
      data.set('image', image)
      const p = await request<Project>('/projects', { method: 'POST', body: data })
      setProjects((prev) => (prev.some((item) => item.id === p.id) ? prev : [...prev, p]))
      if (origin !== navigationVersion.current || readRoute() !== routeRef.current) return
      setUpload(false)
      dirty.current = false
      go('/editor/' + p.id)
    } catch (err) {
      if (origin === navigationVersion.current) {
        if (sample) setSampleFailure({ message: message(err), image: image ?? undefined })
        else setFormError(message(err))
      }
    } finally {
      setBusy(false)
    }
  }
  async function saveRooms(source: Project, rooms: Room[]) {
    setSaving((previous) => new Set(previous).add(source.id))
    try {
      const saved = await request<Project>('/projects/' + source.id + '/rooms', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision: source.revision, rooms }),
      })
      if (routeRef.current.split('/')[2] === saved.id) {
        applyProject(saved)
      }
    } finally {
      setSaving((previous) => {
        const next = new Set(previous)
        next.delete(source.id)
        return next
      })
    }
  }
  function chooseFile(next: File | undefined) {
    if (!next) return
    setFile(next)
    if (!name.trim())
      setName(
        next.name
          .replace(/\.[^.]+$/, '')
          .replace(/[-_]/g, ' ')
          .slice(0, 100),
      )
  }
  const title = inProject ? 'Projects' : sections.find((s) => s.id === page)?.label
  return (
    <div className="shell">
      <a
        href="#content"
        className="skip"
        onClick={(e) => {
          e.preventDefault()
          document.getElementById('content')?.focus()
        }}
      >
        Skip to content
      </a>
      <aside className="rail">
        <a className="wordmark" href="#/overview" aria-label="Roomify overview">
          <img src="/roomify.svg" alt="" />
          <span>Roomify</span>
        </a>
        <nav aria-label="Workspace navigation">
          {sections.map(({ id: key, label, icon: Icon }) => (
            <a
              key={key}
              href={'#/' + key}
              aria-current={(inProject ? key === 'projects' : key === page) ? 'page' : undefined}
            >
              <Icon />
              {label}
            </a>
          ))}
        </nav>
        <div className="rail-foot">
          <span className="workspace-icon">
            <Box />
          </span>
          <div>
            Design workspace<small>Roomify 2.0</small>
          </div>
        </div>
      </aside>
      <div className="main-wrap">
        <header className="topbar">
          <div className="crumb">
            <PanelsTopLeft />
            <span>Workspace</span>
            <ChevronRight />
            {inProject ? <a href="#/projects">{title}</a> : <strong>{title}</strong>}
            {inProject && (
              <>
                <ChevronRight />
                <strong>{section === 'studio' ? 'Design studio' : 'Editor'}</strong>
              </>
            )}
          </div>
          <button className="primary" disabled={busy} onClick={openUpload}>
            <Plus />
            New project
          </button>
        </header>
        <main id="content" tabIndex={-1}>
          {!inProject && listError && (
            <div className="error" role="alert">
              {listError}{' '}
              <button
                onClick={() => {
                  setListError('')
                  retryList((n) => n + 1)
                }}
              >
                Retry
              </button>
            </div>
          )}
          {inProject && detailError && (
            <div className="error" role="alert">
              {detailError}{' '}
              <button
                onClick={() => {
                  setDetailError('')
                  retryDetail((n) => n + 1)
                }}
              >
                Retry
              </button>
            </div>
          )}
          {!inProject && sampleFailure && (
            <div className="error" role="alert">
              {sampleFailure.message}{' '}
              <button disabled={busy} onClick={() => void create(true, sampleFailure.image)}>
                Retry
              </button>
            </div>
          )}
          {inProject ? (
            current ? (
              <>
                <header className="page-head project-head">
                  <div>
                    <h1>{current.name}</h1>
                    <p>
                      <FileImage />
                      {current.width} × {current.height} px <b>·</b> {current.rooms.length} saved rooms
                    </p>
                  </div>
                </header>
                <nav className="project-tabs" aria-label="Project tools">
                  <a aria-current={section === 'editor' ? 'page' : undefined} href={'#/editor/' + id}>
                    <Scan />
                    Floor plan
                  </a>
                  <a aria-current={section === 'studio' ? 'page' : undefined} href={'#/studio/' + id}>
                    <Workflow />
                    Design studio
                  </a>
                </nav>
                {section === 'studio' ? (
                  <DesignStudio key={id + (designId ?? '')} projectId={id} initialDesign={designId} />
                ) : (
                  <Editor
                    key={id + current.status}
                    project={current}
                    onSave={saveRooms}
                    busy={saving.has(id)}
                    onDirty={(v) => {
                      dirty.current = v
                    }}
                  />
                )}
              </>
            ) : (
              !detailError && (
                <div className="skeleton" role="status">
                  Opening project…
                </div>
              )
            )
          ) : (
            <Library
              key={page}
              view={page}
              projects={projects}
              loaded={loaded}
              recent={recent}
              busy={busy}
              create={openUpload}
              sample={() => void create(true)}
              open={(projectId, d) => go(d ? '/studio/' + projectId + '/' + d : '/editor/' + projectId)}
              navigate={(v) => go('/' + v)}
            />
          )}
        </main>
      </div>
      {upload && (
        <Dialog
          title="Create a project"
          close={() => {
            if (!busy) setUpload(false)
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void create()
            }}
          >
            <label
              className="file-drop"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                chooseFile(e.dataTransfer.files[0])
              }}
            >
              <Upload />
              <strong>{file ? file.name : 'Choose a floor plan'}</strong>
              <small>{file ? 'Select another image' : 'Drop a PNG or JPEG here, or browse files'}</small>
              <input
                aria-label="Floor plan file"
                type="file"
                accept="image/png,image/jpeg"
                onChange={(e) => chooseFile(e.target.files?.[0])}
              />
            </label>
            <label>
              Project name
              <input
                required
                maxLength={100}
                value={name}
                placeholder="e.g. Courtyard House"
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            {formError && (
              <p className="error" role="alert">
                {formError}
              </p>
            )}
            <button disabled={busy || !file || !name.trim()} className="primary">
              <Grid2X2 />
              {busy ? 'Creating project…' : 'Create project'}
            </button>
          </form>
        </Dialog>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
