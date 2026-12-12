import fs from 'node:fs'
import path from 'node:path'
import { visit } from 'unist-util-visit'

export default function remarkRewriteImagePaths() {
  return (tree: any) => {
    visit(tree, 'image', (node: any) => {
      if (typeof node.url === 'string' && node.url.startsWith('/images/')) {
        const assetPath = path.resolve(process.cwd(), 'src/assets', node.url.slice(1))
        if (fs.existsSync(assetPath)) node.url = `../../assets${node.url}`
      }
    })
  }
}
