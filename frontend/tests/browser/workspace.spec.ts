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

function gate() {
  let release!: () => void
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

const sample = { ...original, id: 'sample', name: 'Courtyard House' }

test('empty library blocks new uploads until sample creation finishes', async ({ page }) => {
  await workspace(page, true)
  const started = gate()
  const finish = gate()
  await page.route('**/api/projects', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    started.release()
    await finish.promise
    await route.fulfill({ status: 201, json: sample })
  })
  await page.route('**/api/projects/sample', (route) => route.fulfill({ json: sample }))
  await page.goto('/')

  const emptyNewProject = page.getByRole('main').getByRole('button', { name: 'New project', exact: true })
  const headerNewProject = page.getByRole('banner').getByRole('button', { name: 'New project', exact: true })
  await expect(emptyNewProject).toBeEnabled()
  await page.getByRole('button', { name: 'Try sample plan' }).click()
  await started.promise
  try {
    await expect(headerNewProject).toBeDisabled()
    await expect(emptyNewProject).toBeDisabled()
    // Send a pointer click while the POST is held instead of waiting for the button to become enabled.
    await emptyNewProject.click({ force: true })
    await expect(page.getByRole('dialog')).toHaveCount(0)
  } finally {
    finish.release()
  }

  await expect(page).toHaveURL(/#\/editor\/sample$/)
  await expect(page.getByRole('heading', { name: sample.name, exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Overview', exact: true }).click()
  await expect(page.getByRole('button', { name: /Editable Courtyard House/ })).toBeVisible()
  await headerNewProject.click()
  const form = page.getByRole('dialog', { name: 'Create a project' })
  await form.getByLabel('Project name', { exact: true }).fill('Next project')
  await expect(form.getByLabel('Project name', { exact: true })).toHaveValue('Next project')
})

test('late sample creation keeps the active draft and its navigation warning', async ({ page }) => {
  await workspace(page)
  const started = gate()
  const finish = gate()
  await page.route('**/api/projects', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    started.release()
    await finish.promise
    await route.fulfill({ status: 201, json: sample })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Try sample plan' }).click()
  await started.promise
  await page.getByRole('button', { name: /Editable Court House/ }).click()
  await page.getByLabel('Name', { exact: true }).fill('Private draft')
  finish.release()
  // New project is re-enabled in the same render that processes the response.
  await expect(page.locator('.topbar button')).toBeEnabled()
  await expect(page).toHaveURL(/#\/editor\/p1$/)
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Private draft')
  await expect(page.getByText('Unsaved edits')).toBeVisible()
  const warning = page.waitForEvent('dialog')
  const leave = page.getByRole('link', { name: 'Design studio' }).click()
  await (await warning).dismiss()
  await leave
  await expect(page).toHaveURL(/#\/editor\/p1$/)
  await page.getByRole('button', { name: 'Save edits' }).click()
  await expect(page.getByText('All changes saved')).toBeVisible()
  await page.getByRole('link', { name: 'Overview', exact: true }).click()
  await expect(page.getByRole('button', { name: /Editable Courtyard House/ })).toBeVisible()
})

for (const reopen of ['after completion', 'before completion']) {
  test('room save survives switching tabs and reopening ' + reopen, async ({ page }) => {
    await workspace(page)
    const started = gate()
    const finish = gate()
    let saved = structuredClone(original)
    const revisions: number[] = []
    await page.route('**/api/projects/p1', (route) => route.fulfill({ json: saved }))
    await page.route('**/api/projects/p1/rooms', async (route) => {
      const body = route.request().postDataJSON()
      revisions.push(body.revision)
      if (body.revision !== saved.revision)
        return route.fulfill({ status: 409, json: { detail: 'Revision conflict' } })
      started.release()
      await finish.promise
      saved = { ...saved, rooms: body.rooms, revision: saved.revision + 1 }
      await route.fulfill({ json: saved })
    })
    await page.goto('/#/editor/p1')
    await page.getByRole('button', { name: 'Add centered room' }).click()
    await page.getByLabel('Name', { exact: true }).fill('Reading room')
    await page.getByLabel('width (%)').fill('24')
    await expect(page.getByText('Unsaved edits')).toBeVisible()
    await page.getByRole('button', { name: 'Save edits' }).click()
    await started.promise
    page.on('dialog', (d) => d.accept())
    await page.getByRole('link', { name: 'Design studio' }).click()
    await expect(page.getByRole('heading', { name: 'Design settings' })).toBeVisible()
    if (reopen === 'before completion') {
      await page.getByRole('link', { name: 'Floor plan' }).click()
      await expect(page.getByLabel('Name', { exact: true })).toBeDisabled()
      await expect(page.getByText('Saving room edits…')).toBeVisible()
    }
    finish.release()
    await expect(page.getByText(/2 saved rooms/)).toBeVisible()
    if (reopen === 'after completion') await page.getByRole('link', { name: 'Floor plan' }).click()
    await expect(page.getByText('All changes saved')).toBeVisible()
    await page.getByRole('button', { name: 'Select Reading room', exact: true }).click()
    await expect(page.getByLabel('width (%)')).toHaveValue('24')
    await page.getByLabel('Name', { exact: true }).fill('Library')
    await page.getByRole('button', { name: 'Save edits' }).click()
    await expect(page.getByText('All changes saved')).toBeVisible()
    expect(revisions).toEqual([1, 2])
    expect(saved.revision).toBe(3)
    expect(saved.rooms[1]).toMatchObject({ name: 'Library', width: 0.24 })
    await page.reload()
    await expect(page.getByRole('button', { name: 'Select Library', exact: true })).toBeVisible()
  })
}

test('retry resubmits a failed sample creation', async ({ page }) => {
  await workspace(page, true)
  let posts = 0,
    lists = 0
  await page.route('**/api/projects', (route) => {
    if (route.request().method() === 'GET') {
      lists++
      return route.fallback()
    }
    posts++
    expect(route.request().postDataBuffer()?.includes(Buffer.from('Courtyard House'))).toBe(true)
    return posts === 1
      ? route.fulfill({ status: 503, json: { detail: 'Sample unavailable' } })
      : route.fulfill({ status: 201, json: sample })
  })
  await page.route('**/api/projects/sample', (route) => route.fulfill({ json: sample }))
  await page.goto('/')
  await page.getByRole('button', { name: 'Try sample plan' }).click()
  await expect(page.getByRole('alert')).toContainText('Sample unavailable')
  // A failed creation leaves the library empty and restores its upload entry point.
  await page.getByRole('main').getByRole('button', { name: 'New project', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Close dialog' }).click()
  // The retry should only repeat the failed upload. The original PNG is already available.
  await page.evaluate(() => {
    HTMLCanvasElement.prototype.toBlob = () => {
      throw new Error('Sample encoded twice')
    }
  })
  const [retried] = await Promise.all([
    page.waitForResponse(
      (response) => response.url().endsWith('/api/projects') && response.request().method() === 'POST',
    ),
    page.getByRole('button', { name: 'Retry', exact: true }).click(),
  ])
  expect(retried.status()).toBe(201)
  await expect(page).toHaveURL(/#\/editor\/sample$/)
  await expect(page.getByRole('heading', { name: 'Room inspector' })).toBeVisible()
  expect({ posts, lists }).toEqual({ posts: 2, lists: 1 })
})

test('project controls fit a 320px viewport', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await workspace(page)
  for (const tab of ['studio', 'editor']) {
    await page.goto('/#/' + tab + '/p1')
    await expect(page.locator('.project-tabs')).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    const bounds = await page
      .locator('.rail nav a, .crumb a, .topbar button, .project-tabs a')
      .evaluateAll((els) =>
        els.map((el) => {
          const r = el.getBoundingClientRect()
          return [r.left, r.right]
        }),
      )
    expect(
      bounds.every(([left, right]) => left >= 0 && right <= 320),
      JSON.stringify(bounds),
    ).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  }
})

test('mobile Studio tab order follows comparison, settings and saved history', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await workspace(page)
  await page.goto('/#/studio/p1')
  const slider = page.getByRole('slider')
  const style = page.getByRole('button', { name: 'Modern', exact: true })
  const history = page.locator('.history-list button').first()
  const top = async (selector: string) =>
    page.locator(selector).evaluate((el) => el.getBoundingClientRect().top)
  await expect(slider).toBeVisible()
  expect(await top('.preview-panel')).toBeLessThan(await top('.settings'))
  expect(await top('.settings')).toBeLessThan(await top('.history'))
  await slider.focus()
  await page.keyboard.press('Tab')
  await expect(style).toBeFocused()
  await page.getByRole('button', { name: 'Reuse selected design settings' }).focus()
  await page.keyboard.press('Tab')
  await expect(history).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(page.getByRole('button', { name: 'Reuse selected design settings' })).toBeFocused()
})

test('a saved AI study opens full-frame and can be compared without submitting a job', async ({ page }) => {
  await workspace(page)
  // Only test view selection. This route supplies metadata for a stored study.
  await page.route('**/api/projects/p1/designs', (route) => {
    expect(route.request().method()).toBe('GET')
    return route.fulfill({
      json: {
        live: true,
        styles: ['Modern'],
        lighting: ['Daylight'],
        floor_finishes: ['Style palette'],
        designs: [{ ...defaults, provider: 'openai', model: 'gpt-image-2.6-sunburst', id: 'existing' }],
      },
    })
  })
  await page.goto('/#/studio/p1/existing')
  await expect(page.getByRole('button', { name: 'Full concept' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.preview-panel img')).toHaveAttribute(
    'src',
    '/api/projects/p1/designs/existing/image',
  )
  await expect(page.getByLabel('Renderer')).toHaveValue('mock')
  await page.getByRole('button', { name: 'Comparison slider' }).click()
  await expect(page.getByRole('slider')).toBeVisible()
  await page.getByRole('button', { name: 'Side by side' }).click()
  await expect(page.locator('.pair img')).toHaveCount(2)
  await page.getByLabel('Renderer').selectOption('openai')
  await expect(page.getByText(/Sends your plan and saved room guidance/)).toBeVisible()
})

test('Puter requires sign-in and one-image consent; a failed save retries only the upload', async ({
  page,
}) => {
  await workspace(page)
  let sdkLoads = 0
  let starts = 0
  let saves = 0
  let status = ''
  const image = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l6kAAAAASUVORK5CYII=',
    'base64',
  )
  await page.route('**/api/projects/p1/image', (route) =>
    route.fulfill({ body: image, contentType: 'image/png' }),
  )
  await page.route('https://js.puter.com/v2/', (route) => {
    sdkLoads++
    return route.fulfill({
      contentType: 'application/javascript',
      body: `
      let signIns = 0, checks = 0;
      window.puter = {
        auth: {
          isSignedIn: () => signIns >= 2,
          getMonthlyUsage: async () => ({allowanceInfo: {remaining: checks++ ? 42 : 0}}),
          signIn: async () => { if (++signIns === 1) throw new Error('popup closed'); }
        },
        ai: { txt2img: async (prompt, options) => {
          if (prompt !== 'saved room guidance' || options.provider !== 'gemini' ||
              options.model !== 'gemini-3.1-flash-image' || options.input_image.type !== 'image/png' ||
              options.input_image.size !== ${image.length} || options.ratio.w !== 3) throw new Error('incorrect parameters');
          window.fixtureEdits = (window.fixtureEdits || 0) + 1;
          const img = new Image();
          img.src = 'data:image/png;base64,${image.toString('base64')}';
          return img;
        }}
      }`,
    })
  })
  const record = {
    ...defaults,
    id: 'browser',
    provider: 'puter',
    model: 'gemini-3.1-flash-image',
    source_revision: 3,
  }
  await page.route('**/api/projects/p1/designs', (route) => {
    if (route.request().method() === 'POST') {
      expect(route.request().headers().authorization).toBe('Bearer test-publisher')
      expect(route.request().postDataJSON()).toMatchObject({ provider: 'puter', style: 'Modern' })
      starts++
      status = 'running'
      return route.fulfill({
        status: 202,
        json: {
          ...record,
          status,
          completion_token: 'single-job',
          prompt: 'saved room guidance',
          ratio: { w: 3, h: 2 },
        },
      })
    }
    return route.fulfill({
      json: {
        puter: true,
        live: false,
        styles: ['Modern'],
        lighting: ['Daylight'],
        floor_finishes: ['Style palette'],
        designs: status ? [{ ...record, status }] : [],
      },
    })
  })
  await page.route('**/api/projects/p1/designs/browser/puter-result', (route) => {
    expect(route.request().headers().authorization).toBe('Bearer single-job')
    expect(route.request().postDataBuffer()).toEqual(image)
    if (++saves === 1) return route.fulfill({ status: 503, json: {} })
    status = 'ready'
    return route.fulfill({ json: { ...record, status } })
  })
  await page.goto('/#/studio/p1')
  const renderer = page.getByLabel('Renderer')
  await expect(renderer).toHaveValue('mock')
  expect(sdkLoads).toBe(0)
  await renderer.selectOption('puter')
  const signIn = page.getByRole('button', { name: 'Sign in to Puter' })
  await signIn.click()
  await expect(page.getByRole('alert')).toContainText('Sign-in did not finish')
  await signIn.click()
  const generate = page.getByRole('button', { name: 'Generate with Puter AI' })
  await page.getByLabel('Roomify publishing key').fill('test-publisher')
  await expect(generate).toBeDisabled()
  expect(starts).toBe(0)
  await page.getByRole('checkbox').check()
  await generate.click()
  await expect(page.getByRole('alert')).toContainText('allowance is exhausted')
  expect(starts).toBe(0)
  await page.getByRole('checkbox').check()
  await generate.click()
  await expect(page.getByRole('link', { name: 'Download returned image' })).toBeVisible()
  await page.getByRole('button', { name: 'Retry saving image' }).click()
  await expect(page.getByRole('button', { name: 'Full concept' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText('Puter AI concept', { exact: true })).toBeVisible()
  await expect(page.getByRole('checkbox')).not.toBeChecked()
  await page.getByRole('button', { name: 'Comparison slider' }).click()
  await expect(page.getByRole('slider')).toBeVisible()
  expect({ starts, saves, sdkLoads }).toEqual({ starts: 1, saves: 2, sdkLoads: 1 })
  expect(await page.evaluate('window.fixtureEdits')).toBe(1)
})
