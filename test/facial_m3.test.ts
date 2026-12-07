import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readModel } from '../src/runtime/format'
import { LashSpring, browCurveDelta, sanitizeBrowStyle } from '../src/runtime/facial'
import { defaultParams, defaultTuning } from '../src/runtime/params'
import { Puppet, defaultRig, type BrowStyle, type LayerDef, type ModelDef } from '../src/runtime/puppet'
import { ToggleStore } from '../src/runtime/toggles'

function makeEyeBrowModel(withBrowLines = true): ModelDef {
  const browLines = withBrowLines
    ? [
        { x: [370, 410, 450], bottom: [320, 316, 322], lid: [360, 356, 360], cap: [14, 14, 14] },
        { x: [550, 590, 630], bottom: [322, 316, 320], lid: [360, 356, 360], cap: [14, 14, 14] },
      ]
    : undefined
  return readModel({
    format: 'livliv-model',
    version: 4,
    name: 'FacialM3',
    meta: { generator: { name: 'livemaker' } },
    canvas: [1000, 1000],
    profile: { id: 'anime_half', facing: 'front', glasses: false },
    anchors: {
      head: { cx: 500, cy: 400, rx: 180, ry: 200 },
      face: [320, 220, 680, 600],
      neck_y: 620,
      top_y: 100,
      bottom_y: 1000,
      hair_root_y: 220,
      eyes: [[380, 360, 440, 420], [560, 360, 620, 420]],
      brows: [[370, 300, 450, 322], [550, 300, 630, 322]],
      ...(browLines ? { brow_lines: browLines } : {}),
    },
    expressions: [
      { id: 'smile', label: { en: 'Smile' } },
      { id: 'angry', label: { en: 'Angry' } },
    ],
    layers: [
      { id: 'face', texture: 'textures/face.png', x: 320, y: 220, w: 360, h: 380, group: 'head', depth: 0 },
      { id: 'eye_L', texture: 'textures/eye_L.png', mask: 'textures/eye_L_m.png', x: 380, y: 360, w: 60, h: 60, group: 'head', depth: 0.05, role: 'eye_L', pivot: [410, 396] },
      { id: 'iris_L', texture: 'textures/iris_L.png', x: 392, y: 368, w: 36, h: 42, group: 'head', depth: 0.05, role: 'iris_L', clip: 'eye_L', pivot: [410, 396], range: [14, 10] },
      { id: 'shine_L', texture: 'textures/shine_L.png', x: 396, y: 372, w: 20, h: 20, group: 'head', depth: 0.05, role: 'shine_L', clip: 'eye_L', pivot: [410, 396], range: [11, 8], hide: { 'tg:eye_shine_star': 1 } },
      { id: 'c_eye_shine_star_L', texture: 'textures/star_L.png', x: 396, y: 372, w: 20, h: 20, group: 'head', depth: 0.06, role: 'shine_L', clip: 'eye_L', pivot: [410, 396], range: [11, 8], toggle: 'eye_shine_star', toggle_group: 'eye_shine', toggle_default: false, show: { 'tg:eye_shine_star': 1 } },
      { id: 'expr_angry', texture: 'textures/angry.png', brow_tex: 'textures/angry_brows.png', x: 340, y: 260, w: 320, h: 260, group: 'head', depth: 0.02, role: 'expr', expression: 'angry' },
      { id: 'brows', texture: 'textures/brows.png', x: 360, y: 295, w: 280, h: 40, group: 'head', depth: 0.14 },
    ],
  })
}

function makeDeformPuppet(model: ModelDef, { lidCurveActive = true, browStyle = null as BrowStyle | null } = {}) {
  const p = Object.create(Puppet.prototype) as Puppet & Record<string, any>
  p.model = model
  p.params = defaultParams()
  p.tuning = { ...defaultTuning(), lashBounce: 1, eyeShine: 1 }  // a model that turns these on
  p.rig = defaultRig()
  p.expr = {}
  p.smileShown = 0
  p.hidden = new Set()
  p.bodyHidden = false
  p.headHidden = false
  p.only = null
  p.masks = false
  p.kfOff = false
  p.keys = []
  p.kfPair = null
  p.keyWeights = null
  p.soft = null
  p.fb = null
  p.fbParts = false
  p.reactFaces = []
  p.chainRuns = []
  p.chains = {
    front: [{ x: 0, y: 0, vx: 0, vy: 0 }, { x: 0, y: 0, vx: 0, vy: 0 }],
    back: [{ x: 0, y: 0, vx: 0, vy: 0 }, { x: 0, y: 0, vx: 0, vy: 0 }],
    side: [{ x: 0, y: 0, vx: 0, vy: 0 }, { x: 0, y: 0, vx: 0, vy: 0 }],
  }
  p.lastHead = { x: 0, y: 0, roll: 0 }
  p.drive = { x: 0, y: 0, vx: 0, vy: 0, ax: 0, ay: 0, started: false }
  p.sway = { x: 0, vx: 0, px: 0, pvx: 0, ax: 0, started: false }
  p.body = { yaw: 0, roll: 0 }
  p.bust = { x: 0, y: 0, vx: 0, vy: 0, px: 0, py: 0 }
  p.fbm = { hs: 0, hv: 0, tilt: 0, tanTilt: 0, hem: 0, hemV: 0, breath: 0 }
  p.pv = { roll: NaN, cr: NaN, dp: NaN, mx: NaN, hs: NaN, tilt: NaN, aw: 0, cw: 1, sw: 0, aa: 0, ca: 1, sa: 0, x: 0, y: 0, dip: 0 }
  p.hxC = { ax: NaN, ay: NaN, az: NaN, t: NaN, n: NaN, ry: NaN, rp: NaN, rr: NaN, pe: NaN, cy: 1, sy: 0, cp: 1, sp: 0, cr: 1, sr: 0 }
  p.mouthFrame = 0
  p.mouthW = [1, 0, 0]
  p.mouthHeld = 1
  p.mouthAmp = 0
  p.mouthShape = ''
  p.vis = {}
  p.frameKind = ['closed', 'half', 'open']
  p.frameJaw = [0, 0, 0]
  p.talkLeft = 0
  p.time = 0
  p.physicsScale = 1
  p.bangsDepth = 0
  p.irisLid = true
  p.irisDrop = 0.3
  p.irisNasal = true
  p.irisNasalNarrow = 0.7
  p.blinkHandover = true
  p.nasal = {}
  p.lidCurve = true
  p.lidCurveActive = lidCurveActive
  p.lashSpring = new LashSpring()
  p.toggleStore = new ToggleStore()
  p.toggleStore.init(model.layers, model.toggles)
  p.setBrowStyle(browStyle)

  const A = model.anchors
  const buildMockLayer = (def: LayerDef) => {
    const pts: number[] = []
    const steps = 16
    const xs = Array.from({ length: steps + 1 }, (_, k) => def.x + (def.w * k) / steps)
    const ys = [def.y, def.y + def.h * 0.25, def.y + def.h * 0.5, def.y + def.h * 0.75, def.y + def.h]
    for (const y of ys) for (const x of xs) pts.push(x, y)
    const rest = new Float32Array(pts)
    const n = rest.length / 2
    const wHead = new Float32Array(n).fill(def.group === 'head' ? 1 : 0)
    const wBrow = new Float32Array(n)
    const browSide = new Int8Array(n).fill(-1)
    const browU = new Float32Array(n)
    const browCap = new Float32Array(n).fill(Infinity)
    if (def.id === 'brows' && A.brows && A.brow_lines) {
      for (let i = 0; i < n; i++) {
        const x = rest[2 * i], y = rest[2 * i + 1]
        A.brows.forEach((b, side) => {
          const line = A.brow_lines?.[side]
          if (!b || !line) return
          if (x >= b[0] - 12 && x <= b[2] + 12 && y >= b[1] - 12 && y <= b[3] + 12) {
            wBrow[i] = 1
            browSide[i] = side
            browCap[i] = line.cap ? line.cap[0] : Infinity
            const rawU = Math.min(1, Math.max(0, (x - b[0]) / Math.max(1e-3, b[2] - b[0])))
            browU[i] = (b[0] + b[2]) * 0.5 < A.head.cx ? 1 - rawU : rawU
          }
        })
      }
    }
    const pivY = lidCurveActive && (def.role === 'eye_L' || def.role === 'iris_L' || def.role === 'shine_L') && def.pivot
      ? new Float32Array(n).fill(def.pivot[1])
      : undefined
    return {
      def,
      tex: { id: def.id },
      frames: [],
      mask: def.mask ? { id: def.id + '_mask' } : undefined,
      browTex: def.brow_tex ? { id: def.id + '_browTex' } : undefined,
      rest,
      out: new Float32Array(rest.length),
      tri: new Uint32Array(0),
      wHead,
      wPhys1: new Float32Array(n),
      wPhys2: new Float32Array(n),
      wSway: new Float32Array(n),
      dep: new Float32Array(n).fill(def.depth),
      wBrow,
      browSide,
      browU,
      browCap,
      wFront: new Float32Array(n),
      wJaw: new Float32Array(n),
      stencilRef: 0,
      pivY,
      pivC: pivY ? def.pivot![1] : undefined,
      soft: 0,
      maskCh: -1,
    }
  }
  p.layers = model.layers.map(buildMockLayer)
  p.byId = new Map(p.layers.map((L: any) => [L.def.id, L]))
  const irisL = p.layers.find((L: any) => L.def.role === 'iris_L')
  for (const L of p.layers) if (L.def.role === 'shine_L') L.irisRef = irisL
  return p
}

test('format validates brow_style and tuning.lash_bounce cleanly', () => {
  const raw: any = {
    format: 'livliv-model', version: 4, name: 'ValidBrow', meta: { generator: { name: 'livemaker' } },
    canvas: [800, 800],
    tuning: { lash_bounce: 0.75 },
    brow_style: { over_bangs_alpha: 0.55, curve: [-0.3, 0.4, -0.2] },
    anchors: { head: { cx: 400, cy: 320, rx: 140, ry: 160 }, face: [260, 160, 540, 480], neck_y: 500, top_y: 80, bottom_y: 800, hair_root_y: 160 },
    layers: [{ id: 'face', texture: 'textures/face.png', x: 260, y: 160, w: 280, h: 320, group: 'head' }],
  }
  const m = readModel(raw)
  assert.equal(m.tuning?.lashBounce, 0.75)
  assert.deepEqual(m.brow_style, { over_bangs_alpha: 0.55, curve: [-0.3, 0.4, -0.2] })

  const badAlpha = structuredClone(raw); badAlpha.brow_style.over_bangs_alpha = 1.5
  assert.throws(() => readModel(badAlpha), /over_bangs_alpha/)
  const badCurve = structuredClone(raw); badCurve.brow_style.curve = [0, 2, 0]
  assert.throws(() => readModel(badCurve), /brow_style\.curve/)
})

test('Rest frame guarantees exact zero-diff (MAE = 0) across shine_, lashBounce, and brow_style defaults', () => {
  const m = makeEyeBrowModel(true)
  const p = makeDeformPuppet(m, { lidCurveActive: true, browStyle: null })
  p.update(0)
  for (const L of p.layers) {
    if (!p.shown(L)) continue
    let maxErr = 0
    for (let i = 0; i < L.rest.length; i++) maxErr = Math.max(maxErr, Math.abs(L.out[i] - L.rest[i]))
    assert.equal(maxErr, 0, `layer ${L.def.id} must have 0.0 Rest MAE`)
  }
  // Even after ticking 1 second at static open rest, lashBounce stays strictly 0
  for (let i = 0; i < 60; i++) p.update(1 / 60)
  const eyeL = p.byId.get('eye_L')
  let maxErr = 0
  for (let i = 0; i < eyeL.rest.length; i++) maxErr = Math.max(maxErr, Math.abs(eyeL.out[i] - eyeL.rest[i]))
  assert.equal(maxErr, 0, 'eye_L stays bit-for-bit identical at static open rest')
})

test('shine_ half-blink tracks sibling iris_ drop pixel-for-pixel instead of squashing off the iris', () => {
  const m = makeEyeBrowModel(true)
  const p = makeDeformPuppet(m)
  p.params.eyeLOpen = 0.5
  p.update(0)
  const irisL = p.byId.get('iris_L')
  const shineL = p.byId.get('shine_L')
  // For upper vertices (y <= pivot[1] = 396), both iris_L and shine_L must experience the exact same rigid vertical drop!
  const irisDropY = irisL.out[1] - irisL.rest[1]
  const shineDropY = shineL.out[1] - shineL.rest[1]
  assert.ok(irisDropY > 0.5, `expected positive iris drop on half-blink, got ${irisDropY}`)
  assert.ok(Math.abs(shineDropY - irisDropY) < 1e-5, `shine_L drop (${shineDropY}) must match iris_L drop (${irisDropY})`)
  assert.equal(shineL.soft, irisL.soft, 'shine_L inherits iris_L soft mask weight')
})

test('lashBounce springs at blink-open end on lidCurve models, settles to exact 0, and disables when lashBounce=0', () => {
  const m = makeEyeBrowModel(true)
  const p = makeDeformPuppet(m, { lidCurveActive: true })
  // Simulate a full blink: close -> hold -> open
  p.params.eyeLOpen = 0.0
  p.update(1 / 60)
  p.params.eyeLOpen = 0.45
  p.update(1 / 60)
  p.params.eyeLOpen = 0.95
  p.update(1 / 60)
  const peak1 = p.lashSpring.l
  p.params.eyeLOpen = 1.0
  p.update(1 / 60)
  const peak2 = Math.max(peak1, p.lashSpring.l)
  assert.ok(peak2 > 0.015 && peak2 <= 0.07, `expected bounded lash bounce peak, got ${peak2}`)

  // Upper eye vertex (y < pivot) shifts upward slightly; lower vertex (y > pivot) does not!
  const eyeL = p.byId.get('eye_L')
  const upperDy = eyeL.out[1] - eyeL.rest[1] // top row (y = 360 < 396)
  const lastIdx = eyeL.rest.length - 1
  const lowerDy = eyeL.out[lastIdx] - eyeL.rest[lastIdx] // bottom row (y = 420 > 396)
  assert.ok(upperDy < -0.3, `upper lash must lift slightly during rebound, got ${upperDy}`)
  assert.equal(lowerDy, 0, 'lower lash must stay anchored during upper-lash rebound')

  // Settles back to exact 0 within 0.5s
  for (let i = 0; i < 35; i++) p.update(1 / 60)
  assert.equal(p.lashSpring.l, 0, 'lash bounce settles back to exact 0')
  assert.equal(p.lashSpring.lv, 0, 'lash velocity settles back to exact 0')

  // tuning.lashBounce = 0 turns it completely off
  const pOff = makeDeformPuppet(m, { lidCurveActive: true })
  pOff.tuning.lashBounce = 0
  pOff.params.eyeLOpen = 0.0; pOff.update(1 / 60)
  pOff.params.eyeLOpen = 0.95; pOff.update(1 / 60)
  assert.equal(pOff.lashSpring.l, 0, 'lashBounce=0 keeps lash strictly at 0')
})

test('3-point curved brows deform inner/mid/outer distinctly, respect browCap, and no-op without brow_lines', () => {
  const m = makeEyeBrowModel(true)
  const p = makeDeformPuppet(m, { browStyle: { curve: [0.8, -0.5, 0.8] } })
  assert.equal(p.hasBrowLines, true)
  p.update(0)
  const brows = p.byId.get('brows')
  // Find vertices near left brow inner (x ~ 450, u ~ 0), mid (x ~ 410, u ~ 0.5), outer (x ~ 370, u ~ 1)
  const leftVerts: { u: number; dy: number }[] = []
  for (let i = 0; i < brows.browSide.length; i++) {
    if (brows.browSide[i] === 0) leftVerts.push({ u: brows.browU[i], dy: brows.out[2 * i + 1] - brows.rest[2 * i + 1] })
  }
  assert.ok(leftVerts.length > 0)
  const inner = leftVerts.find((v) => v.u < 0.25)
  const mid = leftVerts.find((v) => Math.abs(v.u - 0.5) < 0.2)
  assert.ok(inner && mid, 'expected inner and mid brow vertices')
  assert.ok(inner!.dy < 0, `positive inner curve should raise inner brow (dy < 0), got ${inner!.dy}`)
  assert.ok(mid!.dy > 0, `negative mid curve should dip mid brow (dy > 0), got ${mid!.dy}`)
  // Every displacement stays within browCap (14 px)
  for (const v of leftVerts) assert.ok(Math.abs(v.dy) <= 14.001, `brow displacement ${v.dy} exceeded cap 14`)

  // Model without brow_lines: graceful no-op, hasBrowLines === false
  const mOld = makeEyeBrowModel(false)
  const pOld = makeDeformPuppet(mOld, { browStyle: { curve: [0.8, -0.5, 0.8] } })
  assert.equal(pOld.hasBrowLines, false)
  pOld.update(0)
  const oldBrows = pOld.byId.get('brows')
  for (let i = 0; i < oldBrows.rest.length; i++) assert.equal(oldBrows.out[i], oldBrows.rest[i])
})

test('render() applies over_bangs_alpha on neutral brows, prevents double brows with brow_tex, and respects shine_ toggles', (t) => {
  const prevWin = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { devicePixelRatio: 1 } })
  t.after(() => { if (prevWin) Object.defineProperty(globalThis, 'window', prevWin); else Reflect.deleteProperty(globalThis, 'window') })
  const m = makeEyeBrowModel(true)
  const p = makeDeformPuppet(m, { browStyle: { over_bangs_alpha: 0.45 } })
  const drawn: { id: string; tex: any; alpha: number }[] = []
  p.canvas = { clientWidth: 200, clientHeight: 200, width: 200, height: 200 }
  p.maxDpr = 1
  p.size = [200, 200]
  p.background = [0, 0, 0, 0]
  p.zoom = 1; p.panY = 0
  p.view = { x: 0, y: 0, s: 1 }
  p.move = { x: 0, y: 0, s: 1 }
  p.cutBottom = false; p.fit = 'frame'; p.focusHead = false; p.cold = false; p.prewarm = false
  p.gl = {
    viewport() {}, clearColor() {}, clearStencil() {}, clear() {}, useProgram() {},
    enable() {}, disable() {}, blendFunc() {}, activeTexture() {}, uniform1i() {},
    uniform4f() {}, uniform1f() {}, stencilFunc() {}, stencilOp() {}, colorMask() {},
    bindVertexArray() {},
    BLEND: 1, ONE: 1, ONE_MINUS_SRC_ALPHA: 2, TEXTURE0: 3, COLOR_BUFFER_BIT: 4, STENCIL_BUFFER_BIT: 8,
    STENCIL_TEST: 16, ALWAYS: 32, KEEP: 64, REPLACE: 128, EQUAL: 256,
  }
  p.drawMasks = () => {}
  p.drawLayer = (L: any, tex: any, alpha: number) => { drawn.push({ id: L.def.id, tex, alpha }) }

  // 1) Neutral state: brows draws at over_bangs_alpha = 0.45, shine_L at 1.0, star shine hidden
  p.update(0)
  p.render()
  const browsDraw = drawn.find((d) => d.id === 'brows')
  assert.ok(browsDraw && Math.abs(browsDraw.alpha - 0.45) < 1e-6, `expected neutral brows alpha 0.45, got ${browsDraw?.alpha}`)
  assert.ok(drawn.some((d) => d.id === 'shine_L' && d.alpha === 1), 'original shine_L drawn by default')
  assert.ok(!drawn.some((d) => d.id === 'c_eye_shine_star_L'), 'star shine hidden by default')

  // 2) Active angry expression (has brow_tex, NO brows:"redrawn"): neutral brows must fade out (0 double brows!), brow_tex draws at 1.0
  drawn.length = 0
  p.expr.angry = 1
  p.render()
  assert.ok(!drawn.some((d) => d.id === 'brows'), 'neutral brows must be hidden when expr has brow_tex (no double brows)')
  assert.ok(drawn.some((d) => d.id === 'expr_angry' && d.tex?.id === 'expr_angry_browTex' && d.alpha === 1), 'expr brow_tex drawn at full alpha 1.0')

  // 3) Toggle eye_shine_star ON: original shine_L hides completely (0 double shine!), star shine draws at 1.0
  drawn.length = 0
  p.expr.angry = 0
  p.setToggle('eye_shine_star', true)
  p.toggleStore.step(0.25)
  p.render()
  assert.ok(!drawn.some((d) => d.id === 'shine_L'), 'original shine_L must be hidden when replacement star shine is ON')
  assert.ok(drawn.some((d) => d.id === 'c_eye_shine_star_L' && d.alpha === 1), 'replacement star shine must draw at full alpha 1.0')
})

test('pure facial helpers: sanitizeBrowStyle, browCurveDelta, and LashSpring stay zero at rest', () => {
  assert.equal(sanitizeBrowStyle({ over_bangs_alpha: 1, curve: [0, 0, 0] }), null)
  assert.deepEqual(sanitizeBrowStyle({ over_bangs_alpha: 0.4, curve: [2, -3, 0.5] }), { over_bangs_alpha: 0.4, curve: [1, -1, 0.5] })
  assert.equal(browCurveDelta(0, [0, 0, 0], 10, 10), 0)
  assert.ok(browCurveDelta(0, [1, 0, 0], 10, 10) > 9.9)
  assert.ok(browCurveDelta(0.5, [0, -1, 0], 10, 10) < -9.9)
  const sp = new LashSpring()
  sp.trigger(1 / 60, 0, 0, true, 1, 1)
  sp.trigger(1 / 60, 0.95, 0.95, true, 1, 1)
  sp.step(1 / 60)
  assert.ok(sp.l > 0 && sp.r > 0)
  sp.reset(1, 1)
  assert.equal(sp.l, 0)
  assert.equal(sp.r, 0)
})
