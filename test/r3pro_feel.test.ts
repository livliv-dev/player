import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readModel } from '../src/runtime/format'
import { defaultParams, defaultTuning } from '../src/runtime/params'
import { Puppet, defaultRig, type LayerDef, type ModelDef } from '../src/runtime/puppet'

function makeFeelModel(): ModelDef {
  return readModel({
    format: 'livliv-model',
    version: 4,
    name: 'R3ProFeel',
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
    },
    expressions: [],
    layers: [
      { id: 'face', texture: 'textures/face.png', x: 320, y: 220, w: 360, h: 380, group: 'head', depth: 0 },
      { id: 'eye_L', texture: 'textures/eye_L.png', mask: 'textures/eye_L_m.png', x: 380, y: 360, w: 60, h: 60, group: 'head', depth: 0.05, role: 'eye_L', pivot: [410, 396] },
      { id: 'iris_L', texture: 'textures/iris_L.png', x: 392, y: 368, w: 36, h: 42, group: 'head', depth: 0.05, role: 'iris_L', clip: 'eye_L', pivot: [410, 396], range: [14, 10] },
      { id: 'shine_L', texture: 'textures/shine_L.png', x: 396, y: 372, w: 20, h: 20, group: 'head', depth: 0.05, role: 'shine_L', clip: 'eye_L', pivot: [410, 396], range: [8.1, 5.8] },
      { id: 'front_hair', texture: 'textures/front_hair.png', x: 320, y: 180, w: 360, h: 260, group: 'hair_front', depth: 0.07 },
    ],
  })
}

function makeHeadless(model: ModelDef) {
  const p = Object.create(Puppet.prototype) as Puppet & Record<string, any>
  p.model = model
  p.params = defaultParams()
  p.tuning = defaultTuning()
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
  p.drive = { x: 0, y: 0, vx: 0, vy: 0, ax: 0, ay: 0, started: false }
  p.pv = { roll: NaN, cr: NaN, dp: NaN, mx: NaN, hs: NaN, tilt: NaN, aw: 0, cw: 1, sw: 0, aa: 0, ca: 1, sa: 0, x: 0, y: 0, dip: 0 }
  p.eyeJelly = 1
  p.bangsShadow = 1
  p.hairWave = 1
  p.resetPhysics()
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
  p.bangsDepth = 0.07
  p.irisLid = true
  p.irisDrop = 0.3
  p.irisNasal = false
  p.irisNasalNarrow = 0.7
  p.nasal = {}
  p.lidCurve = true
  p.cutBottom = false
  p.layers = model.layers.map((def: LayerDef) => {
    const rest = def.id === 'front_hair'
      ? new Float32Array([340, 360, 500, 360, 660, 360])
      : new Float32Array([def.x, def.y, def.x + def.w, def.y, def.x, def.y + def.h, def.x + def.w, def.y + def.h])
    const n = rest.length / 2
    const isHair = def.group === 'hair_front'
    return {
      def,
      rest,
      out: new Float32Array(rest.length),
      wHead: new Float32Array(n).fill(1),
      wPhys1: new Float32Array(n).fill(isHair ? 0.5 : 0),
      wPhys2: new Float32Array(n).fill(isHair ? 0.9 : 0),
      wFront: new Float32Array(n).fill(isHair ? 1.0 : 0),
      wSway: new Float32Array(n),
      dep: new Float32Array(n).fill(def.depth),
      wBrow: new Float32Array(n),
      browSide: new Int8Array(n).fill(-1),
      wJaw: new Float32Array(n),
      browCap: new Float32Array(n).fill(Infinity),
      stencilRef: 0,
      soft: 0,
      maskCh: -1,
      uploaded: false,
    }
  })
  p.byId = new Map(p.layers.map((L: any) => [L.def.id, L]))
  const irisL = p.byId.get('iris_L')
  p.byId.get('shine_L').irisRef = irisL
  return p
}

test('Eye Jelly springs excite on blink reopen and gaze dart, stay finite, and zero when physicsScale=0', () => {
  const p = makeHeadless(makeFeelModel())
  // Settle initial state with eyes closed
  p.params.eyeLOpen = 0
  p.update(1 / 60)
  // Snap eyes open + quick gaze dart right
  p.params.eyeLOpen = 1
  p.params.eyeBallX = 0.9
  let maxSq = 0, maxShX = 0, maxLo = 0
  for (let i = 0; i < 30; i++) {
    p.update(1 / 60)
    maxSq = Math.max(maxSq, Math.abs(p.jelly.L.sq))
    maxShX = Math.max(maxShX, Math.abs(p.jelly.L.sx))
    maxLo = Math.max(maxLo, p.jelly.L.lo)
    assert.ok(Number.isFinite(p.jelly.L.sq) && Number.isFinite(p.jelly.L.sx), 'jelly stays finite')
  }
  assert.ok(maxSq > 0.015, `iris Q-bounce squash should excite on reopen, got ${maxSq}`)
  assert.ok(maxShX > 0.5, `shine droplet spring should excite on dart, got ${maxShX}`)
  assert.ok(maxLo > 0.005, `eyelid reopen overshoot should excite, got ${maxLo}`)

  // Settle after 2s still
  for (let i = 0; i < 120; i++) p.update(1 / 60)
  assert.ok(Math.abs(p.jelly.L.sq) < 0.005, 'iris jelly settles back to rest')
  assert.ok(Math.abs(p.jelly.L.sx) < 0.2, 'shine jelly settles back to rest')

  // physicsScale = 0 strictly zeroes all Eye Jelly state
  p.physicsScale = 0
  p.update(1 / 60)
  assert.equal(p.jelly.L.sq, 0)
  assert.equal(p.jelly.L.sx, 0)
  assert.equal(p.jelly.L.lo, 0)
})

test('Multi-phase hair wave gives distinct center vs outer bang strand phase and zeroes when hairWave=0', () => {
  const p = makeHeadless(makeFeelModel())
  // Swing head right so front & frontLag diverge dynamically
  for (let i = 0; i < 20; i++) {
    p.params.angleX = Math.sin(i * 0.25) * 20
    p.update(1 / 60)
  }
  const fh = p.byId.get('front_hair')
  const dxLeft = fh.out[0] - fh.rest[0]
  const dxCenter = fh.out[2] - fh.rest[2]
  const dxRight = fh.out[4] - fh.rest[4]
  assert.ok(
    Math.abs(dxLeft - dxCenter) > 0.2 || Math.abs(dxRight - dxCenter) > 0.2,
    `outer bang strands should differ in phase from center bangs: L=${dxLeft.toFixed(2)} C=${dxCenter.toFixed(2)} R=${dxRight.toFixed(2)}`,
  )

  // hairWave = 0 disables companion lag cleanly
  p.hairWave = 0
  p.update(1 / 60)
  assert.equal(p.frontLag[0].x, 0)
  assert.equal(p.frontLag[1].x, 0)
})

test('Rapid double-blink shuts lid tight despite positive reopen overshoot, and undefined feel fields never produce NaN', () => {
  const p = makeHeadless(makeFeelModel())
  // Excite reopen overshoot, then immediately snap shut again (rapid double-blink)
  p.params.eyeLOpen = 0
  p.update(1 / 60)
  p.params.eyeLOpen = 1
  p.update(1 / 60)
  assert.ok(p.jelly.L.lo > 0, 'expected positive reopen overshoot')
  p.params.eyeLOpen = 0
  p.update(1 / 60)
  const eyeL = p.byId.get('eye_L')
  const py = eyeL.def.pivot[1]
  // At open=0, squash must be exact 0.12 (never cracked open by leftover jEye.lo)
  const expectedTopY = py + (eyeL.rest[1] - py) * 0.12
  assert.ok(Math.abs(eyeL.out[1] - expectedTopY) < 0.05, `closed eye cracked open: got ${eyeL.out[1]} vs ${expectedTopY}`)

  // Partial mock instance missing wave/jelly/shadow fields must default cleanly without NaN
  delete p.hairWave
  delete p.eyeJelly
  delete p.bangsShadow
  p.params.angleX = 18
  p.params.eyeLOpen = 1
  p.update(1 / 60)
  for (const L of p.layers) {
    for (let i = 0; i < L.out.length; i++) {
      assert.ok(Number.isFinite(L.out[i]), `non-finite vertex in ${L.def.id}[${i}]`)
    }
  }
})
