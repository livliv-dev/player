// Pure unit tests for `@livliv-dev/player/hands` — manifest validation, close-up framing gate,
// biomechanical forearm-led asymmetric wrist limits, 3-zone mesh invariants, landmark classifier,
// procedural actions, and post-render overlay seam.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { addOverlay, clearOverlays, drawOverlays, type OverlayFrame } from '../src/overlay'
import {
  HAND_GRID_COLS,
  HAND_GRID_ROWS,
  HAND_ROWS_CUFF,
  HAND_ROWS_HAND,
  HAND_VERTEX_COUNT,
  WRIST_MAX_RADIAL,
  WRIST_MAX_ULNAR,
  buildHandMesh,
  buildHandMeshIndices,
  closeupGateTarget,
  computeCloseupView,
  extractCharacterMetrics,
  solveForearmAndWrist,
  stepWristSpring,
} from '../src/hands/biomechanics'
import { HandActionPlayer } from '../src/hands/actions'
import { HandStateFilter, classifyHandGesture, type Landmark3D } from '../src/hands/classifier'
import { readHandManifest } from '../src/hands/types'

/** Build a synthetic 21-landmark right hand centered at (wx, wy) with chosen extended fingers. */
function makeHandLandmarks(opts: {
  wx?: number
  wy?: number
  scale?: number
  index?: boolean
  middle?: boolean
  ring?: boolean
  pinky?: boolean
}): Landmark3D[] {
  const wx = opts.wx ?? 0.72
  const wy = opts.wy ?? 0.62
  const s = opts.scale ?? 0.14
  const lm: Landmark3D[] = Array.from({ length: 21 }, () => ({ x: wx, y: wy, z: 0 }))
  // Thumb (1..4) on left side of palm
  lm[1] = { x: wx - s * 0.25, y: wy - s * 0.20 }
  lm[2] = { x: wx - s * 0.45, y: wy - s * 0.42 }
  lm[3] = { x: wx - s * 0.58, y: wy - s * 0.62 }
  lm[4] = { x: wx - s * 0.70, y: wy - s * 0.78 }

  const placeFinger = (mcp: number, xOff: number, extended: boolean) => {
    lm[mcp] = { x: wx + xOff * s, y: wy - s * 0.95 }
    lm[mcp + 1] = { x: wx + xOff * s, y: wy - s * 1.30 }
    if (extended) {
      lm[mcp + 2] = { x: wx + xOff * s, y: wy - s * 1.65 }
      lm[mcp + 3] = { x: wx + xOff * s, y: wy - s * 1.98 }
    } else {
      lm[mcp + 2] = { x: wx + xOff * s, y: wy - s * 1.05 }
      lm[mcp + 3] = { x: wx + xOff * s, y: wy - s * 0.85 }
    }
  }
  placeFinger(5, -0.24, !!opts.index)
  placeFinger(9, -0.04, !!opts.middle)
  placeFinger(13, 0.16, !!opts.ring)
  placeFinger(17, 0.34, !!opts.pinky)
  return lm
}

describe('hands manifest validation', () => {
  it('normalizes valid bottom_arm and floating manifests', () => {
    const m = readHandManifest({
      version: 1,
      kind: 'floating',
      wrist: [256, 372],
      cuffEndY: 438,
      handH: 270,
      poses: {
        open: 'paw_open.webp',
        fist: { url: 'paw_fist.webp', handH: 270 },
        peace: './paw_peace.webp',
        point: '/paw_preset/paw_point.webp',
      },
    })
    assert.equal(m.kind, 'floating')
    assert.deepEqual(m.wrist, [256, 372])
    assert.equal(typeof m.poses.open === 'string' ? m.poses.open : m.poses.open.url, 'paw_open.webp')
  })

  it('rejects path traversal, javascript URLs, missing poses, and bad numbers', () => {
    const base = {
      version: 1,
      kind: 'bottom_arm',
      poses: { open: 'a.webp', fist: 'b.webp', peace: 'c.webp', point: 'd.webp' },
    }
    assert.throws(() => readHandManifest({ ...base, poses: { ...base.poses, open: '../secret.png' } }))
    assert.throws(() => readHandManifest({ ...base, poses: { ...base.poses, fist: 'javascript:alert(1)' } }))
    assert.throws(() => readHandManifest({ ...base, poses: { open: 'a.webp' } }))
    assert.throws(() => readHandManifest({ ...base, version: 2 }))
    assert.throws(() => readHandManifest({ ...base, handH: NaN }))
    assert.throws(() => readHandManifest({ ...base, elbowXFrac: [-2, 0.9] }))
  })
})

describe('close-up bust framing & gate', () => {
  it('computes bust close-up views that keep zoom in [1.52, 1.95] and head=false', () => {
    const metrics = extractCharacterMetrics({
      canvas: [1024, 1536],
      anchors: {
        head: { cx: 512, cy: 380, rx: 180, ry: 170 },
        face: [360, 240, 660, 560],
        neck_y: 550,
        top_y: 40,
        bottom_y: 1536,
        hair_root_y: 120,
      },
    })
    const view = computeCloseupView(metrics)
    assert.equal(view.head, false)
    assert.equal(view.x, 0)
    assert.ok(view.zoom >= 1.52 && view.zoom <= 1.95, `unexpected zoom ${view.zoom}`)
    assert.ok(view.y < 0, `expected negative y pan to pull bust up, got ${view.y}`)
  })

  it('hides bottom_arm hands in half-body view and reveals them smoothly in close-up; floating always visible', () => {
    assert.equal(closeupGateTarget(1.0, true, 'bottom_arm'), 0)
    assert.equal(closeupGateTarget(1.25, true, 'bottom_arm'), 0)
    const mid = closeupGateTarget(1.40, true, 'bottom_arm')
    assert.ok(mid > 0.45 && mid < 0.55, `expected ~0.5 at zoom=1.40, got ${mid}`)
    assert.equal(closeupGateTarget(1.55, true, 'bottom_arm'), 1)
    assert.equal(closeupGateTarget(1.0, false, 'bottom_arm'), 1)
    assert.equal(closeupGateTarget(1.0, true, 'floating'), 1)
  })
})

describe('biomechanical forearm-led asymmetric wrist & 3-zone mesh', () => {
  it('enforces asymmetric anatomical wrist soft-limits (radial <= ~11 deg, ulnar <= ~17 deg)', () => {
    const base = {
      mode: 'bottom_arm' as const,
      wx: 440,
      wy: 480,
      canvasW: 540,
      canvasH: 810,
      charLeft: 0,
      drawW: 540,
      drawH: 810,
      zoomFactor: 1.65,
      elbowXFrac: [0.05, 0.95] as [number, number],
    }
    // Right hand extreme inward (radial / thumb side) vs extreme outward (ulnar / pinky side)
    const rRadial = solveForearmAndWrist({ ...base, side: 'right', desiredRoll: -1.5 })
    const rUlnar = solveForearmAndWrist({ ...base, side: 'right', desiredRoll: 1.5 })
    assert.ok(Math.abs(rRadial.relRoll) <= WRIST_MAX_RADIAL + 1e-6, `right radial ${rRadial.relRoll} exceeded ${WRIST_MAX_RADIAL}`)
    assert.ok(Math.abs(rUlnar.relRoll) <= WRIST_MAX_ULNAR + 1e-6, `right ulnar ${rUlnar.relRoll} exceeded ${WRIST_MAX_ULNAR}`)
    assert.ok(Math.abs(rUlnar.relRoll) > Math.abs(rRadial.relRoll), 'ulnar deviation should exceed radial deviation')

    // Left hand mirrors asymmetry cleanly (positive = radial, negative = ulnar)
    const lRadial = solveForearmAndWrist({ ...base, wx: 100, side: 'left', desiredRoll: 1.5 })
    const lUlnar = solveForearmAndWrist({ ...base, wx: 100, side: 'left', desiredRoll: -1.5 })
    assert.ok(Math.abs(lRadial.relRoll) <= WRIST_MAX_RADIAL + 1e-6)
    assert.ok(Math.abs(lUlnar.relRoll) <= WRIST_MAX_ULNAR + 1e-6)
    assert.ok(Math.abs(lUlnar.relRoll) > Math.abs(lRadial.relRoll))
  })

  it('wrist spring is near-critically damped with minimal overshoot', () => {
    const s = { value: 0, velocity: 0 }
    let maxVal = 0
    for (let i = 0; i < 60; i++) {
      const v = stepWristSpring(s, 0.3, 1 / 60)
      if (v > maxVal) maxVal = v
    }
    assert.ok(Math.abs(s.value - 0.3) < 0.003, `expected convergence to 0.3, got ${s.value}`)
    assert.ok(maxVal < 0.306, `expected near-critical damping (<2% overshoot), peaked at ${maxVal}`)
  })

  it('builds a valid 3-zone mesh with 1:1 rigid cuff height regardless of raise height', () => {
    const pos = new Float32Array(HAND_VERTEX_COUNT * 2)
    const uv = new Float32Array(HAND_VERTEX_COUNT * 2)
    const idx = buildHandMeshIndices()
    assert.equal(idx.length, HAND_GRID_ROWS * HAND_GRID_COLS * 6)

    const measureCuff = (wy: number) => {
      const solved = solveForearmAndWrist({
        side: 'right',
        mode: 'bottom_arm',
        wx: 430,
        wy,
        canvasW: 540,
        canvasH: 810,
        charLeft: 0,
        drawW: 540,
        drawH: 810,
        zoomFactor: 1.65,
        elbowXFrac: [0.05, 0.95],
        desiredRoll: -0.25,
      })
      buildHandMesh({
        side: 'right',
        mode: 'bottom_arm',
        isBareArm: false,
        wx: 430,
        wy,
        dpr: 2,
        poseW: 512,
        poseH: 768,
        wristPx: [256, 304],
        cuffEndY: 380,
        scale: 0.75,
        openSquashX: 1,
        openSquashY: 1,
        yawForeshorten: 1,
        solved,
      }, pos, uv)
      for (let i = 0; i < pos.length; i++) assert.ok(Number.isFinite(pos[i]))
      const stride = HAND_GRID_COLS + 1
      const cMid = Math.floor(HAND_GRID_COLS / 2)
      const iStart = (HAND_ROWS_HAND * stride + cMid) * 2
      const iEnd = ((HAND_ROWS_HAND + HAND_ROWS_CUFF) * stride + cMid) * 2
      return Math.hypot(pos[iEnd] - pos[iStart], pos[iEnd + 1] - pos[iStart + 1])
    }

    const lowCuff = measureCuff(580)
    const highCuff = measureCuff(340)
    assert.ok(Math.abs(lowCuff - highCuff) < 1.5, `cuff stretched: low=${lowCuff} vs high=${highCuff}`)
  })
})

describe('4-pose landmark classifier & HandStateFilter', () => {
  it('classifies open, fist, peace, and point cleanly', () => {
    assert.equal(classifyHandGesture(makeHandLandmarks({ index: true, middle: true, ring: true, pinky: true })).gesture, 'open')
    assert.equal(classifyHandGesture(makeHandLandmarks({})).gesture, 'fist')
    assert.equal(classifyHandGesture(makeHandLandmarks({ index: true, middle: true })).gesture, 'peace')
    assert.equal(classifyHandGesture(makeHandLandmarks({ index: true })).gesture, 'point')
  })

  it('applies 3-frame gesture hysteresis and 1.1s face-occlusion guard', () => {
    const f = new HandStateFilter()
    f.mirror = true
    f.setFaceAnchor({ x: 0.5, y: 0.42, size: 0.24 })
    // Raw camera x=0.20 mirrors to screen-right (0.80)
    const openLm = makeHandLandmarks({ wx: 0.20, wy: 0.55, index: true, middle: true, ring: true, pinky: true })
    const peaceLm = makeHandLandmarks({ wx: 0.20, wy: 0.55, index: true, middle: true })

    f.ingest([openLm], ['Right'], 1.0)
    assert.equal(f.right.gesture, 'open')
    // Single-frame glitch must NOT flip gesture
    f.ingest([peaceLm], ['Right'], 1.06)
    assert.equal(f.right.gesture, 'open')
    // 3 consecutive frames switch cleanly
    f.ingest([peaceLm], ['Right'], 1.12)
    f.ingest([peaceLm], ['Right'], 1.18)
    assert.equal(f.right.gesture, 'peace')

    // Raising hand right over face triggers occlusion guard, then clears after 1.1s
    const overFace = makeHandLandmarks({ wx: 0.50, wy: 0.43, index: true, middle: true, ring: true, pinky: true })
    f.ingest([overFace], ['Right'], 2.0)
    assert.equal(f.occlusionActive, true)
    f.step(1 / 60, 2.5)
    assert.equal(f.occlusionActive, true)
    f.step(1 / 60, 3.2)
    assert.equal(f.occlusionActive, false)
  })
})

describe('procedural hand actions', () => {
  it('plays wave cleanly beside the cheek without emitting half-alpha smile, then returns to rest', () => {
    const act = new HandActionPlayer()
    act.trigger('wave', { duration: 1.0, side: 'right' })
    let sawActive = false
    let minWaveX = 1
    for (let i = 0; i < 60; i++) {
      const hint = act.step(1 / 60, 1.65)
      if (hint && hint.smile !== undefined) {
        assert.ok(hint.smile === 0 || hint.smile === 1, `unexpected half-alpha smile ${hint.smile}`)
      }
      if (act.right.active > 0.5) {
        sawActive = true
        if (act.right.x < minWaveX) minWaveX = act.right.x
      }
    }
    assert.ok(sawActive)
    assert.ok(minWaveX > 0.72, `wave drifted too close to nose/mouth: minX=${minWaveX}`)
    // Settle back down after duration ends
    for (let i = 0; i < 90; i++) act.step(1 / 60, 1.65)
    assert.ok(act.right.active < 0.02, `expected fade-out to rest, got ${act.right.active}`)
  })
})

describe('post-render overlay seam', () => {
  it('registers, invokes, detaches, and clears without mutating host object properties', () => {
    const host = { tag: 'player' }
    const calls: string[] = []
    const dummyFrame = { width: 100, height: 100 } as unknown as OverlayFrame

    const offA = addOverlay(host, () => calls.push('a'))
    addOverlay(host, () => calls.push('b'))
    assert.deepEqual(Object.keys(host), ['tag'])

    drawOverlays(host, dummyFrame)
    assert.deepEqual(calls, ['a', 'b'])

    offA()
    drawOverlays(host, dummyFrame)
    assert.deepEqual(calls, ['a', 'b', 'b'])

    clearOverlays(host)
    drawOverlays(host, dummyFrame)
    assert.deepEqual(calls, ['a', 'b', 'b'])
  })
})
