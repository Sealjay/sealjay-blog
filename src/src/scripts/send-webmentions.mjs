/** Send Webmentions for authored links on published blog and note detail pages. */

import { appendFile, readdir, readFile } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'parse5'
import { writeJson } from './lib/json-file.mjs'

const scriptDir = fileURLToPath(new URL('.', import.meta.url))
const distDir = join(scriptDir, '..', '..', 'dist')
const trackingFile = join(scriptDir, '..', 'data', 'sent-webmentions.json')
const site = 'https://sealjay.com'
const detailPage = /^(?:blog\/(?!tag\/).+|notes\/\d{4}-\d{2}-\d{2})\/index\.html$/
const USER_AGENT = 'sealjay.com Webmention sender'
const MAX_RETRY_ATTEMPTS = 3
const RETRY_BACKOFF_MS = 60 * 60 * 1000
const SAME_SITE_HOSTS = new Set(['sealjay.com', 'www.sealjay.com'])

function attr(node, name) {
  return node.attrs?.find((attribute) => attribute.name.toLowerCase() === name.toLowerCase())?.value ?? ''
}

function httpUrl(value, base, allowEmpty = false) {
  if (value === undefined || value === null) return null
  if (!allowEmpty && !value) return null
  try {
    const url = new URL(value, base)
    return ['http:', 'https:'].includes(url.protocol) ? url : null
  } catch {
    return null
  }
}

function isSameSiteOrigin(target, sourceUrl) {
  if (target.origin === sourceUrl.origin) return true
  return (
    target.protocol === sourceUrl.protocol &&
    SAME_SITE_HOSTS.has(target.hostname) &&
    SAME_SITE_HOSTS.has(sourceUrl.hostname)
  )
}

export function authoredLinks(html, source) {
  const targets = new Set()
  const sourceUrl = new URL(source)

  function visit(node, insideEntry = false, insideContent = false) {
    const classes = attr(node, 'class').split(/\s+/)
    const isDetailEntry =
      node.tagName === 'article' &&
      classes.includes('h-entry') &&
      (classes.includes('article-wrapper') || classes.includes('note-article'))
    const inEntry = insideEntry || isDetailEntry
    const inContent = insideContent || (inEntry && classes.includes('e-content'))
    const isExplicitLink = classes.includes('u-in-reply-to') || classes.includes('note-article__external-link')
    const isSyndication =
      classes.includes('u-syndication') ||
      classes.includes('note-article__mastodon') ||
      attr(node, 'rel').split(/\s+/).includes('syndication')

    if (inEntry && node.tagName === 'a' && (inContent || isExplicitLink) && !isSyndication) {
      const target = httpUrl(attr(node, 'href'), source)
      if (target && !isSameSiteOrigin(target, sourceUrl)) targets.add(target.href)
    }
    for (const child of node.childNodes ?? []) visit(child, inEntry, inContent)
  }

  visit(parse(html))
  return targets
}

function baseHrefFromHtml(node, fallbackBase) {
  if (node.tagName === 'base') {
    const href = attr(node, 'href')
    const resolved = httpUrl(href, fallbackBase)
    if (resolved) return resolved.href
  }
  for (const child of node.childNodes ?? []) {
    const found = baseHrefFromHtml(child, fallbackBase)
    if (found) return found
  }
  return null
}

function endpointFromHtml(node, base) {
  if (['link', 'a'].includes(node.tagName)) {
    const relTokens = attr(node, 'rel').toLowerCase().split(/\s+/)
    if (relTokens.includes('webmention')) {
      const hasHref = node.attrs?.some((a) => a.name.toLowerCase() === 'href')
      if (hasHref) return httpUrl(attr(node, 'href'), base, true)
    }
  }
  for (const child of node.childNodes ?? []) {
    const endpoint = endpointFromHtml(child, base)
    if (endpoint) return endpoint
  }
  return null
}

export async function discoverEndpoint(target, request = fetch) {
  const response = await request(target, {
    headers: { Accept: 'text/html', 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(10000),
  })
  if (!response.ok) {
    const error = new Error(`Endpoint discovery returned HTTP ${response.status}`)
    error.status = response.status
    throw error
  }

  const base = response.url || target
  const link = response.headers.get('link') ?? ''
  for (const match of link.matchAll(/<([^>]*)>([^,]*)/g)) {
    const relMatch = match[2].match(/(?:^|;)\s*rel\s*=\s*(?:"([^"]+)"|([^\s,;]+))/i)
    if (!relMatch) continue
    const relTokens = (relMatch[1] ?? relMatch[2]).toLowerCase().split(/\s+/)
    if (relTokens.includes('webmention')) {
      const endpoint = httpUrl(match[1], base, true)
      if (endpoint) return endpoint
    }
  }

  const contentType = response.headers.get('content-type')
  if (contentType && !/html/i.test(contentType)) return null
  const doc = parse(await response.text())
  const htmlBase = baseHrefFromHtml(doc, base) ?? base
  return endpointFromHtml(doc, htmlBase)
}

function hasResult(tracking, source, target, now = Date.now()) {
  const record = tracking[`${source} -> ${target}`]
  const legacy = tracking[`${source} -> ${target.replaceAll('&', '&amp;')}`]
  return [record, legacy].some((entry) => {
    if (!entry) return false
    if (entry.status === 'retry') {
      if ((entry.attempts ?? 0) >= MAX_RETRY_ATTEMPTS) return true
      if (entry.lastAttempt) {
        const elapsed = now - Date.parse(entry.lastAttempt)
        if (Number.isFinite(elapsed) && elapsed < RETRY_BACKOFF_MS) return true
      }
      return false
    }
    return (
      entry?.status === 'no-endpoint' ||
      entry?.status === 'failed' ||
      typeof entry?.endpoint === 'string' ||
      (typeof entry === 'string' && entry !== 'no-endpoint')
    )
  })
}

function isPermanentHttpStatus(status) {
  return (
    typeof status === 'number' && status >= 400 && status < 500 && status !== 403 && status !== 408 && status !== 429
  )
}

export async function deliverWebmentions(source, targets, tracking, request = fetch, now = Date.now()) {
  const pending = [...targets].filter((target) => !hasResult(tracking, source, target, now))
  const result = { sent: 0, skipped: targets.size - pending.length, noEndpoint: 0, failed: 0, retry: 0 }
  if (pending.length === 0) return result

  let liveLinks
  try {
    const response = await request(source, {
      headers: { 'User-Agent': USER_AGENT },
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
    })
    if (response.ok) liveLinks = authoredLinks(await response.text(), source)
  } catch (error) {
    console.warn(`Could not verify ${source}: ${error.message}`)
  }

  for (const target of pending) {
    if (!liveLinks?.has(target)) {
      result.retry++
      continue
    }
    const key = `${source} -> ${target}`
    try {
      const endpoint = await discoverEndpoint(target, request)
      if (!endpoint) {
        tracking[key] = { status: 'no-endpoint' }
        result.noEndpoint++
        continue
      }
      const response = await request(endpoint.href, {
        method: 'POST',
        headers: { 'User-Agent': USER_AGENT },
        body: new URLSearchParams({ source, target }),
        redirect: 'manual',
        signal: AbortSignal.timeout(10000),
      })
      if (!response.ok) {
        const error = new Error(`Delivery returned HTTP ${response.status}`)
        error.status = response.status
        throw error
      }
      tracking[key] = { endpoint: endpoint.href }
      result.sent++
      console.log(`Sent: ${key}`)
    } catch (error) {
      if (isPermanentHttpStatus(error.status)) {
        tracking[key] = { status: 'failed', httpStatus: error.status }
        result.failed++
        console.warn(`Permanent failure for ${key}: ${error.message}`)
      } else {
        const prev = tracking[key]
        const attempts = (prev?.status === 'retry' ? (prev.attempts ?? 0) : 0) + 1
        const lastAttempt = new Date(now).toISOString()
        if (attempts >= MAX_RETRY_ATTEMPTS) {
          tracking[key] = {
            status: 'failed',
            attempts,
            lastAttempt,
            ...(error.status ? { httpStatus: error.status } : {}),
          }
          result.failed++
          console.warn(`Max retries reached for ${key}: ${error.message}`)
        } else {
          tracking[key] = {
            status: 'retry',
            attempts,
            lastAttempt,
            ...(error.status ? { httpStatus: error.status } : {}),
          }
          result.retry++
          console.warn(`Will retry ${key} (attempt ${attempts}/${MAX_RETRY_ATTEMPTS}): ${error.message}`)
        }
      }
    }
  }
  return result
}

async function main() {
  const dryRun = process.argv.includes('--dry-run')
  const files = await readdir(distDir, { recursive: true })
  const tracking = JSON.parse(await readFile(trackingFile, 'utf8'))
  const totals = { sent: 0, skipped: 0, noEndpoint: 0, failed: 0, retry: 0 }
  let candidates = 0

  for (const file of files.sort().map((path) => path.split(sep).join('/'))) {
    if (!detailPage.test(file)) continue
    const source = new URL(file.replace(/index\.html$/, ''), site).href
    const targets = authoredLinks(await readFile(join(distDir, file), 'utf8'), source)
    if (dryRun) {
      for (const target of targets) {
        if (hasResult(tracking, source, target)) continue
        console.log(`${source} -> ${target}`)
        candidates++
      }
      continue
    }
    const result = await deliverWebmentions(source, targets, tracking)
    totals.sent += result.sent
    totals.skipped += result.skipped
    totals.noEndpoint += result.noEndpoint
    totals.failed += result.failed
    totals.retry += result.retry
  }

  if (dryRun) {
    console.log(`Pending Webmention candidates: ${candidates}`)
    return
  }
  if (totals.sent || totals.noEndpoint || totals.failed || totals.retry) await writeJson(trackingFile, tracking)
  const summary = `Webmentions: ${totals.sent} sent, ${totals.skipped} tracked, ${totals.noEndpoint} without an endpoint, ${totals.failed} failed permanently, ${totals.retry} pending retry.`
  console.log(summary)
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`)
}

if (import.meta.main) {
  try {
    await main()
  } catch (error) {
    console.error('Send webmentions failed:', error)
    process.exitCode = 1
  }
}
