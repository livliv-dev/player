import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { test } from 'node:test'
import { FEATURES, readModel } from '../src/runtime/format'
import { defaultParams } from '../src/runtime/params'
import { Puppet, TOGGLE_FADE, type LayerDef, type ModelDef } from '../src/runtime/puppet'

function v4WithToggles(requires?: string[]) {
  return {
    format: 'livliv-model',
    version: 4,
    name: 'ToggleDemo',
    meta: { generator: { name: 'livemaker' } },
    ...(requires ? { requires } : {}),
    canvas: [1000, 1000] as [number, number],
    anchors: {
      head: { cx: 500, cy: 400, rx: 160, ry: 180 },
      face: [340, 220, 660, 580] as [number, number, number, number],
      neck_y: 600, top_y: 120, bottom_y: 1000, hair_root_y: 220,
      eyes: [[390, 360, 450, 410], [550, 360, 610, 410]] as [number, number, number, number][],
    },
    expressions: [
      { id: 'smile', label: { en: 'Smile', zh: '笑' } },
      { id: 'shy', label: { en: 'Shy', zh: '害羞' } },
    ],
    layers: [
      { id: 'face', texture: 'textures/face.png', x: 300, y: 200, w: 400, h: 400, group: 'head', depth: 0 },
      {
        id: 'c_glasses_orig', texture: 'textures/glasses_orig.png', x: 360, y: 340, w: 280, h: 100, group: 'head', depth: 0.12,
        toggle: 'glasses_orig', toggle_group: 'eyewear', toggle_default: true,
        show: { 'tg:glasses_orig': 1 },
      },
      {
        id: 'c_glasses_sun', texture: 'textures/glasses_sun.png', x: 360, y: 340, w: 280, h: 100, group: 'head', depth: 0.12,
        toggle: 'glasses_sun', toggle_group: 'eyewear', toggle_default: true, // second default-on in same group -> coerced off
        show: { 'tg:glasses_sun': 1 },
      },
      {
        id: 'c_halo', texture: 'textures/halo.png', x: 380, y: 120, w: 240, h: 80, group: 'hair_front', depth: 0.2,
        toggle: 'halo', toggle_default: false,
        show: { 'tg:halo': 1 },
      },
      {
        id: 'c_star_smile', texture: 'textures/star.png', x: 380, y: 340, w: 240, h: 80, group: 'head', depth: 0.15,
        toggle: 'star_fx', toggle_default: true,
        show: { 'tg:star_fx': 1 },
        toggle_show: { smile: 1 },
      },
      {
        id: 'c_blush_hide', texture: 'textures/badge.png', x: 400, y: 650, w: 80, h: 80, group: 'body', depth: 0.05,
        toggle: 'badge', toggle_default: true,
        show: { 'tg:badge': 1 },
        hide: { shy: 1 },
      },
    ],
  }
}

function makePuppet(m: ModelDef) {
  const p = Object.create(Puppet.prototype) as Puppet & {
    initToggles(layers: LayerDef[]): void
    stepToggles(dt: number): void
    moodAlpha(d: LayerDef): number
    shown(L: { def: LayerDef }): boolean
    exprValue(k: string): number
    carryMotion(b: Puppet): void
  }
  p.model = m
  p.params = defaultParams()
  p.expr = {}
  p.smileShown = 0
  p.hidden = new Set()
  p.bodyHidden = false
  p.headHidden = false
  ;(p as unknown as { reactFaces: unknown[] }).reactFaces = []
  p.initToggles(m.layers)
  return p
}

test('format validates toggle fields and advertises toggles feature', () => {
  assert.ok(FEATURES.includes('toggles'))
  const mSoft = readModel(v4WithToggles())
  assert.equal(mSoft.layers[1].toggle, 'glasses_orig')
  assert.equal(mSoft.layers[1].toggle_group, 'eyewear')
  assert.equal(mSoft.layers[1].toggle_default, true)
  const mStrict = readModel(v4WithToggles(['toggles']))
  assert.equal(mStrict.layers.length, 6)

  // Invalid toggle fields are rejected
  const bad1 = v4WithToggles()
  ;(bad1.layers[1] as Record<string, unknown>).toggle = 123
  assert.throws(() => readModel(bad1), /toggle is not text/)

  const bad2 = v4WithToggles()
  ;(bad2.layers[1] as Record<string, unknown>).toggle_default = 'yes'
  assert.throws(() => readModel(bad2), /toggle_default is not a boolean/)

  const bad3 = v4WithToggles()
  ;(bad3.layers[1] as Record<string, unknown>).toggle_show = { smile: 'bad' }
  assert.throws(() => readModel(bad3), /toggle_show\.smile/)
})

test('toggle init, 180ms smooth fade, toggle_group exclusivity, applyOutfit, and expression orthogonality', () => {
  const m = readModel(v4WithToggles())
  const p = makePuppet(m)

  // Initial state: first default-on in group wins; second coerced off; no initial fade-in flash
  const byId = Object.fromEntries(p.toggles.map((t) => [t.id, t]))
  assert.equal(byId.glasses_orig.on, true)
  assert.equal(byId.glasses_sun.on, false, 'second default-on in eyewear group is coerced off')
  assert.equal(byId.halo.on, false)
  assert.equal(p.toggleAlpha('glasses_orig'), 1)
  assert.equal(p.toggleAlpha('glasses_sun'), 0)
  assert.equal(p.toggleAlpha('halo'), 0)
  assert.equal(p.exprValue('tg:glasses_orig'), 1)
  assert.equal(p.exprValue('tg:halo'), 0)

  // Pure toggle stays on regardless of expressions (orthogonal)
  p.expr.shy = 1
  p.smileShown = 1
  assert.equal(p.moodAlpha(m.layers[1]), 1, 'glasses_orig unaffected by active expressions')

  // Switching eyewear group turns off glasses_orig and fades in glasses_sun over 180ms without flicker
  assert.equal(p.setToggle('glasses_sun', true), true)
  assert.equal(p.setToggle('nonexistent', true), false)
  const t2 = Object.fromEntries(p.toggles.map((t) => [t.id, t]))
  assert.equal(t2.glasses_orig.on, false)
  assert.equal(t2.glasses_sun.on, true)

  // Mid-fade at 90ms (half of TOGGLE_FADE = 0.18s)
  p.stepToggles(TOGGLE_FADE / 2)
  assert.ok(Math.abs(p.toggleAlpha('glasses_orig') - 0.5) < 1e-6)
  assert.ok(Math.abs(p.toggleAlpha('glasses_sun') - 0.5) < 1e-6)

  // Complete fade at +90ms: exact snap to 0 and 1
  p.stepToggles(TOGGLE_FADE / 2)
  assert.equal(p.toggleAlpha('glasses_orig'), 0)
  assert.equal(p.toggleAlpha('glasses_sun'), 1)
  assert.equal(p.shown({ def: m.layers[1] }), false)
  assert.equal(p.shown({ def: m.layers[2] }), true)

  // Expression-linked toggle: toggle x expression
  p.smileShown = 0
  assert.equal(p.moodAlpha(m.layers[4]), 0, 'star_fx hidden while smile is 0')
  p.smileShown = 0.6
  assert.ok(Math.abs(p.moodAlpha(m.layers[4]) - 0.6) < 1e-6)
  p.setToggle('star_fx', false)
  p.stepToggles(TOGGLE_FADE)
  assert.equal(p.moodAlpha(m.layers[4]), 0, 'star_fx hidden when toggle off even while smiling')

  // Toggle + hide expression
  p.expr.shy = 1
  assert.equal(p.moodAlpha(m.layers[5]), 0, 'badge hidden while shy=1')
  p.expr.shy = 0
  assert.equal(p.moodAlpha(m.layers[5]), 1, 'badge shown when shy=0 and toggle=on')

  // applyOutfit sets multiple slots atomically
  p.applyOutfit({ glasses_orig: true, halo: true, badge: false })
  p.stepToggles(TOGGLE_FADE)
  assert.equal(p.toggleAlpha('glasses_orig'), 1)
  assert.equal(p.toggleAlpha('glasses_sun'), 0)
  assert.equal(p.toggleAlpha('halo'), 1)
  assert.equal(p.toggleAlpha('badge'), 0)

  // carryMotion preserves toggle states on reload without flash
  const pNext = makePuppet(m)
  assert.equal(pNext.toggleAlpha('halo'), 0, 'fresh model starts with halo off')
  ;(pNext as unknown as { chains: Record<string, unknown[]>; chainRuns: unknown[]; soft: null; pv: { roll: number } }).chains = {}
  ;(pNext as unknown as { chainRuns: unknown[] }).chainRuns = []
  ;(pNext as unknown as { soft: null }).soft = null
  ;(pNext as unknown as { pv: { roll: number } }).pv = { roll: 0 }
  ;(p as unknown as { chains: Record<string, unknown[]>; chainRuns: unknown[]; soft: null; lastHead: object; drive: object; body: object; bust: object; fbm: object; sway: object }).chains = {}
  ;(p as unknown as { chainRuns: unknown[] }).chainRuns = []
  ;(p as unknown as { soft: null }).soft = null
  ;(p as unknown as { lastHead: object; drive: object; body: object; bust: object; fbm: object; sway: object }).lastHead = {}
  ;(p as unknown as { drive: object }).drive = {}
  ;(p as unknown as { body: object }).body = {}
  ;(p as unknown as { bust: object }).bust = {}
  ;(p as unknown as { fbm: object }).fbm = {}
  ;(p as unknown as { sway: object }).sway = {}
  pNext.carryMotion(p)
  assert.equal(pNext.toggleAlpha('halo'), 1, 'carryMotion keeps halo on across reload')
  assert.equal(pNext.toggleAlpha('badge'), 0, 'carryMotion keeps badge off across reload')
})

test('real v0.6.2 player soft-degrades toggle models cleanly with 0 errors and hides all toggleable accessories', async (t) => {
  // Import the exact untouched v0.6.2 runtime from the local v0.6.2 worktree when available
  const oldRoot = '/Volumes/Extend/LivLiv/worktrees/player/062/src/runtime'
  if (!existsSync(`${oldRoot}/format.ts`)) { t.skip('local v0.6.2 worktree not present'); return }
  const oldFmt = await import(`${oldRoot}/format.ts`)
  const oldPup = await import(`${oldRoot}/puppet.ts`)

  // 1. Default soft-degraded v4 export (no `requires`): loads with 0 errors
  const raw = v4WithToggles()
  const parsed = oldFmt.readModel(raw)
  assert.equal(parsed.layers.length, 6)

  const oldP = Object.create(oldPup.Puppet.prototype) as {
    model: ModelDef
    params: ReturnType<typeof defaultParams>
    expr: Record<string, number>
    smileShown: number
    hidden: Set<string>
    bodyHidden: boolean
    headHidden: boolean
    exprValue(k: string): number
    moodAlpha(d: LayerDef): number
    shown(L: { def: LayerDef }): boolean
  }
  oldP.model = parsed
  oldP.params = defaultParams()
  oldP.expr = { shy: 0 }
  oldP.smileShown = 1 // even with smile fully active!
  oldP.hidden = new Set()
  oldP.bodyHidden = false
  oldP.headHidden = false

  // Verify old v0.6.2 exprValue returns 0 for unknown tg: keys
  assert.equal(oldP.exprValue('tg:glasses_orig'), 0)
  assert.equal(oldP.exprValue('tg:halo'), 0)

  // Core layer stays shown
  assert.equal(oldP.shown({ def: parsed.layers[0] }), true, 'face stays visible in v0.6.2')

  // ALL toggleable layers (default-on, default-off, smile-linked, hide-linked) stay hidden in v0.6.2
  for (let i = 1; i < parsed.layers.length; i++) {
    const L = parsed.layers[i]
    assert.equal(oldP.moodAlpha(L), 0, `v0.6.2 moodAlpha for ${L.id} must be 0`)
    assert.equal(oldP.shown({ def: L }), false, `v0.6.2 must hide toggleable layer ${L.id}`)
  }

  // 2. Opt-in strict v4 export (`requires: ['toggles']`): v0.6.2 rejects with missing-feature
  assert.throws(
    () => oldFmt.readModel(v4WithToggles(['toggles'])),
    (e: { code?: string }) => e.code === 'missing-feature',
  )
})
