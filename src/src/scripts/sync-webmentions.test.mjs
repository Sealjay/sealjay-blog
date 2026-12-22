import { describe, expect, test } from 'bun:test'
import {
  findLatestTimestamp,
  groupByTarget,
  isSafeHttpUrl,
  mergeWebmentions,
  sanitizeMention,
} from './sync-webmentions.mjs'

describe('isSafeHttpUrl', () => {
  test('accepts http and https URLs', () => {
    expect(isSafeHttpUrl('https://sealjay.com/blog/test/')).toBe(true)
    expect(isSafeHttpUrl('http://example.com')).toBe(true)
  })

  test('rejects javascript, data, and invalid URLs', () => {
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false)
    expect(isSafeHttpUrl('data:text/html,hi')).toBe(false)
    expect(isSafeHttpUrl('not a url')).toBe(false)
    expect(isSafeHttpUrl('')).toBe(false)
  })
})

describe('sanitizeMention', () => {
  test('filters out wm-private mentions', () => {
    expect(
      sanitizeMention({
        'wm-id': 1,
        'wm-private': true,
        'wm-target': 'https://sealjay.com/blog/post/',
        'wm-source': 'https://example.com/1',
      }),
    ).toBeNull()
  })

  test('filters out invalid wm-target origins', () => {
    expect(
      sanitizeMention({
        'wm-id': 2,
        'wm-target': 'https://evil.com/blog/post/',
        'wm-source': 'https://example.com/2',
      }),
    ).toBeNull()
  })

  test('filters out non-http(s) wm-source and strips unsafe url/author.url', () => {
    expect(
      sanitizeMention({
        'wm-id': 3,
        'wm-target': 'https://sealjay.com/blog/post/',
        'wm-source': 'javascript:alert(1)',
      }),
    ).toBeNull()

    const cleaned = sanitizeMention({
      'wm-id': 4,
      'wm-target': 'https://sealjay.com/blog/post/',
      'wm-source': 'https://example.com/4',
      url: 'javascript:alert(1)',
      author: { name: 'Alice', url: 'data:text/plain,bad' },
    })

    expect(cleaned).not.toBeNull()
    expect(cleaned.url).toBeUndefined()
    expect(cleaned.author).toEqual({ name: 'Alice' })
  })
})

describe('mergeWebmentions', () => {
  test('upserts by wm-id across existing and fresh mentions', () => {
    const target = 'https://sealjay.com/blog/post/'
    const existing = {
      [target]: [{ 'wm-id': 1, 'wm-target': target, content: { text: 'old' } }],
    }
    const fresh = groupByTarget([
      { 'wm-id': 1, 'wm-target': target, content: { text: 'updated' } },
      { 'wm-id': 2, 'wm-target': target, content: { text: 'new' } },
    ])

    const merged = mergeWebmentions(existing, fresh)
    expect(merged[target]).toHaveLength(2)
    expect(merged[target].find((m) => m['wm-id'] === 1).content.text).toBe('updated')
    expect(merged[target].find((m) => m['wm-id'] === 2).content.text).toBe('new')
  })
})

describe('findLatestTimestamp', () => {
  test('returns latest wm-received timestamp', () => {
    const data = {
      'https://sealjay.com/a/': [{ 'wm-received': '2026-01-01T00:00:00Z' }, { 'wm-received': '2026-03-01T00:00:00Z' }],
      'https://sealjay.com/b/': [{ 'wm-received': '2026-02-01T00:00:00Z' }],
    }
    expect(findLatestTimestamp(data)).toBe('2026-03-01T00:00:00Z')
  })
})
