import { test, expect, type Page } from '@playwright/test'

const original = {
  id: 'p1',
  name: 'Court House',
  width: 760,
  height: 500,
  status: 'ready',
  revision: 1,
  rooms: [{ id: 'r1', name: 'Study', x: 0.1, y: 0.1, width: 0.5, height: 0.5 }],
}
const defaults = {
  style: 'Modern',
  provider: 'mock',
  model: 'oblique-v2',
  lighting: 'Daylight',
  floor_finish: 'Style palette',
  status: 'ready',
  created_at: 1000,
  error: null,
  retry_at: null,
  attempts: 1,
}
async function workspace(page: Page, empty = false) {
  let project = structuredClone(original)
  const designs = [
    { ...defaults, id: 'd1' },
    { ...defaults, id: 'd2', style: 'Industrial' },
  ]
  let generated: Record<string, string> | undefined
  let countdown = 0
  await page.route('**/api/**', async (route) => {
    const req = route.request(),
      path = new URL(req.url()).pathname
    if (path.endsWith('/image'))
      return route.fulfill({ path: 'public/references/modern.webp', contentType: 'image/webp' })
    if (path === '/api/gallery')
      return route.fulfill({
        json: {
          designs: empty ? [] : designs.map((d) => ({ ...d, project_id: 'p1', project_name: project.name })),
          more: false,
        },
      })
    if (path === '/api/projects') {
      if (req.method() === 'POST') {
        empty = false
        project.name = 'Garden flat'
        return route.fulfill({ status: 201, json: project })
      }
      return route.fulfill({ json: empty ? [] : [project] })
    }
    if (path.endsWith('/rooms')) {
      const body = req.postDataJSON()
      expect(body.revision).toBe(project.revision)
      project = { ...project, rooms: body.rooms, revision: project.revision + 1 }
      return route.fulfill({ json: project })
    }
    if (path.endsWith('/designs')) {
      if (req.method() === 'POST') {
        generated = req.postDataJSON()
        const next = { ...defaults, ...generated, id: 'd3', status: 'queued' }
        designs.unshift(next)
        countdown = 2
        return route.fulfill({ status: 202, json: next })
      }
      if (countdown && --countdown === 0) designs[0].status = 'ready'
      return route.fulfill({
        json: {
          styles: ['Modern', 'Scandinavian', 'Minimalist', 'Industrial'],
          lighting: ['Daylight', 'Warm evening'],
          floor_finishes: ['Style palette', 'Natural oak'],
          live: false,
          designs,
        },
      })
    }
    if (path === '/api/projects/p1') return route.fulfill({ json: project })
    return route.fulfill({ status: 404, json: { detail: 'Unknown project' } })
  })
  return { submission: () => generated }
}

test('upload from an empty workspace and reopen the saved plan', async ({ page }) => {
  await workspace(page, true)
  await page.goto('/')
  await expect(page.getByText('Start your project library')).toBeVisible()
  await page.getByRole('button', { name: 'New project' }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog
    .getByLabel('Floor plan file')
    .setInputFiles({ name: 'Garden-flat.png', mimeType: 'image/png', buffer: Buffer.from([0]) })
  await expect(dialog.getByLabel('Project name')).toHaveValue('Garden flat')
  await dialog.getByRole('button', { name: 'Create project' }).click()
  await expect(page.getByRole('heading', { name: 'Garden flat' })).toBeVisible()
  await page
    .getByRole('navigation', { name: 'Workspace navigation' })
    .getByRole('link', { name: 'Projects' })
    .click()
  await page.getByLabel('Search projects').fill('missing')
  await expect(page.getByText('No matching projects')).toBeVisible()
  await page.getByLabel('Search projects').fill('garden')
  await page.getByRole('button', { name: /Editable Garden flat/ }).click()
  await expect(page.getByRole('heading', { name: 'Room inspector' })).toBeVisible()
})

test('edit geometry, keep unsaved work and reopen a saved edit', async ({ page }) => {
  await workspace(page)
  await page.goto('/#/editor/p1')
  await page.getByRole('button', { name: 'Add centered room' }).click()
  await page.getByLabel('Name', { exact: true }).fill('Reading room')
  await page.getByLabel('width (%)', { exact: true }).fill('22')
  page.once('dialog', (d) => d.dismiss())
  await page.getByRole('link', { name: 'Design studio' }).click()
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Reading room')
  await page.getByRole('button', { name: 'Save edits' }).click()
  await expect(page.getByText('All changes saved')).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: 'Select Reading room', exact: true }).click()
  await expect(page.getByLabel('width (%)', { exact: true })).toHaveValue('22')
  await page.getByRole('button', { name: 'Zoom in' }).click()
  await expect(page.locator('.zoom-controls output')).toHaveText('125%')
  await expect(page.getByRole('button', { name: 'Remove room' })).toBeEnabled()
})

test('compare saved studies, reopen one, then generate with explicit mock settings', async ({ page }) => {
  const api = await workspace(page)
  await page.goto('/#/gallery')
  await page.getByRole('button', { name: 'Compare designs' }).click()
  await page.locator('.design-tile').nth(0).click()
  await page.locator('.design-tile').nth(1).click()
  await page.getByRole('button', { name: 'Compare (2/2)' }).click()
  const dialog = page.getByRole('dialog')
  const slider = dialog.getByRole('slider')
  await slider.focus()
  await slider.press('ArrowRight')
  await expect(slider).toHaveValue('51')
  await dialog.getByRole('button', { name: 'Open Industrial study' }).click()
  await expect(page.getByText('Industrial study', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Industrial', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await page.getByRole('button', { name: 'Side by side' }).click()
  await expect(page.locator('figcaption').filter({ hasText: 'Mock preview' })).toBeVisible()
  await page.getByRole('button', { name: 'Scandinavian', exact: true }).click()
  await page.getByLabel('Lighting').selectOption('Warm evening')
  await page.getByLabel('Floor finish').selectOption('Natural oak')
  await page.getByRole('button', { name: 'Regenerate mock preview' }).click()
  await expect(page.getByRole('button', { name: 'Generation in progress' })).toBeDisabled()
  await expect(page.getByText('Scandinavian study', { exact: true })).toBeVisible()
  expect(api.submission()).toEqual({
    style: 'Scandinavian',
    lighting: 'Warm evening',
    floor_finish: 'Natural oak',
    provider: 'mock',
  })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('draw a room on the plan, then remove and persist it', async ({ page }) => {
  await workspace(page)
  await page.goto('/#/editor/p1')
  await page.getByRole('button', { name: 'Draw room' }).click()
  const plan = page.locator('.plan')
  await plan.scrollIntoViewIfNeeded()
  const bounds = await plan.boundingBox()
  if (!bounds) throw new Error('Floor plan is unavailable')
  await page.mouse.move(bounds.x + bounds.width * 0.21, bounds.y + bounds.height * 0.22)
  await page.mouse.down()
  await page.mouse.move(bounds.x + bounds.width * 0.51, bounds.y + bounds.height * 0.47, { steps: 5 })
  await page.mouse.up()
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('New room')
  expect(Number(await page.getByLabel('width (%)').inputValue())).toBeCloseTo(30, 0)
  await page.getByRole('button', { name: 'Remove room' }).click()
  await page.getByRole('button', { name: 'Save edits' }).click()
  await expect(page.getByText('All changes saved')).toBeVisible()
  await expect(page.locator('.overlay')).toHaveCount(1)
})
