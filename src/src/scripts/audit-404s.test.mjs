import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { audit404Paths, classify404, reported404Paths } from './audit-404s.mjs'

const repoRoot = path.resolve(import.meta.dirname, '../../../')

test('classifies existing canonical routes and protocol files', () => {
  assert.equal(classify404('/blog/compliance-is-just-rules/', repoRoot), 'existing')
  assert.equal(classify404('/blog/foundry-browser-use/', repoRoot), 'existing')
  assert.equal(classify404('/blog/tag/external-media/', repoRoot), 'existing')
  assert.equal(classify404('/robots.txt', repoRoot), 'existing-protocol')
  assert.equal(classify404('/.well-known/atproto-did', repoRoot), 'existing-protocol')
})

test('classifies explicit legacy aliases and redirects', () => {
  assert.equal(classify404('/compliance-is-just-rules', repoRoot), 'redirectable')
  assert.equal(classify404('/blog/foundry-browser-used/', repoRoot), 'redirectable')
  assert.equal(classify404('/writing/', repoRoot), 'redirectable')
  assert.equal(classify404('/tag/sustainability/', repoRoot), 'redirectable')
  assert.equal(classify404('/tag/snippets/', repoRoot), 'redirectable')
  assert.equal(classify404('/blog/tag/azure%20ai%20foundry/', repoRoot), 'redirectable')
  assert.equal(classify404('/blog/tag/external%20media/', repoRoot), 'redirectable')
  assert.equal(classify404('/blog/tag/anomaly%20detector/', repoRoot), 'redirectable')
  assert.equal(classify404('/blog/tag/digital%20twins/', repoRoot), 'redirectable')
})

test('includes literal-space and encoded-space tag aliases', () => {
  const config = JSON.parse(fs.readFileSync(path.join(repoRoot, 'src', 'public', 'staticwebapp.config.json'), 'utf8'))
  assert.ok(config.routes.some((route) => route.route === '/blog/tag/azure%20ai%20foundry'))
  assert.ok(config.routes.some((route) => route.route === '/blog/tag/azure ai foundry'))
  assert.ok(config.routes.some((route) => route.route === '/blog/tag/digital%20twins'))
  assert.ok(config.routes.some((route) => route.route === '/blog/tag/digital twins'))
})

test('classifies restored image paths as public assets', () => {
  assert.equal(classify404('/images/2021/02/Screenshot-2021-02-18-at-20.31.40.png', repoRoot), 'existing-public-asset')
  assert.equal(classify404('/images/2021/05/image-4.png', repoRoot), 'existing-public-asset')
})

test('redirects all Search Console space-tag aliases and root-level PDFs', () => {
  const tags = [
    'ai governance',
    'ai agents',
    'agent security',
    'microsoft foundry',
    'power automate',
    'cognitive services',
    'green software',
    'bing search',
    'external media',
    'api management',
    'anomaly detector',
    'prompt injection',
    'enterprise ai',
    'azure apim',
    'ai security',
    'mcp servers',
    'securing the realm',
  ]
  for (const tag of tags) {
    const slug = tag.replaceAll(' ', '-')
    for (const alias of [tag, tag.replaceAll(' ', '%20')]) {
      assert.equal(classify404(`/blog/tag/${alias}/`, repoRoot), 'redirectable')
    }
    assert.equal(classify404(`/blog/tag/${slug}/`, repoRoot), 'existing')
  }
  assert.equal(classify404('/iso27034-application-security-for-ai-applications.pdf', repoRoot), 'redirectable')
  assert.equal(classify404('/iso27034-owasp-microsoft-ai-security.pdf', repoRoot), 'redirectable')
})

test('does not classify unrelated thin tags as canonical pages', () => {
  assert.notEqual(classify404('/blog/tag/not-a-real-tag/', repoRoot), 'existing')
})

test('recognises restored PDF public assets', () => {
  assert.equal(
    classify404('/blog/str-ai-appsec-is-still-appsec/iso27034-application-security-for-ai-applications.pdf', repoRoot),
    'existing-public-asset',
  )
  assert.equal(
    classify404('/blog/str-ai-appsec-is-still-appsec/iso27034-owasp-microsoft-ai-security.pdf', repoRoot),
    'existing-public-asset',
  )
})

test('reports the exact classification for every supplied 404 path', () => {
  const audit = audit404Paths(reported404Paths, repoRoot)
  assert.deepEqual(Object.fromEntries(audit.map(({ pathname, classification }) => [pathname, classification])), {
    '/blog/tag/azure%20ai%20foundry/': 'redirectable',
    '/blog/tag/external%20media/': 'redirectable',
    '/tag/sustainability/': 'redirectable',
    '/.well-known/atproto-did': 'existing-protocol',
    '/about/ware.foundation/projects/sci-open-ontology': 'missing-content',
    '/blog/compliance-is-just-rules-the-company-as-a-codebase/': 'redirectable',
    '/blog/foundry-browser-used/': 'redirectable',
    '/blog/str-ai-appsec-is-still-appsec/iso27034-application-security-for-ai-applications.pdf':
      'existing-public-asset',
    '/blog/str-ai-appsec-is-still-appsec/iso27034-owasp-microsoft-ai-security.pdf': 'existing-public-asset',
    '/blog/tag/anomaly%20detector/': 'redirectable',
    '/blog/tag/cognitive%20services/': 'redirectable',
    '/blog/tag/digital%20twins/': 'redirectable',
    '/blog/tag/iso%2027034/': 'redirectable',
    '/blog/tag/machine%20learning/': 'redirectable',
    '/blog/tag/open%20source/': 'redirectable',
    '/compliance-is-just-rules': 'redirectable',
    '/contact/': 'missing-content',
    '/images/2021/02/Screenshot-2021-02-18-at-20.31.40.png': 'existing-public-asset',
    '/images/2021/02/cogsearchdesign.png': 'existing-public-asset',
    '/images/2021/02/image-21.png': 'existing-public-asset',
    '/images/2021/02/image-24.png': 'existing-public-asset',
    '/images/2021/05/image-4.png': 'existing-public-asset',
    '/images/2021/05/image-5.png': 'existing-public-asset',
    '/links': 'missing-content',
    '/nintex-xchange-2018/': 'missing-content',
    '/robots.txt': 'existing-protocol',
    '/rpa-and-ai-world-berlin-2018/': 'missing-content',
    '/tag/snippets/': 'redirectable',
    '/this-page-does-not-exist-ux-audit/': 'intentional-404',
    '/writing/': 'redirectable',
    '/blog/tag/ai governance/': 'redirectable',
    '/blog/tag/ai agents/': 'redirectable',
    '/blog/tag/agent security/': 'redirectable',
    '/blog/tag/microsoft foundry/': 'redirectable',
    '/blog/tag/power automate/': 'redirectable',
    '/blog/tag/green software/': 'redirectable',
    '/blog/tag/bing search/': 'redirectable',
    '/blog/tag/api management/': 'redirectable',
    '/blog/tag/prompt injection/': 'redirectable',
    '/blog/tag/enterprise ai/': 'redirectable',
    '/blog/tag/azure apim/': 'redirectable',
    '/blog/tag/ai security/': 'redirectable',
    '/blog/tag/mcp servers/': 'redirectable',
    '/blog/tag/securing the realm/': 'redirectable',
    '/iso27034-application-security-for-ai-applications.pdf': 'redirectable',
    '/iso27034-owasp-microsoft-ai-security.pdf': 'redirectable',
  })
})
