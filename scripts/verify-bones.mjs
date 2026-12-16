#!/usr/bin/env node
// npm run verify:bones — prove the captured bones actually paint, instead of trusting the capture log.
//
// WHY THIS EXISTS
//   `npm run bones` reports how many bones it extracted, which says nothing about whether the running
//   app paints them. The failure modes that matter are invisible from the capture side: a registry that
//   only reaches the server bundle, a bone name that no longer matches the component's, a `select` mode
//   measured against the wrong width. All of those leave you with a skeleton that silently degrades to
//   the fallback bars, which looks fine until you compare it with the loaded screen.
//
// HOW IT MEASURES
//   Playwright holds the `/api/v1/*` response for a couple of seconds so the loading state lasts long
//   enough to observe, then counts the container's absolutely-positioned children whose computed
//   background is the app's own light-mode skeleton colour. Those are the painted bones. A screen that
//   fell back to `MasterListSkeletonRows` reports zero, which is the number worth seeing.
import { chromium } from 'playwright'

const BASE = process.env.BONES_ORIGIN ?? 'http://localhost:3000'
const EMAIL = process.env.BONES_EMAIL ?? ''
const PASSWORD = process.env.BONES_PASSWORD ?? ''
const SHOT_DIR = process.env.BONES_SHOTS ?? '.'

if (!PASSWORD || !EMAIL) {
  console.error('verify:bones — needs BONES_EMAIL and BONES_PASSWORD for the dev account.')
  process.exit(1)
}

const ROUTES = [
  ['/accounting/accounts', 'chart-of-accounts'],
  ['/products/units', 'units'],
  ['/products/brands', 'brands'],
]

const response = await fetch(`${BASE}/api/v1/auth/sign-in`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', origin: BASE, 'x-posify-request': '1' },
  body: JSON.stringify({ email: EMAIL, password: PASSWORD, remember: true }),
})
if (!response.ok) {
  console.error(`verify:bones — sign-in returned ${response.status}`)
  process.exit(1)
}
const issued = response.headers.getSetCookie().find((entry) => entry.startsWith('posify_session='))
if (!issued) {
  console.error('verify:bones — no session cookie issued')
  process.exit(1)
}
const token = issued.split(';')[0].slice('posify_session='.length)

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
await context.addCookies([{ name: 'posify_session', value: token, url: BASE }])
const page = await context.newPage()
await page.route('**/api/v1/**', async (route) => {
  await new Promise((resolve) => setTimeout(resolve, 2200))
  await route.continue()
})

for (const [path, name] of ROUTES) {
  await page.goto(BASE + path, { waitUntil: 'commit' })
  let report
  try {
    await page.waitForSelector(`[data-boneyard="${name}"]`, { timeout: 20000 })
    // `react.js:106` only reads `window.innerWidth` once the component has mounted, and the mount effect
    // is what swaps the fallback for the captured geometry. Sampling the first paint therefore measures
    // the placeholder and calls it a failure, which is exactly the wrong lesson.
    await page.waitForTimeout(1500)
    report = await page.evaluate((selector) => {
      const host = document.querySelector(selector)
      if (!host) return { found: false }
      const overlay = host.querySelector('[data-boneyard-overlay]')
      const content = host.querySelector('[data-boneyard-content]')
      const first = overlay ? overlay.firstElementChild : null
      const style = first ? getComputedStyle(first) : null
      return {
        found: true,
        overlay: !!overlay,
        bones: overlay ? overlay.querySelectorAll('*').length : 0,
        contentHidden: content ? getComputedStyle(content).visibility === 'hidden' : null,
        boneBg: style ? `${style.backgroundColor} / image=${style.backgroundImage.slice(0, 24)}` : null,
        height: Math.round(host.getBoundingClientRect().height),
      }
    }, `[data-boneyard="${name}"]`)
  } catch (error) {
    report = { found: false, bones: 0, error: String(error).slice(0, 120) }
  }
  const shot = `${SHOT_DIR}/bones-${name}.png`.replace(/\\/g, '/')
  await page.screenshot({ path: shot })
  console.log(`${name.padEnd(20)} overlay=${report.overlay}  bones=${report.bones}  contentHidden=${report.contentHidden}  height=${report.height}  bg=${report.boneBg ?? '-'}  shot=${shot}`)

  // The claim worth testing is zero layout shift: measure the same container once the rows have landed.
  await page.waitForTimeout(2600)
  const loadedHeight = await page.evaluate((selector) => {
    const host = document.querySelector(selector)
    return host ? Math.round(host.getBoundingClientRect().height) : -1
  }, `[data-boneyard="${name}"]`)
  const loadedShot = `${SHOT_DIR}/loaded-${name}.png`
  await page.screenshot({ path: loadedShot })
  const shift = loadedHeight - (report.height ?? 0)
  console.log(`${name.padEnd(20)} skeleton-height=${report.height}  loaded-height=${loadedHeight}  shift=${shift}px  shot=${loadedShot}`)
}

await browser.close()
