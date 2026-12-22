import { profileRole } from './config/personal'

// Place any global data in this file.
// You can import this data from anywhere in your site by using the `import` keyword.

export const SITE_TITLE = 'Sealjay'
export const SITE_DESCRIPTION = `Chris Lloyd-Jones (Sealjay), Seattle-area ${profileRole}. Writing on agentic AI, open source and green software.`

export const SITE_NAV = [
  { name: 'About', path: '/about' },
  { name: 'Writing', path: '/blog' },
  { name: 'Speaking', path: '/speaking' },
  { name: 'Projects', path: '/projects' },
  { name: 'Notes', path: '/notes' },
]

export const SITE_SECONDARY_NAV = [
  { name: 'Full archive', path: '/stream' },
  { name: 'Colophon', path: '/acknowledgements' },
]

export const SITE_FOOTER_NAV = [
  { name: 'Privacy', path: '/privacy' },
  { name: 'RSS', path: '/rss.xml' },
  { name: 'JSON Feed', path: '/feed.json' },
]
