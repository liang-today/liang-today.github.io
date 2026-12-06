import { access, readFile, readdir } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'

const root = resolve('dist')
const htmlFiles = []
const manifest = JSON.parse(await readFile(resolve('package.json'), 'utf8'))
const releaseVersion = manifest.version

async function walk(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) await walk(path)
    else if (extname(entry.name) === '.html') htmlFiles.push(path)
  }
}

function localTarget(value) {
  if (!value || /^(?:https?:|mailto:|tel:|data:|javascript:)/.test(value)) return null
  const path = value.split('#')[0].split('?')[0]
  if (!path) return null
  if (path.startsWith('/')) return resolve(root, `.${path}`)
  return null
}

async function existsAsPage(path) {
  const candidates = extname(path) ? [path] : [path, `${path}.html`, join(path, 'index.html')]
  for (const candidate of candidates) {
    try {
      await access(candidate)
      return true
    } catch {}
  }
  return false
}

await walk(root)
const broken = []
const mismatchedVersions = []
const analyticsFailures = []
const internalCopy = /(?:管理端|值班人|收件人|个人通知渠道|审核后台|推送密钥)|(?:发给|送至|推送给)(?:维护者|管理员|个人账号)|(?:汇总|全部稿件).{0,12}(?:推送|发给|发送至)|\/(?:Users|home)\/[^/\s]+\//iu

for (const file of htmlFiles) {
  const html = await readFile(file, 'utf8')
  if (internalCopy.test(html)) throw new Error(`Review internal copy or a local path in ${file}`)
  if (html.includes('class="site-footer"') && !html.includes(`梁相 · v${releaseVersion} · MIT License`)) {
    mismatchedVersions.push(`${file}: footer is not v${releaseVersion}`)
  }
  if (html.includes('class="site-footer"')) {
    if (!html.includes('data-goatcounter="https://stats.liang.today/count"')) {
      analyticsFailures.push(`${file}: missing first-party GoatCounter endpoint`)
    }
    if (!html.includes('src="https://gc.zgo.at/count.js"')) {
      analyticsFailures.push(`${file}: missing GoatCounter client`)
    }
  }
  for (const match of html.matchAll(/(?:href|src)=["']([^"']+)["']/g)) {
    const target = localTarget(match[1])
    if (target && !(await existsAsPage(target))) broken.push(`${file}: ${match[1]}`)
  }
}

const versionMarkers = [
  ['index.html', `"softwareVersion":"${releaseVersion}"`],
  [join('about', 'index.html'), `当前公开版为 v${releaseVersion}`],
  [join('guide', 'index.html'), `当前公开版是 v${releaseVersion}`],
  [join('guide', 'index.html'), `dsh-liangxiang-${releaseVersion}.tgz`],
]
const earningRuleMarkers = [
  ['index.html', 'Pro 类 ×1，Flash 类与其他模型 ×0.5'],
  [join('about', 'index.html'), 'Pro 类 ×1，Flash 类与其他模型 ×0.5'],
  [join('about', 'index.html'), '默认 Pro 每 50,000 Token 一炷，Flash 与其他模型每 100,000 Token 一炷'],
]
for (const [relative, marker] of earningRuleMarkers) {
  const html = await readFile(join(root, relative), 'utf8')
  if (!html.includes(marker)) throw new Error(`${relative}: missing static earning rule ${marker}`)
}
for (const [relative, marker] of versionMarkers) {
  const html = await readFile(join(root, relative), 'utf8')
  if (!html.includes(marker)) mismatchedVersions.push(`${relative}: missing ${marker}`)
}

const home = await readFile(join(root, 'index.html'), 'utf8')
const productImages = ['main.webp', 'market.webp', 'liangci.webp', 'screening.webp']
for (const image of productImages) {
  const path = `/media/product/${releaseVersion}/${image}`
  if (!home.includes(path) || !(await existsAsPage(resolve(root, `.${path}`)))) {
    throw new Error(`Product screenshot missing: ${path}`)
  }
}
// Check the whole public path, from a visible homepage link to buying or replaying a film.
const screenings = home.match(/<section\b[^>]*\bid="screenings"[^>]*>([\s\S]*?)<\/section>/)
if (!screenings || !home.slice(0, screenings.index).includes('href="#screenings"')) {
  throw new Error('The home page needs a discoverable link to its screenings section')
}
for (const marker of ['screening.webp', '最后一排', '闭馆以后', 'href="/guide/#screenings"']) {
  if (!screenings[1].includes(marker)) throw new Error(`Screenings section is missing ${marker}`)
}
const guide = await readFile(join(root, 'guide', 'index.html'), 'utf8')
const screeningGuide = guide.match(/<h2 id="screenings">([\s\S]*?)(?=<h2|<\/article>)/)?.[1]
for (const marker of ['看引子', '确认点这场', '10%', '2 万炷', '可用和冻结', '我的票根', '凭票重看', '24 小时', '请愿上梁小号']) {
  if (!screeningGuide?.includes(marker)) throw new Error(`Screenings guide is missing ${marker}`)
}
if (/<video\b[^>]*\bautoplay\b/i.test(home)) throw new Error('Homepage must not autoplay historical UI videos')
if (!home.includes('功能示例，香火数据仅作演示。')) throw new Error('Product screenshot disclosure missing')

if (broken.length) {
  console.error(`Broken local links/assets:\n${broken.join('\n')}`)
  process.exit(1)
}
if (mismatchedVersions.length) {
  console.error(`Public version mismatch (package ${releaseVersion}):\n${mismatchedVersions.join('\n')}`)
  process.exit(1)
}
if (analyticsFailures.length) {
  console.error(`GoatCounter integration mismatch:\n${analyticsFailures.join('\n')}`)
  process.exit(1)
}

console.log(`Verified ${htmlFiles.length} generated HTML pages, local links/assets, GoatCounter, and public v${releaseVersion}.`)
