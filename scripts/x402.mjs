#!/usr/bin/env node
/**
 * Manages x402/, the x402 projects copied in from their own repositories.
 *
 *   node scripts/x402.mjs list
 *   node scripts/x402.mjs sync [name...]              refresh copies from their source repos
 *   node scripts/x402.mjs run <script> [name...]      install, then run a package script
 *   node scripts/x402.mjs run <script> --changed <ref>
 *   node scripts/x402.mjs index [--check]             regenerate the table in x402/README.md
 *
 * These projects are deliberately outside the pnpm workspace. The root
 * overrides pin versions they do not target, and the publish workflow releases
 * every public workspace package, which would republish all of them under
 * agenti's tags. Each one keeps its own lockfile, license and package manager.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const base = join(root, 'x402')
const sourcesFile = join(base, 'sources.json')
const readmeFile = join(base, 'README.md')

// .github is inert below the repository root. The sperax pattern mirrors the
// root .gitignore, which keeps those files out of this repository.
const EXCLUDE = [':(exclude,glob)**/.github/**', ':(exclude,glob)**/*sperax*/**', ':(exclude,glob)**/*sperax*']

const sources = JSON.parse(readFileSync(sourcesFile, 'utf8'))
const git = (args, options = {}) =>
  execFileSync('git', args, { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, ...options })

function fail(message) {
  console.error(message)
  process.exit(1)
}

function select(names) {
  const unknown = names.filter((name) => !sources.projects.some((p) => p.name === name))
  if (unknown.length > 0) fail(`Not in x402/sources.json: ${unknown.join(', ')}`)
  return names.length > 0 ? sources.projects.filter((p) => names.includes(p.name)) : sources.projects
}

function sync(names) {
  const work = mkdtempSync(join(tmpdir(), 'agenti-x402-'))
  try {
    for (const project of select(names)) {
      const target = join(base, project.name)
      // A sync replaces the directory, so local edits have to be committed first.
      if (git(['status', '--porcelain', '--', target], { cwd: root }).trim()) {
        fail(`x402/${project.name} has uncommitted changes. Commit or discard them first.`)
      }
      const clone = join(work, project.name)
      git(['clone', '--quiet', '--depth', '1', `https://github.com/${project.repo}.git`, clone])
      const commit = git(['rev-parse', 'HEAD'], { cwd: clone }).trim()
      if (commit === project.commit && existsSync(target)) {
        console.log(`${project.name}: up to date`)
        continue
      }
      const archive = join(work, `${project.name}.tar`)
      git(['archive', '--format=tar', `--prefix=${project.name}/`, '-o', archive, 'HEAD', '--', '.', ...EXCLUDE], {
        cwd: clone,
      })
      rmSync(target, { recursive: true, force: true })
      execFileSync('tar', ['-xf', archive, '-C', base])
      // Some projects track built files under vendor/ that their own .gitignore
      // hides. The archive holds tracked files only, so staging all of it is safe.
      git(['add', '--all', '--force', '--', target], { cwd: root })
      console.log(`${project.name}: ${project.commit?.slice(0, 7) ?? 'new'} -> ${commit.slice(0, 7)}`)
      project.commit = commit
      writeFileSync(sourcesFile, `${JSON.stringify(sources, null, 2)}\n`)
      rmSync(clone, { recursive: true, force: true })
      rmSync(archive, { force: true })
    }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
  writeIndex()
}

/** A project's package directory: its root, or the one nested package it wraps. */
function packageDir(project) {
  const top = join(base, project.name)
  if (existsSync(join(top, 'package.json'))) return top
  const nested = readdirSync(top, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(top, entry.name, 'package.json')))
    .map((entry) => join(top, entry.name))
  return nested[0]
}

function commandsFor(dir, script) {
  if (existsSync(join(dir, 'pnpm-lock.yaml'))) {
    // Without its own workspace file, pnpm would climb to agenti's and install that.
    const own = existsSync(join(dir, 'pnpm-workspace.yaml')) ? [] : ['--ignore-workspace']
    return [['pnpm', [...own, 'install', '--frozen-lockfile']], ['pnpm', [...own, 'run', script]]]
  }
  const install = existsSync(join(dir, 'package-lock.json')) ? ['ci'] : ['install', '--no-package-lock']
  return [['npm', [...install, '--no-audit', '--no-fund']], ['npm', ['run', script]]]
}

function run(args) {
  const [script, ...rest] = args
  if (!script) fail('Usage: node scripts/x402.mjs run <script> [name...] [--changed <ref>]')
  let selected
  if (rest[0] === '--changed') {
    if (!rest[1]) fail('--changed needs a git ref')
    const touched = new Set(
      git(['diff', '--name-only', rest[1], '--', 'x402'], { cwd: root })
        .split('\n')
        .map((file) => file.split('/')[1]),
    )
    selected = sources.projects.filter((project) => touched.has(project.name))
  } else {
    selected = select(rest)
  }

  const failed = []
  for (const project of selected) {
    const dir = packageDir(project)
    const scripts = dir ? JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).scripts : undefined
    if (!scripts?.[script]) {
      console.log(`- ${project.name}: no "${script}" script`)
      continue
    }
    const exec = (command, commandArgs) => {
      const result = spawnSync(command, commandArgs, { cwd: dir, stdio: 'inherit' })
      if (result.error) console.error(`${command}: ${result.error.message}`)
      return result.status === 0
    }
    const [[manager, install], [, start]] = commandsFor(dir, script)
    let ok = exec(manager, install)
    if (!ok && manager === 'npm') {
      // Several projects pin @solana/web3.js 3 next to @solana/spl-token, which
      // still declares ^1 as its peer, so a strict npm install refuses them.
      console.log(`${project.name}: strict install failed, retrying with --legacy-peer-deps`)
      ok = exec(manager, [...install, '--legacy-peer-deps'])
    }
    ok = ok && exec(manager, start)
    console.log(`${ok ? 'PASS' : 'FAIL'} ${project.name}`)
    if (!ok) failed.push(project.name)
  }
  if (failed.length > 0) fail(`\n${failed.length} failed: ${failed.join(', ')}`)
}

const START = '<!-- x402:index:start -->'
const END = '<!-- x402:index:end -->'

function renderIndex() {
  const cell = (text) => text.replaceAll('|', '\\|')
  const tables = sources.groups.map((group) => {
    const rows = sources.projects
      .filter((project) => project.group === group.id)
      .map((p) => `| [${p.name}](./${p.name}) | ${cell(p.description)} | ${p.license} | [source](https://github.com/${p.repo}) |`)
    return `### ${group.title}\n\n| Project | What it does | License | Origin |\n|---|---|---|---|\n${rows.join('\n')}`
  })
  const related = sources.related.map((r) => `- [${r.name}](https://github.com/${r.repo}): ${r.description}`)
  return `${tables.join('\n\n')}\n\n### Related repositories, not copied\n\nx402 is one feature of these, so they stay in their own repositories.\n\n${related.join('\n')}`
}

function writeIndex(check = false) {
  const current = readFileSync(readmeFile, 'utf8')
  const [before, rest] = current.split(START)
  const after = rest?.split(END)[1]
  if (after === undefined) fail('x402/README.md is missing its index markers')
  const next = `${before}${START}\n${renderIndex()}\n${END}${after}`
  if (!check) return writeFileSync(readmeFile, next)
  if (next !== current) fail('x402/README.md is stale. Run: node scripts/x402.mjs index')
  const missing = sources.projects.filter((p) => !existsSync(join(base, p.name)))
  if (missing.length > 0) fail(`Missing directories: ${missing.map((p) => p.name).join(', ')}`)
  console.log(`${sources.projects.length} projects indexed`)
}

const [command, ...args] = process.argv.slice(2)
if (command === 'list') {
  for (const p of sources.projects) console.log(`${p.name.padEnd(28)} ${p.group.padEnd(14)} ${p.commit?.slice(0, 7) ?? '-'}`)
} else if (command === 'sync') sync(args)
else if (command === 'run') run(args)
else if (command === 'index') writeIndex(args.includes('--check'))
else fail('Usage: node scripts/x402.mjs <list|sync|run|index>')
