import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Comparison } from '../node_modules/.roomify-test/DesignStudio.js'

function markup(status, error = null) {
  return renderToStaticMarkup(createElement(Comparison, {
    projectId: 'plan', design: { id: 'design', style: 'Modern', provider: 'mock', status, error },
  }))
}

test('ready mock shows both project-scoped images and identifies the renderer', () => {
  const html = markup('ready')
  assert.ok(html.includes('/api/projects/plan/image'))
  assert.ok(html.includes('/api/projects/plan/designs/design/image'))
  assert.ok(html.includes('Mock preview'))
})

test('pending and failed renders show status without requesting an absent image', () => {
  for (const [state, label] of [['queued', 'Queued'], ['running', 'Rendering'], ['failed', 'Service unavailable']]) {
    const html = markup(state, state === 'failed' ? label : null)
    assert.ok(html.includes(label))
    assert.ok(!html.includes('/designs/design/image'))
  }
})

test('scheduled retry displays the reason without fetching an image', () => {
  const html = renderToStaticMarkup(createElement(Comparison, {
    projectId: 'plan', design: { id: 'design', style: 'Industrial', provider: 'openai',
      status: 'queued', retry_at: 12345, error: 'Provider rate limit reached.' },
  }))
  assert.ok(html.includes('Retry scheduled'))
  assert.ok(html.includes('Provider rate limit reached.'))
  assert.ok(!html.includes('/designs/design/image'))
})
