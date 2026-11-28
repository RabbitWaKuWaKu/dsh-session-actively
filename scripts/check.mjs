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

for (const path of ['index.js', 'cordis.patch.yml', 'icon.svg', 'docs/DETAIL.md', 'docs/DETAIL.zh.md', 'docs/preview.svg', 'README.md', 'LICENSE']) {
  expect(existsSync(join(root, path)), `missing file: ${path}`)
}

for (const file of pkg.files) {
  if (file.includes('*')) continue
  expect(existsSync(join(root, file)), `manifest files entry does not exist: ${file}`)
}

if (errors.length > 0) {
  console.error(`dsh-session-actively check failed (${errors.length}):`)
  for (const error of errors) console.error(` - ${error}`)
  process.exit(1)
}

console.log('dsh-session-actively check passed')
