/**
 * Sync webmentions from webmention.io.
 *
 * Fetches recent webmentions for sealjay.com and merges them into
 * src/data/webmentions.json, keyed by target URL. Deduplicates by wm-id.
 *
 * Usage: WEBMENTION_IO_TOKEN=xxx bun src/scripts/sync-webmentions.mjs
 */

import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readJson, writeJson } from './lib/json-file.mjs'

const DOMAIN = 'sealjay.com'
const TARGET_ORIGIN = 'https://sealjay.com'
const API_BASE = 'https://webmention.io/api/mentions.jf2'
const PER_PAGE = 100
const FETCH_TIMEOUT_MS = 10000

const __dirname = fileURLToPath(new URL('.', import.meta.url))
const DATA_FILE = join(__dirname, '..', 'data', 'webmentions.json')

export function isSafeHttpUrl(value) {
  if (typeof value !== 'string' || !value) return false
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

export function sanitizeMention(mention) {
  if (!mention || typeof mention !== 'object') return null
  if (mention['wm-private']) return null

  const target = mention['wm-target']
  if (typeof target !== 'string') return null
  try {
    if (new URL(target).origin !== TARGET_ORIGIN) return null
  } catch {
    return null
  }

  if (mention['wm-source'] && !isSafeHttpUrl(mention['wm-source'])) {
    return null
  }

  const sanitized = { ...mention }
  if (sanitized.url && !isSafeHttpUrl(sanitized.url)) {
    delete sanitized.url
  }
  if (
    sanitized.author &&
    typeof sanitized.author === 'object' &&
    sanitized.author.url &&
    !isSafeHttpUrl(sanitized.author.url)
  ) {
    const { url: _ignored, ...restAuthor } = sanitized.author
    sanitized.author = restAuthor
  }

  return sanitized
}

async function fetchWebmentions(token, since) {
  const byId = new Map()
  let page = 0

  while (true) {
    const params = new URLSearchParams({
      domain: DOMAIN,
      token,
      'per-page': String(PER_PAGE),
      page: String(page),
    })
    if (since) {
      params.set('since', since)
    }

    const url = `${API_BASE}?${params}`
    const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
    if (!res.ok) {
      throw new Error(`webmention.io API error: ${res.status} ${res.statusText}`)
    }

    const data = await res.json()
    const children = data.children || []
    for (const child of children) {
      const clean = sanitizeMention(child)
      if (!clean) continue
      const id = clean['wm-id']
      if (id !== undefined && id !== null) {
        byId.set(id, clean)
      }
    }

    if (children.length < PER_PAGE) break
    page++
  }

  return Array.from(byId.values())
}

export function groupByTarget(mentions) {
  const grouped = {}
  for (const mention of mentions) {
    const clean = sanitizeMention(mention)
    if (!clean) continue
    const target = clean['wm-target']
    if (!grouped[target]) grouped[target] = []
    grouped[target].push(clean)
  }
  return grouped
}

export function mergeWebmentions(existing, fresh) {
  const merged = { ...existing }

  for (const [target, mentions] of Object.entries(fresh)) {
    const byId = new Map()
    for (const m of merged[target] || []) {
      byId.set(m['wm-id'], m)
    }
    for (const mention of mentions) {
      byId.set(mention['wm-id'], mention)
    }
    merged[target] = Array.from(byId.values())
  }

  return merged
}

export function findLatestTimestamp(data) {
  let latest = null
  for (const mentions of Object.values(data)) {
    for (const m of mentions) {
      const received = m['wm-received']
      if (received && (!latest || received > latest)) {
        latest = received
      }
    }
  }
  return latest
}

async function main() {
  const token = process.env.WEBMENTION_IO_TOKEN
  if (!token) {
    console.error('WEBMENTION_IO_TOKEN not set — aborting.')
    process.exit(1)
  }

  const existing = await readJson(DATA_FILE, {})
  const since = findLatestTimestamp(existing)

  console.log(`Fetching webmentions for ${DOMAIN}...`)
  if (since) {
    console.log(`  Since: ${since}`)
  }

  const mentions = await fetchWebmentions(token, since)
  console.log(`  Fetched ${mentions.length} webmention(s).`)

  if (mentions.length === 0) {
    console.log('No new webmentions.')
    return
  }

  const freshGrouped = groupByTarget(mentions)
  const merged = mergeWebmentions(existing, freshGrouped)

  const totalCount = Object.values(merged).reduce((sum, arr) => sum + arr.length, 0)
  console.log(`  Total webmentions after merge: ${totalCount}`)

  await writeJson(DATA_FILE, merged)
  console.log(`  Saved to ${DATA_FILE}`)
}

if (import.meta.main) {
  main().catch((err) => {
    console.error('Webmention sync failed:', err)
    process.exit(1)
  })
}
