export type Room = {
  id: string
  name: string
  x: number
  y: number
  width: number
  height: number
}

export type ProjectCard = {
  id: string
  name: string
  status: 'queued' | 'ready' | 'failed'
}

export type Project = ProjectCard & {
  width: number
  height: number
  revision: number
  rooms: Room[]
}

export async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch('/api' + path, options)
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new Error(typeof body?.detail === 'string' ? body.detail : 'Request failed (' + response.status + ').')
  }
  return response.json() as Promise<T>
}

export function samplePlan(): Promise<File> {
  const canvas = document.createElement('canvas')
  canvas.width = 760
  canvas.height = 500
  const ctx = canvas.getContext('2d')
  if (!ctx) return Promise.reject(new Error('Canvas is unavailable.'))
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, 760, 500)
  ctx.strokeStyle = '#202821'
  ctx.lineWidth = 10
  ctx.strokeRect(58, 52, 644, 396)
  ctx.beginPath()
  ctx.moveTo(411, 52)
  ctx.lineTo(411, 448)
  ctx.moveTo(411, 235)
  ctx.lineTo(702, 235)
  ctx.stroke()
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) resolve(new File([blob], 'courtyard-plan.png', { type: 'image/png' }))
      else reject(new Error('Could not create the sample.'))
    })
  })
}
