import { build } from 'esbuild'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const dir = await mkdtemp(join(tmpdir(), 'luis-security-tests-'))
const outfile = join(dir, 'tests.mjs')
await build({ entryPoints: ['tests/security.test.ts'], bundle: true, platform: 'node', format: 'esm', outfile })
await import(pathToFileURL(outfile).href)
