import { selectAll } from 'css-select'
import { parse, serialize, serializeOuter } from 'parse5'
import { adapter, type Htmlparser2TreeAdapterMap as Tree } from 'parse5-htmlparser2-tree-adapter'

const options = { treeAdapter: adapter }

export function selectHtml(html: string, selector: string): Tree['element'][] {
  if (!selector) return []
  return selectAll<Tree['node'], Tree['element']>(selector, parse(html, options).children)
}

export function selectLinks(container: Tree['element']): Tree['element'][] {
  // An array includes the container itself when the configured selector is a link.
  return selectAll<Tree['node'], Tree['element']>('[href]', [container])
}

export function innerHtml(element: Tree['element']): string {
  return serialize(element, options)
}

export function outerHtml(element: Tree['element']): string {
  return serializeOuter(element, options)
}
