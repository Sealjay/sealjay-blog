import fs from 'node:fs'
import path from 'node:path'

export const reported404Paths = [
  '/blog/tag/azure%20ai%20foundry/',
  '/blog/tag/external%20media/',
  '/tag/sustainability/',
  '/.well-known/atproto-did',
  '/about/ware.foundation/projects/sci-open-ontology',
  '/blog/compliance-is-just-rules-the-company-as-a-codebase/',
  '/blog/foundry-browser-used/',
  '/blog/str-ai-appsec-is-still-appsec/iso27034-application-security-for-ai-applications.pdf',
  '/blog/str-ai-appsec-is-still-appsec/iso27034-owasp-microsoft-ai-security.pdf',
  '/blog/tag/anomaly%20detector/',
  '/blog/tag/cognitive%20services/',
  '/blog/tag/digital%20twins/',
  '/blog/tag/iso%2027034/',
  '/blog/tag/machine%20learning/',
  '/blog/tag/open%20source/',
  '/blog/tag/ai governance/',
  '/blog/tag/ai agents/',
  '/blog/tag/agent security/',
  '/blog/tag/microsoft foundry/',
  '/blog/tag/power automate/',
  '/blog/tag/green software/',
  '/blog/tag/bing search/',
  '/blog/tag/api management/',
  '/blog/tag/prompt injection/',
  '/blog/tag/enterprise ai/',
  '/blog/tag/azure apim/',
  '/blog/tag/ai security/',
  '/blog/tag/mcp servers/',
  '/blog/tag/securing the realm/',
  '/iso27034-application-security-for-ai-applications.pdf',
  '/iso27034-owasp-microsoft-ai-security.pdf',
  '/compliance-is-just-rules',
  '/contact/',
  '/images/2021/02/Screenshot-2021-02-18-at-20.31.40.png',
  '/images/2021/02/cogsearchdesign.png',
  '/images/2021/02/image-21.png',
  '/images/2021/02/image-24.png',
  '/images/2021/05/image-4.png',
  '/images/2021/05/image-5.png',
  '/links',
  '/nintex-xchange-2018/',
  '/robots.txt',
  '/rpa-and-ai-world-berlin-2018/',
  '/tag/snippets/',
  '/this-page-does-not-exist-ux-audit/',
  '/writing/',
]

const excludedDirectories = new Set(['.git', 'node_modules', 'dist', '.astro', '.worktrees'])

const walkCache = new Map()

function walkFiles(root) {
  if (walkCache.has(root)) return walkCache.get(root)
  const files = []
  const visit = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!excludedDirectories.has(entry.name)) visit(path.join(dir, entry.name))
      } else if (entry.isFile()) {
        files.push(path.join(dir, entry.name))
      }
    }
  }
  visit(root)
  walkCache.set(root, files)
  return files
}

function tagSlug(tag) {
  return tag.toLowerCase().replace(/\s+/g, '-')
}

function extractBlogTags(blogDir) {
  const tags = new Set()
  for (const file of fs.readdirSync(blogDir)) {
    if (!/\.(md|mdx)$/.test(file)) continue
    const content = fs.readFileSync(path.join(blogDir, file), 'utf8')
    const match = content.match(/^---[\r\n]+([\s\S]*?)[\r\n]+---/)
    if (!match) continue
    const tagsLine = match[1].match(/^tags:\s*(\[[^\]]*\])/m)
    if (!tagsLine) continue
    for (const tag of tagsLine[1].match(/["']([^"']+)["']/g) ?? []) {
      tags.add(tagSlug(tag.slice(1, -1)))
    }
  }
  return tags
}

function stripTrailingSlash(value) {
  return value.replace(/\/+$/, '')
}

function hasExactReference(content, value) {
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|[^A-Za-z0-9_%.-])${escaped}(?=$|[^A-Za-z0-9_%.-])`).test(content)
}

export function classify404(pathname, repoRoot = path.resolve(process.cwd(), '..')) {
  const srcRoot = path.join(repoRoot, 'src')
  const publicRoot = path.join(srcRoot, 'public')
  const assetRoot = path.join(srcRoot, 'src', 'assets')
  const blogDir = path.join(srcRoot, 'src', 'content', 'blog')
  const publicPath = path.join(publicRoot, pathname.replace(/^\/+/, ''))
  const noTrailingSlash = stripTrailingSlash(pathname)

  if (pathname === '/.well-known/atproto-did' || pathname === '/robots.txt') {
    if (fs.existsSync(publicPath)) return 'existing-protocol'
  }

  if (pathname === '/this-page-does-not-exist-ux-audit/') return 'intentional-404'

  if (pathname.startsWith('/images/')) {
    const sourceAsset = path.join(assetRoot, 'images', pathname.replace(/^\/images\//, ''))
    if (fs.existsSync(publicPath)) return 'existing-public-asset'
    if (fs.existsSync(sourceAsset)) return 'legacy-public-url'
  }

  if (pathname.endsWith('.pdf') && fs.existsSync(publicPath)) return 'existing-public-asset'

  const staticConfigPath = path.join(publicRoot, 'staticwebapp.config.json')
  if (fs.existsSync(staticConfigPath)) {
    const config = JSON.parse(fs.readFileSync(staticConfigPath, 'utf8'))
    const exactRoute = config.routes.find((route) => route.route === noTrailingSlash && route.redirect)
    if (exactRoute) return 'redirectable'
  }

  const blogMatch = pathname.match(/^\/blog\/([^/?]+)\/?$/)
  if (blogMatch) {
    const slug = decodeURIComponent(blogMatch[1])
    if (fs.existsSync(path.join(blogDir, `${slug}.md`)) || fs.existsSync(path.join(blogDir, `${slug}.mdx`))) {
      return 'existing'
    }
  }

  const tagMatch = pathname.match(/^\/blog\/tag\/([^/?]+)\/?$/)
  if (tagMatch) {
    const canonicalSlug = decodeURIComponent(tagMatch[1]).replace(/\+/g, ' ')
    const tagSet = extractBlogTags(blogDir)
    if (tagSet.has(tagSlug(canonicalSlug))) return 'existing'
  }

  let exactReferenceCount = 0
  for (const file of walkFiles(repoRoot)) {
    if (file.endsWith('/audit-404s.mjs') || file.endsWith('/audit-404s.test.mjs')) continue
    if (!/\.(md|mdx|astro|ts|mjs|js|json|txt|ya?ml|html)$/.test(file)) continue
    const content = fs.readFileSync(file, 'utf8')
    if (hasExactReference(content, pathname) || hasExactReference(content, noTrailingSlash)) exactReferenceCount += 1
  }
  if (exactReferenceCount > 0) return 'referenced'

  return 'missing-content'
}

export function audit404Paths(paths, repoRoot) {
  return paths.map((pathname) => ({ pathname, classification: classify404(pathname, repoRoot) }))
}

if (import.meta.main) {
  const cwd = process.cwd()
  const repoRoot = path.basename(cwd) === 'src' ? path.resolve(cwd, '..') : cwd
  console.table(audit404Paths(reported404Paths, repoRoot))
}
