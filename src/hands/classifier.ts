// Pure deterministic 21-landmark hand gesture classifier, face-anchored coordinate mapper,
// spatial-continuity L/R matcher, and face-occlusion guard. Zero DOM / MediaPipe dependencies.
import { stepWristSpring, type SpringScalar } from './biomechanics'
import type { HandInput, HandPoseId, HandSide } from './types'

export interface Landmark3D {
  x: number
  y: number
  z?: number
}

export interface FaceAnchor {
  x: number
  y: number
  size: number
}

export interface InternalHandState {
  active: number
  visible: boolean
  seenAt: number
  x: number
  y: number
  scale: number
  roll: number
  rollSpring: SpringScalar
  openness: number
  gesture: HandPoseId
  prevGesture: HandPoseId
  gestureBlend: number
  popTimer: number
  candGesture: HandPoseId
  candCount: number
  rawX: number
  rawY: number
}

export function createHandState(side: HandSide): InternalHandState {
  return {
    active: 0,
    visible: false,
    seenAt: -10,
    x: side === 'left' ? 0.22 : 0.78,
    y: 0.92,
    scale: 1.0,
    roll: 0,
    rollSpring: { value: 0, velocity: 0 },
    openness: 1.0,
    gesture: 'open',
    prevGesture: 'open',
    gestureBlend: 1.0,
    popTimer: 0,
    candGesture: 'open',
    candCount: 0,
    rawX: side === 'left' ? 0.22 : 0.78,
    rawY: 0.92,
  }
}

export function toPublicHandInput(s: InternalHandState): Required<HandInput> {
  return {
    active: s.active,
    x: s.x,
    y: s.y,
    scale: s.scale,
    roll: s.rollSpring.value,
    openness: s.openness,
    gesture: s.gesture,
  }
}

const dist2 = (a: Landmark3D, b: Landmark3D) => Math.hypot(a.x - b.x, a.y - b.y)

/** Pure geometric 4-pose classifier (`open` | `fist` | `peace` | `point`) + continuous `openness` from 21 landmarks. */
export function classifyHandGesture(lm: readonly Landmark3D[]): { gesture: HandPoseId; openness: number } {
  if (!lm || lm.length < 21) return { gesture: 'open', openness: 1.0 }
  const w = lm[0]
  const palmSize = Math.max(0.03, dist2(w, lm[9]))

  const fingerRatio = (tip: number, pip: number) => dist2(w, lm[tip]) / Math.max(0.01, dist2(w, lm[pip]))
  const rIdx = fingerRatio(8, 6)
  const rMid = fingerRatio(12, 10)
  const rRng = fingerRatio(16, 14)
  const rPnk = fingerRatio(20, 18)

  const idxExt = rIdx > 1.24
  const midExt = rMid > 1.24
  const rngExt = rRng > 1.22
  const pnkExt = rPnk > 1.20

  const idxCurl = rIdx < 1.06
  const midCurl = rMid < 1.08
  const rngCurl = rRng < 1.08
  const pnkCurl = rPnk < 1.08

  const avgTip = (dist2(w, lm[8]) + dist2(w, lm[12]) + dist2(w, lm[16]) + dist2(w, lm[20])) / (4 * palmSize)
  const openness = Math.max(0, Math.min(1, (avgTip - 0.85) / 1.05))

  if (idxCurl && midCurl && rngCurl && pnkCurl) return { gesture: 'fist', openness }
  if (idxExt && !midExt && rngCurl && pnkCurl) return { gesture: 'point', openness }
  if (idxExt && midExt && rngCurl && pnkCurl) return { gesture: 'peace', openness }
  if (idxExt && midExt && (rngExt || pnkExt)) return { gesture: 'open', openness }
  if (openness < 0.28) return { gesture: 'fist', openness }
  return { gesture: 'open', openness }
}

/** Stateful filter turning raw MediaPipe hand landmarks into smooth, jitter-free, face-anchored puppet hand state. */
export class HandStateFilter {
  readonly left = createHandState('left')
  readonly right = createHandState('right')
  occlusionActive = false

  /** Smooth vertical bias added when camera zooms into close-up bust framing (`0..0.19`). */
  yBias = 0
  /** Hold hand transition cleanly if a hand crosses in front of the user's face. */
  occlusionGuard = true
  /** Mirror X & roll for selfie webcam parity. */
  mirror = true

  private lastFace: FaceAnchor = { x: 0.5, y: 0.42, size: 0.24 }
  private occlusionUntil = 0

  /** Update the latest detected face anchor in raw camera coordinates (`0..1`). */
  setFaceAnchor(face: FaceAnchor | null): void {
    if (!face) return
    const fx = this.mirror ? (1 - face.x) : face.x
    this.lastFace.x += (fx - this.lastFace.x) * 0.25
    this.lastFace.y += (face.y - this.lastFace.y) * 0.25
    this.lastFace.size += (Math.max(0.08, face.size) - this.lastFace.size) * 0.25
  }

  /** Ingest one detection batch of 0..2 hands (raw camera landmarks in `[0..1]`) at timestamp `nowSec`. */
  ingest(
    hands: readonly (readonly Landmark3D[])[],
    handedness: readonly (string | undefined)[] | undefined,
    nowSec: number,
  ): void {
    interface Candidate {
      lm: readonly Landmark3D[]
      sx: number
      sy: number
      palmScale: number
      roll: number
      rawLabel: HandSide | null
      gesture: HandPoseId
      openness: number
      nearFace: boolean
    }
    const cands: Candidate[] = []
    const fSize = Math.max(0.11, this.lastFace.size)

    for (let i = 0; i < hands.length && i < 2; i++) {
      const lm = hands[i]
      if (!lm || lm.length < 21) continue
      const wx = this.mirror ? (1 - lm[0].x) : lm[0].x
      const wy = lm[0].y
      const mx = this.mirror ? (1 - lm[9].x) : lm[9].x
      const my = lm[9].y
      const palmPx = Math.max(0.03, Math.hypot(mx - wx, my - wy))

      // Face-anchored relative mapping so waving stays consistently framed regardless of webcam framing
      const relX = (wx - this.lastFace.x) / fSize
      const relY = (wy - this.lastFace.y) / fSize
      const sx = Math.max(0.06, Math.min(0.94, 0.5 + relX * 0.27))
      const sy = Math.max(0.24, Math.min(0.98, 0.43 + relY * 0.25 + this.yBias))
      const palmScale = Math.max(0.76, Math.min(1.24, (palmPx / fSize) * 1.48))

      const dx = mx - wx
      const dy = wy - my // upward = positive
      const roll = Math.max(-0.85, Math.min(0.85, Math.atan2(dx, Math.max(0.02, dy))))

      const labelRaw = (handedness?.[i] || '').toLowerCase()
      let rawLabel: HandSide | null = null
      if (labelRaw === 'left') rawLabel = this.mirror ? 'left' : 'right'
      else if (labelRaw === 'right') rawLabel = this.mirror ? 'right' : 'left'

      const { gesture, openness } = classifyHandGesture(lm)
      const nearFace = Math.hypot(wx - this.lastFace.x, wy - this.lastFace.y) < fSize * 0.72
      cands.push({ lm, sx, sy, palmScale, roll, rawLabel, gesture, openness, nearFace })
    }

    if (this.occlusionGuard && cands.some((c) => c.nearFace)) {
      this.occlusionUntil = nowSec + 1.1
    }
    this.occlusionActive = this.occlusionGuard && nowSec < this.occlusionUntil

    // Spatial-continuity L/R assignment (prevents handedness flicker from teleporting left<->right hands)
    const assigned: { left: Candidate | null; right: Candidate | null } = { left: null, right: null }
    if (cands.length === 1) {
      const c = cands[0]
      const lAlive = nowSec - this.left.seenAt < 0.45
      const rAlive = nowSec - this.right.seenAt < 0.45
      if (lAlive && !rAlive && Math.hypot(c.sx - this.left.rawX, c.sy - this.left.rawY) < 0.30) {
        assigned.left = c
      } else if (rAlive && !lAlive && Math.hypot(c.sx - this.right.rawX, c.sy - this.right.rawY) < 0.30) {
        assigned.right = c
      } else if (c.rawLabel) {
        assigned[c.rawLabel] = c
      } else {
        assigned[c.sx < 0.5 ? 'left' : 'right'] = c
      }
    } else if (cands.length >= 2) {
      const [a, b] = cands
      const costAB = Math.hypot(a.sx - this.left.rawX, a.sy - this.left.rawY) + Math.hypot(b.sx - this.right.rawX, b.sy - this.right.rawY)
      const costBA = Math.hypot(b.sx - this.left.rawX, b.sy - this.left.rawY) + Math.hypot(a.sx - this.right.rawX, a.sy - this.right.rawY)
      const anyAlive = (nowSec - this.left.seenAt < 0.45) || (nowSec - this.right.seenAt < 0.45)
      if (anyAlive) {
        assigned.left = costAB <= costBA ? a : b
        assigned.right = costAB <= costBA ? b : a
      } else if (a.sx <= b.sx) {
        assigned.left = a; assigned.right = b
      } else {
        assigned.left = b; assigned.right = a
      }
    }

    for (const side of ['left', 'right'] as const) {
      const dst = this[side]
      const c = assigned[side]
      if (!c) {
        dst.visible = false
        continue
      }
      dst.visible = true
      dst.seenAt = nowSec
      dst.rawX = c.sx
      dst.rawY = c.sy
      dst.scale += (c.palmScale - dst.scale) * 0.32
      dst.roll = c.roll
      dst.openness += (c.openness - dst.openness) * 0.4

      // 3-frame gesture hysteresis (eliminates single-frame open<->peace flicker)
      if (c.gesture === dst.candGesture) {
        dst.candCount++
        if (dst.candCount >= 3 && dst.gesture !== c.gesture) {
          dst.prevGesture = dst.gesture
          dst.gesture = c.gesture
          dst.gestureBlend = 0
          dst.popTimer = 0.14
        }
      } else {
        dst.candGesture = c.gesture
        dst.candCount = 1
      }
    }
  }

  /** Advance smooth position, presence fade, gesture blend, and wrist spring by `dt` seconds. */
  step(dt: number, nowSec: number): void {
    const h = Math.max(0, Math.min(0.05, dt))
    const kPos = Math.min(1, h * 15)
    for (const side of ['left', 'right'] as const) {
      const s = this[side]
      const alive = s.visible || (nowSec - s.seenAt < 0.30)
      const targetAct = alive ? 1 : 0
      const speed = targetAct > s.active ? 9.5 : 5.5
      s.active += (targetAct - s.active) * Math.min(1, h * speed)
      if (alive) {
        s.x += (s.rawX - s.x) * kPos
        s.y += (s.rawY - s.y) * kPos
      }
      stepWristSpring(s.rollSpring, s.roll, h)
      s.gestureBlend = Math.min(1, s.gestureBlend + h / 0.075)
      s.popTimer = Math.max(0, s.popTimer - h)
    }
    if (nowSec >= this.occlusionUntil) this.occlusionActive = false
  }

  /** Reset both hands to hidden rest immediately. */
  reset(): void {
    Object.assign(this.left, createHandState('left'))
    Object.assign(this.right, createHandState('right'))
    this.occlusionActive = false
    this.occlusionUntil = 0
  }
}
