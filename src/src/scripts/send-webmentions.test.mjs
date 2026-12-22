import assert from 'node:assert/strict'
import { test } from 'node:test'
import { authoredLinks, deliverWebmentions, discoverEndpoint } from './send-webmentions.mjs'

const source = 'https://sealjay.com/notes/2026-01-01/'
const target = 'https://author.example/post?foo=1&bar=2'
const key = `${source} -> ${target}`
const endpoint = 'https://author.example/webmention'
const article = `<nav><a href="https://example.com/nav">Menu</a></nav>
<article class="note-article h-entry">
  <a class="u-in-reply-to" href="https://author.example/parent">Parent</a>
  <a class="note-article__external-link" href="https://author.example/reference">Reference</a>
  <a class="note-article__mastodon" href="https://author.example/mirror">Mirror</a>
  <div class="e-content">
    <a href="https://author.example/post?foo=1&amp;bar=2">Post</a>
    <a href="/about/">About</a>
  </div>
</article>
<article class="h-entry note-card"><div class="e-content"><a href="https://example.com/card">Card</a></div></article>`

test('collects authored links outside navigation, cards and syndication', () => {
  assert.deepEqual(
    [...authoredLinks(article, source)],
    ['https://author.example/parent', 'https://author.example/reference', target],
  )
})

test('checks the live source, sends a historical candidate and skips recorded successes', async () => {
  const tracking = { [key]: 'no-endpoint' }
  const requests = []
  const request = (url, options) => {
    requests.push(url)
    if (url === source) return new Response(article)
    if (url === target) return new Response('', { headers: { Link: '</webmention>; rel="webmention"' } })
    assert.equal(url, endpoint)
    assert.equal(options.method, 'POST')
    assert.equal(String(options.body), new URLSearchParams({ source, target }).toString())
    return new Response('', { status: 202 })
  }

  assert.equal((await deliverWebmentions(source, new Set([target]), tracking, request)).sent, 1)
  assert.deepEqual(tracking[key], { endpoint })
  assert.equal((await deliverWebmentions(source, new Set([target]), tracking, request)).skipped, 1)
  assert.deepEqual(requests, [source, target, endpoint])
})

test('leaves unavailable sources and failed discovery retryable', async () => {
  const tracking = {}
  const targets = new Set([target])
  const missingSource = (url) => {
    assert.equal(url, source)
    return new Response('', { status: 404 })
  }
  assert.equal((await deliverWebmentions(source, targets, tracking, missingSource)).retry, 1)
  const failedDiscovery = (url) => (url === source ? new Response(article) : new Response('', { status: 503 }))
  assert.equal((await deliverWebmentions(source, targets, tracking, failedDiscovery)).retry, 1)
  assert.equal(tracking[key].status, 'retry')
  assert.equal(tracking[key].attempts, 1)

  const noEndpoint = (url) => new Response(url === source ? article : '<html></html>')
  assert.equal(
    (await deliverWebmentions(source, targets, tracking, noEndpoint, Date.now() + 2 * 60 * 60 * 1000)).noEndpoint,
    1,
  )
  assert.deepEqual(tracking[key], { status: 'no-endpoint' })
})

test('persists permanent 4xx failures and skips them on future runs', async () => {
  for (const status of [404, 410]) {
    const tracking = {}
    const targets = new Set([target])
    const permanentFail = (url) => (url === source ? new Response(article) : new Response('', { status }))
    const first = await deliverWebmentions(source, targets, tracking, permanentFail)
    assert.equal(first.failed, 1)
    assert.equal(first.retry, 0)
    assert.deepEqual(tracking[key], { status: 'failed', httpStatus: status })

    const second = await deliverWebmentions(source, targets, tracking, permanentFail)
    assert.equal(second.skipped, 1)
    assert.equal(second.failed, 0)
  }
})

test('treats www.sealjay.com as same-origin alias of sealjay.com', () => {
  const html = `<article class="note-article h-entry"><div class="e-content">
    <a href="https://www.sealjay.com/about/">WWW</a>
    <a href="https://author.example/post">External</a>
  </div></article>`
  assert.deepEqual([...authoredLinks(html, source)], ['https://author.example/post'])
})

test('discovers endpoints with RFC 8288 Link params, case-insensitive rel, empty href, base href, and User-Agent', async () => {
  const withPrecedingParam = await discoverEndpoint(target, (_url, opts) => {
    assert.equal(opts.headers['User-Agent'], 'sealjay.com Webmention sender')
    return new Response('', {
      headers: { Link: '<https://author.example/wm>; title="WM"; REL="alternate WebMention"' },
    })
  })
  assert.equal(withPrecedingParam.href, 'https://author.example/wm')

  const withEmptyLinkHref = await discoverEndpoint(target, () => {
    return new Response('', { headers: { Link: '<>; rel="webmention"' } })
  })
  assert.equal(withEmptyLinkHref.href, target)

  const withBaseHref = await discoverEndpoint(target, () => {
    return new Response(
      '<html><head><base href="https://cdn.author.example/app/"><link rel="WebMention" href="wm"></head></html>',
      { headers: { 'Content-Type': 'text/html' } },
    )
  })
  assert.equal(withBaseHref.href, 'https://cdn.author.example/app/wm')
})

test('bounds transient retries (403, 429, 503) to max 3 attempts with backoff', async () => {
  const tracking = {}
  const targets = new Set([target])
  const transientFail = (url) => (url === source ? new Response(article) : new Response('', { status: 403 }))

  const t0 = Date.parse('2026-12-22T00:00:00Z')
  const r1 = await deliverWebmentions(source, targets, tracking, transientFail, t0)
  assert.equal(r1.retry, 1)
  assert.equal(tracking[key].attempts, 1)

  // Within backoff window -> skipped
  const rBackoff = await deliverWebmentions(source, targets, tracking, transientFail, t0 + 1000)
  assert.equal(rBackoff.skipped, 1)

  // After backoff -> attempt 2
  const r2 = await deliverWebmentions(source, targets, tracking, transientFail, t0 + 2 * 60 * 60 * 1000)
  assert.equal(r2.retry, 1)
  assert.equal(tracking[key].attempts, 2)

  // After backoff -> attempt 3 -> permanently failed
  const r3 = await deliverWebmentions(source, targets, tracking, transientFail, t0 + 4 * 60 * 60 * 1000)
  assert.equal(r3.failed, 1)
  assert.equal(tracking[key].status, 'failed')
  assert.equal(tracking[key].attempts, 3)

  // Subsequent run -> skipped
  const r4 = await deliverWebmentions(source, targets, tracking, transientFail, t0 + 6 * 60 * 60 * 1000)
  assert.equal(r4.skipped, 1)
})
