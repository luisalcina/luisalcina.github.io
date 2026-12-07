import { build } from 'vite'
import { readFile, writeFile, rm } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import React from 'react'
import { renderToString } from 'react-dom/server'

// Ship readable HTML instead of requiring JavaScript to explain Luis's work.
const temporary = resolve('.prerender')
try {
  await build({ build: { ssr: 'src/main.tsx', outDir: temporary, emptyOutDir: true, rollupOptions: { output: { entryFileNames: 'main.js' } } } })
  const { App } = await import(pathToFileURL(resolve(temporary, 'main.js')).href)
  const html = await readFile('../deploy/index.html', 'utf8')
  if (!html.includes('<div id="root"></div>')) throw new Error('Missing prerender target')
  const content = renderToString(React.createElement(App))
  if (!content.includes('Hi, I’m') || !content.includes('case-study')) throw new Error('Incomplete prerender')
  await writeFile('../deploy/index.html', html.replace('<div id="root"></div>', `<div id="root">${content}</div>`))
} finally {
  await rm(temporary, { recursive: true, force: true })
}
