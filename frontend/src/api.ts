export type Room = {
  id: string
  name: string
  x: number
  y: number
  width: number
  height: number
}

export type ProjectCard = {
  width: number
  height: number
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
    throw new Error(
      typeof body?.detail === 'string' ? body.detail : 'Request failed (' + response.status + ').',
    )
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
  // Fine furniture and joinery lines stay visually distinct from cut walls.
  ctx.lineWidth = 2
  ctx.strokeStyle = '#9ca69c'
  const rect = (x: number, y: number, w: number, h: number) => ctx.strokeRect(x, y, w, h)
  const line = (x: number, y: number, endX: number, endY: number) => {
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(endX, endY)
    ctx.stroke()
  }
  // Living room with sofa, low table and dining chairs.
  rect(83, 86, 112, 49)
  rect(90, 94, 48, 34)
  rect(140, 94, 48, 34)
  rect(104, 157, 68, 31)
  rect(300, 150, 53, 88)
  for (const y of [158, 204]) {
    rect(286, y, 13, 25)
    rect(354, y, 13, 25)
  }
  // Bedroom and kitchen fittings.
  rect(520, 68, 115, 95)
  rect(525, 72, 48, 23)
  rect(580, 72, 48, 23)
  line(520, 105, 635, 105)
  rect(482, 69, 27, 26)
  rect(645, 69, 27, 26)
  rect(643, 256, 45, 170)
  rect(490, 382, 151, 44)
  rect(569, 389, 42, 30)
  rect(649, 304, 33, 45)
  ctx.fillStyle = '#5d695e'
  ctx.textAlign = 'center'
  ctx.font = '14px sans-serif'
  ctx.fillText('Living & dining', 231, 311)
  ctx.fillText('Bedroom', 551, 200)
  ctx.fillText('Kitchen', 543, 326)
  // Narrow glazed openings keep the outer perimeter legible at thumbnail size.
  for (const [x, y, width] of [
    [154, 52, 118],
    [517, 52, 93],
    [177, 448, 78],
  ]) {
    ctx.fillStyle = '#f4f6ef'
    ctx.fillRect(x, y - 4, width, 8)
    ctx.strokeStyle = '#5f705f'
    ctx.lineWidth = 1
    line(x, y, x + width, y)
    line(x + width / 2, y - 4, x + width / 2, y + 4)
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(new File([blob], 'courtyard-plan.png', { type: 'image/png' }))
      else reject(new Error('Could not create the sample.'))
    })
  })
}
