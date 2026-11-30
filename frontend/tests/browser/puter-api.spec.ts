import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'

const temporaryURL = 'https://result.puter.test/temporary/concept.png'

for (const scenario of ['late result', 'interrupted download'] as const) {
  test(`Puter recovers a ${scenario} through FastAPI and the gallery`, async ({ page, request }) => {
    const name = `Recovery ${randomUUID()}`
    const [source, concept] = await page.evaluate(() =>
      ['white', '#336699'].map((color) => {
        const canvas = document.createElement('canvas')
        canvas.width = 64
        canvas.height = 48
        const context = canvas.getContext('2d')!
        context.fillStyle = color
        context.fillRect(0, 0, 64, 48)
        return canvas.toDataURL('image/png')
      }),
    )
    const bytes = (uri: string) => Buffer.from(uri.split(',')[1], 'base64')
    const project = await request.post('/api/projects', {
      multipart: { name, image: { name: 'plan.png', mimeType: 'image/png', buffer: bytes(source) } },
    })
    expect(project.status()).toBe(201)
    const { id } = await project.json()
    const path = `/api/projects/${id}/designs`
    let downloads = 0
    await page.route(temporaryURL, (route) => {
      if (++downloads === 1) return route.abort('failed')
      return route.fulfill({ contentType: 'image/png', body: bytes(concept) })
    })
    const late = scenario === 'late result'
    await page.route('https://js.puter.com/v2/', (route) => route.fulfill({
      contentType: 'application/javascript',
      body: `
        window.modelCalls = 0
        window.puter = {
          auth: { isSignedIn: () => true, getMonthlyUsage: async () => ({ allowanceInfo: { remaining: 1 } }) },
          ai: { txt2img: async () => {
            window.modelCalls++
            if (${late}) await new Promise(resolve => { window.releaseResult = resolve })
            return { src: ${JSON.stringify(late ? concept : temporaryURL)} }
          } }
        }
      `,
    }))
    await page.goto('/#/studio/' + id)
    if (late) await page.clock.install()
    const renderer = page.getByLabel('Renderer')
    await renderer.selectOption('puter')
    await page.getByLabel('Roomify publishing key').fill('browser-test-publisher-key-for-roomify')
    await page.getByRole('checkbox').check()
    await page.getByRole('button', { name: 'Generate with Puter AI' }).click()
    await expect.poll(() => page.evaluate('window.modelCalls')).toBe(1)
    const history = async () => (await (await request.get(path)).json()).designs
    if (late) {
      await page.clock.fastForward(300_001)
      await expect(page.getByRole('status').filter({ hasText: 'not confirmed' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Generation in progress' })).toBeDisabled()
      expect(await history()).toMatchObject([{ status: 'running', attempts: 1 }])
      await page.evaluate('window.releaseResult()')
    } else {
      await expect(page.getByRole('alert')).toContainText('download failed')
      await renderer.selectOption('mock')
      await renderer.selectOption('puter')
      await expect(page.getByRole('link', { name: 'Open returned image' })).toHaveAttribute('href', temporaryURL)
      expect(await history()).toMatchObject([{ status: 'running', attempts: 1 }])
      await page.getByRole('button', { name: 'Retry image download and save' }).click()
    }
    await expect(page.getByRole('button', { name: 'Full concept' })).toBeVisible()
    expect(await history()).toMatchObject([{ status: 'ready', attempts: 1 }])
    expect(await page.evaluate('window.modelCalls')).toBe(1)
    expect(downloads).toBe(late ? 0 : 2)

    await page.goto('/#/gallery')
    await page.reload()
    await page.getByRole('button').filter({ has: page.getByRole('heading', { name }) }).click()
    const image = page.getByRole('img', { name: 'Modern architectural visualization' })
    await expect(image).toBeVisible()
    expect(await image.evaluate(async (node: HTMLImageElement) => {
      await node.decode()
      const context = document.createElement('canvas').getContext('2d')!
      context.drawImage(node, 0, 0)
      return [node.naturalWidth, node.naturalHeight, ...context.getImageData(10, 10, 1, 1).data]
    })).toEqual([64, 48, 51, 102, 153, 255])
  })
}
