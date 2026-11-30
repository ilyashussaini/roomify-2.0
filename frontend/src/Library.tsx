import { useEffect, useState } from 'react'
import {
  ArrowDownUp,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Box,
  Check,
  Columns2,
  FolderOpen,
  Images,
  Layers2,
  Plus,
  Search,
} from 'lucide-react'
import { request, type ProjectCard } from './api'
import { Dialog } from './Dialog'
import { ImageCompare } from './Compare'

export type View = 'overview' | 'projects' | 'gallery'
type Entry = {
  id: string
  project_id: string
  project_name: string
  style: string
  provider: string
  created_at: number
}
const imagePath = (d: Entry) => '/api/projects/' + d.project_id + '/designs/' + d.id + '/image'
const label = (d: Entry) => (d.provider === 'puter' ? 'Puter AI concept' : d.provider === 'mock' ? 'Mock preview' : 'AI concept')

function ProjectTile({ item, open }: { item: ProjectCard; open: () => void }) {
  return (
    <button className="tile project-tile" onClick={open}>
      <div className="plan-thumb">
        <img loading="lazy" src={'/api/projects/' + item.id + '/image?thumbnail=true'} alt="" />
        <span className="tile-tag">
          <i className={'dot ' + item.status} />
          {item.status === 'queued' ? 'Detecting' : item.status === 'failed' ? 'Manual edit' : 'Editable'}
        </span>
      </div>
      <div className="tile-details">
        <div>
          <h3>{item.name}</h3>
          <small>
            Floor plan <b>·</b> {item.width} × {item.height} px
          </small>
        </div>
        <ArrowUpRight size={17} />
      </div>
    </button>
  )
}

export function Library({
  view,
  projects,
  recent,
  loaded,
  open,
  navigate,
  create,
  sample,
  busy,
}: {
  view: View
  projects: ProjectCard[]
  recent: string[]
  loaded: boolean
  busy: boolean
  open: (id: string, design?: string) => void
  navigate: (v: View) => void
  create: () => void
  sample: () => void
}) {
  const [entries, setEntries] = useState<Entry[]>([])
  const [more, setMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [query, setQuery] = useState('')
  const [alpha, setAlpha] = useState(false)
  const [choosing, setChoosing] = useState(false)
  const [selected, setSelected] = useState<Entry[]>([])
  const [compare, setCompare] = useState(false)
  const gallery = view === 'gallery'
  const overview = view === 'overview'
  const limit = gallery ? 24 : 3
  useEffect(() => {
    if (view === 'projects') return
    const controller = new AbortController()
    setLoading(true)
    request<{ designs: Entry[]; more: boolean }>('/gallery?limit=' + limit, { signal: controller.signal })
      .then((r) => {
        setEntries(r.designs)
        setMore(r.more)
        setError('')
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('Could not load saved visualizations.')
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [view, limit, refresh])
  async function loadMore() {
    setLoading(true)
    try {
      const next = await request<{ designs: Entry[]; more: boolean }>(
        `/gallery?limit=${limit}&offset=${entries.length}`,
      )
      setEntries((prev) => [...new Map([...prev, ...next.designs].map((e) => [e.id, e])).values()])
      setMore(next.more)
      setError('')
    } catch {
      setError('Could not load more visualizations.')
    } finally {
      setLoading(false)
    }
  }
  const list = projects.filter((p) => p.name.toLowerCase().includes(query.toLowerCase()))
  const rank = new Map(recent.map((id, i) => [id, i]))
  list.sort(
    (a, b) =>
      (alpha ? 0 : (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity)) ||
      a.name.localeCompare(b.name),
  )
  return (
    <>
      <header className="page-head">
        <div>
          <h1>{overview ? 'Workspace overview' : gallery ? 'Visualization gallery' : 'Projects'}</h1>
          <p>
            {overview
              ? 'Your floor plans, design studies, and saved concepts.'
              : gallery
                ? 'Browse saved studies or compare two visualizations.'
                : 'Browse and edit the floor plans in your workspace.'}
          </p>
        </div>
        {gallery && entries.length > 1 && (
          <button
            className="outline"
            onClick={() => {
              setChoosing(!choosing)
              setSelected([])
            }}
          >
            <Columns2 />
            {choosing ? 'Cancel selection' : 'Compare designs'}
          </button>
        )}
      </header>
      {overview && (
        <article className="feature">
          <div className="feature-copy">
            <div className="eyebrow">
              <Box size={14} /> Sample project
            </div>
            <h2>Courtyard House</h2>
            <p>Explore a three-room plan, edit its boundaries, and try a design study.</p>
            <button className="primary" disabled={busy} onClick={sample}>
              Try sample plan <ArrowUpRight />
            </button>
          </div>
          <picture className="model">
            <source media="(min-width: 1000px)" srcSet="/references/courtyard-wide.webp" />
            <img
              src="/references/courtyard.webp"
              alt="Architectural scale model of a timber and plaster courtyard house"
            />
          </picture>
        </article>
      )}
      {!gallery && (
        <section className="collection">
          <div className="section-head">
            <h2>
              {overview
                ? recent.some((id) => projects.some((p) => p.id === id))
                  ? 'Recent projects'
                  : 'Project library'
                : 'All projects'}{' '}
              <span className="count">{projects.length}</span>
            </h2>
            {overview ? (
              <button className="text-btn" onClick={() => navigate('projects')}>
                View all projects <ArrowRight />
              </button>
            ) : (
              <div className="list-controls">
                <label className="search">
                  <Search />
                  <input
                    aria-label="Search projects"
                    placeholder="Search projects"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </label>
                <button className="outline compact" onClick={() => setAlpha(!alpha)}>
                  <ArrowDownUp />
                  {alpha ? 'A–Z' : 'Last opened'}
                </button>
              </div>
            )}
          </div>
          {!loaded ? (
            <div className="skeleton" role="status">
              Loading projects…
            </div>
          ) : list.length ? (
            <div className="cards">
              {(overview ? list.slice(0, 3) : list).map((p) => (
                <ProjectTile key={p.id} item={p} open={() => open(p.id)} />
              ))}
            </div>
          ) : (
            <div className="empty">
              <FolderOpen />
              <div>
                <h3>{query ? 'No matching projects' : 'Start your project library'}</h3>
                <p>
                  {query
                    ? 'Try a different project name.'
                    : 'Upload a floor plan to create your first project.'}
                </p>
              </div>
              {!query && (
                <button className="outline" disabled={busy} onClick={create}>
                  <Plus />
                  New project
                </button>
              )}
            </div>
          )}
        </section>
      )}
      {view !== 'projects' && (
        <section className={gallery ? 'collection gallery-collection' : 'collection'}>
          <div className="section-head">
            <h2>{overview ? 'Saved visualizations' : 'Saved designs'}</h2>
            {overview && (
              <button className="text-btn" onClick={() => navigate('gallery')}>
                View gallery <ArrowRight />
              </button>
            )}
            {choosing && (
              <button
                className="primary compact"
                disabled={selected.length !== 2}
                onClick={() => setCompare(true)}
              >
                <Columns2 />
                Compare ({selected.length}/2)
              </button>
            )}
          </div>
          {error && (
            <p className="error" role="alert">
              {error} <button onClick={() => setRefresh((n) => n + 1)}>Reload</button>
            </p>
          )}
          {entries.length ? (
            <div className="cards">
              {entries.map((d) => {
                const picked = selected.some((x) => x.id === d.id)
                return (
                  <button
                    key={d.id}
                    className={'tile design-tile' + (picked ? ' picked' : '')}
                    aria-pressed={choosing ? picked : undefined}
                    disabled={choosing && !picked && selected.length === 2}
                    onClick={() =>
                      choosing
                        ? setSelected((prev) => (picked ? prev.filter((x) => x.id !== d.id) : [...prev, d]))
                        : open(d.project_id, d.id)
                    }
                  >
                    <div className="design-thumb">
                      <img loading="lazy" src={imagePath(d) + '?thumbnail=true'} alt="" />
                      <span className="tile-tag">
                        <Layers2 size={12} />
                        {label(d)}
                      </span>
                      {choosing && <span className="pick-circle">{picked && <Check />}</span>}
                    </div>
                    <div className="tile-details">
                      <div>
                        <h3>{d.project_name}</h3>
                        <small>
                          {d.style} <b>·</b>{' '}
                          {new Date(d.created_at * 1000).toLocaleDateString(undefined, {
                            month: 'short',
                            day: 'numeric',
                            year: 'numeric',
                          })}
                        </small>
                      </div>
                      <ArrowUpRight size={17} />
                    </div>
                  </button>
                )
              })}
            </div>
          ) : loading ? (
            <div className="skeleton" role="status">
              Loading visualizations…
            </div>
          ) : (
            !error && (
              <div className="empty">
                <Images />
                <div>
                  <h3>Your gallery starts in the studio</h3>
                  <p>Generate a design from a project to save it here.</p>
                </div>
                <button className="outline" onClick={() => navigate('projects')}>
                  <BookOpen />
                  Browse projects
                </button>
              </div>
            )
          )}
          {more && gallery && (
            <button className="outline load-more" disabled={loading} onClick={loadMore}>
              {loading ? 'Loading…' : 'Load more designs'}
            </button>
          )}
        </section>
      )}
      {compare && selected.length === 2 && (
        <Dialog wide title="Compare designs" close={() => setCompare(false)}>
          <ImageCompare before={frame(selected[0])} after={frame(selected[1])} />
          <div className="compare-actions">
            {selected.map((d) => (
              <button key={d.id} className="outline" onClick={() => open(d.project_id, d.id)}>
                Open {d.style} study <ArrowUpRight />
              </button>
            ))}
          </div>
        </Dialog>
      )}
    </>
  )
}
function frame(d: Entry) {
  const name = `${d.project_name} · ${d.style} · ${label(d)}`
  return { src: imagePath(d), label: name, alt: name }
}
