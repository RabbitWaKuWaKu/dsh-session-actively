import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path) => readFileSync(join(root, path), 'utf8')
const parse = (path) => JSON.parse(read(path))

const errors = []
const expect = (condition, message) => { if (!condition) errors.push(message) }

const pkg = parse('package.json')
const en = parse('locale/en.json')
const zh = parse('locale/zh.json')

expect(pkg.name === 'dsh-session-actively', 'package name must be dsh-session-actively')
expect(pkg.dsh?.bundle?.patch === './cordis.patch.yml', 'dsh.bundle.patch must be declared')
expect(pkg.dsh?.client?.platform === 'web', 'dsh.client.platform must be web')
expect(typeof pkg.repository === 'object', 'repository field is required for the listing')

const enKeys = Object.keys(en).sort()
const zhKeys = Object.keys(zh).sort()
expect(JSON.stringify(enKeys) === JSON.stringify(zhKeys), 'locale key sets must match')
expect(en.meta?.title && en.meta?.description, 'locale/en.json needs meta.title and meta.description')
expect(zh.meta?.title && zh.meta?.description, 'locale/zh.json needs meta.title and meta.description')
expect(en.meta?.detail === 'docs/DETAIL.md', 'en meta.detail must point at docs/DETAIL.md')
expect(zh.meta?.detail === 'docs/DETAIL.zh.md', 'zh meta.detail must point at docs/DETAIL.zh.md')

const client = read('client.js')
expect(client.includes("id: 'dsh-session-actively'"), 'client module id must be dsh-session-actively')
expect(client.includes("const NS = 'dsh-session-actively'"), 'locale namespace must be dsh-session-actively')
expect(client.includes("const PANEL_ID = 'dsh-session-actively'"), 'panel id must be dsh-session-actively')
expect(client.includes("ctx.slots.inject('main'"), 'client must register the main page')
expect(client.includes("ctx.slots.inject('sidebar.panellist'"), 'client must register the sidebar entry')
expect(client.includes("label: () => t('panel')"), 'sidebar entry must resolve its label from locale')
expect(client.includes("ctx.slots.inject('settings.section'"), 'client must register its Settings section')
expect(client.includes("ctx.slots.inject('settings.section.icon'"), 'client must register the Settings section icon')

/*
 * The client half inlines its dictionaries: the Client module loader resolves
 * platform specifiers only, so it cannot read locale/*.json from this package.
 * That makes two copies of every string, and only the JSON copies are checked
 * for parity above, so compare both directions against the rendered text too.
 */
function inlineEntries(name) {
  const start = client.indexOf(`const ${name} = {`)
  if (start === -1) return undefined
  const end = client.indexOf('\n    }', start)
  if (end === -1) return undefined
  const entries = new Map()
  const pattern = /^\s*'((?:[^'\\]|\\.)+)'\s*:\s*'((?:[^'\\]|\\.)*)'\s*,\s*$/gm
  for (const match of client.slice(start, end).matchAll(pattern)) {
    entries.set(match[1].replace(/\\(['\\])/g, '$1'), match[2].replace(/\\(['\\])/g, '$1'))
  }
  return entries
}

const inlineZh = inlineEntries('zh')
const inlineEn = inlineEntries('en')
expect(inlineZh !== undefined, 'client.js must inline the zh dictionary')
expect(inlineEn !== undefined, 'client.js must inline the en dictionary')

if (inlineZh && inlineEn) {
  /* Keys and values both: a value can be mangled by an encoding round-trip
   * while every key still lines up, which is exactly what a text-only edit can do. */
  const drifted = []
  const compare = (label, inline, canonical) => {
    for (const [key, value] of canonical) {
      if (!inline.has(key)) drifted.push(`${label}:${key} missing from client.js`)
      else if (inline.get(key) !== value) drifted.push(`${label}:${key} value differs`)
    }
    for (const key of inline.keys()) {
      if (!canonical.has(key)) drifted.push(`${label}:${key} not in locale JSON`)
    }
  }
  compare('zh', inlineZh, new Map(Object.entries(zh).filter(([key]) => key !== 'meta')))
  compare('en', inlineEn, new Map(Object.entries(en).filter(([key]) => key !== 'meta')))
  expect(drifted.length === 0, `inline dictionaries must match locale/*.json: ${drifted.join(', ')}`)
}

for (const path of ['index.js', 'cordis.patch.yml', 'icon.svg', 'docs/DETAIL.md', 'docs/DETAIL.zh.md', 'docs/preview.svg', 'README.md', 'LICENSE']) {
  expect(existsSync(join(root, path)), `missing file: ${path}`)
}

for (const file of pkg.files) {
  if (file.includes('*')) continue
  expect(existsSync(join(root, file)), `manifest files entry does not exist: ${file}`)
}

/* Storefronts read screenshots.json directly, so a moved or renamed image would
 * only break on the marketplace page. */
const screenshots = parse('screenshots.json')
expect(Array.isArray(screenshots) && screenshots.length > 0, 'screenshots.json must list at least one image')
for (const shot of screenshots) {
  expect(typeof shot === 'string' && existsSync(join(root, shot)), `screenshots.json entry does not exist: ${shot}`)
}

if (errors.length > 0) {
  console.error(`dsh-session-actively check failed (${errors.length}):`)
  for (const error of errors) console.error(` - ${error}`)
  process.exit(1)
}

console.log('dsh-session-actively check passed')
