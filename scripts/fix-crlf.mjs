#!/usr/bin/env node
// Normalises the listed files to CRLF, the convention this repo is stored in
// (AGENTS.md: "Source files are CRLF"). Tools that emit LF by default otherwise
// produce diffs where every line moved, which is the review noise the rule exists
// to prevent.
//
//   node scripts/fix-crlf.mjs <file> [<file> …]
//
// Reports what it changed instead of rewriting everything silently, so a run over
// a directory cannot turn a 3-line change into a whole-file diff by accident.

import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

function walk(target) {
  if (!existsSync(target)) return []
  if (statSync(target).isFile()) return [target]
  const skip = new Set(['node_modules', '.next', '.git', 'cache', '.workbuddy-ai'])
  const out = []
  for (const entry of readdirSync(target, { withFileTypes: true })) {
    if (skip.has(entry.name)) continue
    out.push(...walk(join(target, entry.name)))
  }
  return out
}

const targets = process.argv.slice(2)
if (targets.length === 0) {
  console.log('usage: node scripts/fix-crlf.mjs <file|dir> […]')
  process.exit(1)
}

const text = /\.(ts|tsx|js|mjs|cjs|css|sql|md|json)$/
let changed = 0
let checked = 0
for (const arg of targets) {
  for (const file of walk(arg)) {
    if (!text.test(file)) continue
    const body = readFileSync(file, 'utf8')
    checked += 1
    // Lockfiles are machine-owned and reformatting one is pure noise.
    if (/(^|[\\/])package-lock\.json$/.test(file)) continue
    const normalised = body.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n')
    if (normalised !== body) {
      writeFileSync(file, normalised)
      changed += 1
      console.log(`crlf  ${file}`)
    }
  }
}
console.log(`\n${checked} file(s) checked, ${changed} converted to CRLF\n`)
