// Procedural non-webcam hand actions (wave, peace, point, cheer) for AI chat / interactive triggers.
// Pure deterministic math — zero DOM dependencies.
import { stepWristSpring } from './biomechanics'
import { createHandState, type InternalHandState } from './classifier'
import type { Params } from '../runtime/params'
import type { HandActionId, HandActionOptions, HandPoseId, HandSide } from './types'

const DEFAULT_DURATIONS: Record<HandActionId, number> = {
  wave: 2.6,
  peace: 2.4,
  point: 2.2,
  cheer: 2.4,
}

function setPose(h: InternalHandState, pose: HandPoseId): void {
  if (h.gesture !== pose) {
    h.prevGesture = h.gesture
    h.gesture = pose
    h.gestureBlend = 0
    h.popTimer = 0.14
  }
}

export class HandActionPlayer {
  readonly left = createHandState('left')
  readonly right = createHandState('right')

  private kind: HandActionId | null = null
  private side: HandSide = 'right'
  private elapsed = 0
  private duration = 2.6

  get active(): boolean {
    return this.kind !== null || this.left.active > 0.005 || this.right.active > 0.005
  }

  trigger(action: HandActionId, options: HandActionOptions = {}): void {
    this.kind = action
    this.side = options.side === 'left' ? 'left' : 'right'
    this.elapsed = 0
    const d = options.duration
    this.duration = typeof d === 'number' && Number.isFinite(d) && d > 0.2 ? Math.min(30, d) : DEFAULT_DURATIONS[action]
  }

  stop(): void {
    this.kind = null
  }

  /** Advance procedural hands by `dt` seconds and return optional subtle head/expression offsets
   *  (never emits half-alpha `smile` so closed-eye expressions never ghost over open eyes). */
  step(dt: number, zoom: number): Partial<Params> | null {
    const h = Math.max(0, Math.min(0.05, dt))
    const isClose = Math.max(0, Math.min(1, (zoom - 1.0) / 0.65))
    const yShift = isClose * 0.21
    const L = this.left, R = this.right
    let headHint: Partial<Params> | null = null

    if (this.kind) {
      this.elapsed += h
      if (this.elapsed >= this.duration) {
        this.kind = null
      }
    }

    const fade = this.kind
      ? Math.min(1, this.elapsed / 0.22, Math.max(0, (this.duration - this.elapsed) / 0.30))
      : 0

    if (this.kind === 'wave') {
      const t = this.elapsed
      const act = this.side === 'left' ? L : R
      const idle = this.side === 'left' ? R : L
      const sign = this.side === 'left' ? -1 : 1
      idle.active += (0 - idle.active) * Math.min(1, h * 7)
      act.active += (fade - act.active) * Math.min(1, h * 10)
      setPose(act, 'open')

      // Elbow-pivoted constant-radius arc beside the cheek (never covers nose/mouth!)
      const pivotX = this.side === 'left' ? 0.09 : 0.91
      const pivotY = 1.06 + yShift * 0.15
      const armR = 0.44 - isClose * 0.14
      const forearmAng = sign * (-0.22 + Math.sin(t * 4.4) * 0.13)
      act.x = pivotX + Math.sin(forearmAng) * armR
      act.y = pivotY - Math.cos(forearmAng) * armR * 1.18
      act.scale = 1.02 + Math.sin(t * 2.2) * 0.015
      act.roll = forearmAng + sign * Math.sin(t * 4.4 - 0.32) * 0.10
      act.openness = 0.96
      headHint = { angleZ: Math.sin(t * 2.2) * 3.4 * fade, browLY: 0.16 * fade, browRY: 0.16 * fade }
    } else if (this.kind === 'peace') {
      const t = this.elapsed
      const act = this.side === 'left' ? L : R
      const idle = this.side === 'left' ? R : L
      const sign = this.side === 'left' ? -1 : 1
      idle.active += (0 - idle.active) * Math.min(1, h * 7)
      act.active += (fade - act.active) * Math.min(1, h * 10)
      setPose(act, 'peace')
      act.x = (this.side === 'left' ? 0.25 : 0.75) + Math.sin(t * 2.2) * 0.012
      act.y = 0.56 + yShift + Math.cos(t * 2.6) * 0.012
      act.scale = 1.04
      act.roll = sign * (-0.16 + Math.sin(t * 2.4) * 0.04)
      act.openness = 0.5
      headHint = { angleZ: -5.5 * sign * fade, angleX: 3.5 * sign * fade }
    } else if (this.kind === 'point') {
      const t = this.elapsed
      const act = this.side === 'left' ? L : R
      const idle = this.side === 'left' ? R : L
      const sign = this.side === 'left' ? -1 : 1
      idle.active += (0 - idle.active) * Math.min(1, h * 7)
      act.active += (fade - act.active) * Math.min(1, h * 10)
      setPose(act, 'point')
      act.x = this.side === 'left' ? 0.24 : 0.76
      act.y = 0.59 + yShift + Math.sin(t * 4.2) * 0.016
      act.scale = 1.03
      act.roll = sign * (-0.10 + Math.sin(t * 4.2) * 0.05)
      act.openness = 0.3
      headHint = { browLY: 0.30 * fade, browRY: 0.30 * fade, angleY: 3.5 * fade }
    } else if (this.kind === 'cheer') {
      const t = this.elapsed
      L.active += (fade - L.active) * Math.min(1, h * 10)
      R.active += (fade - R.active) * Math.min(1, h * 10)
      setPose(L, 'fist')
      setPose(R, 'fist')
      const pump = Math.sin(t * 6.8)
      L.x = 0.22 - pump * 0.012; L.y = 0.66 + yShift - Math.abs(pump) * 0.036; L.scale = 1.02; L.roll = 0.20 + pump * 0.06
      R.x = 0.78 + pump * 0.012; R.y = 0.66 + yShift - Math.abs(pump) * 0.036; R.scale = 1.02; R.roll = -0.20 - pump * 0.06
      L.openness = R.openness = 0.05
      headHint = { angleY: Math.abs(pump) * 3.8 * fade }
    } else {
      L.active += (0 - L.active) * Math.min(1, h * 6)
      R.active += (0 - R.active) * Math.min(1, h * 6)
    }

    for (const st of [L, R]) {
      stepWristSpring(st.rollSpring, st.roll, h)
      st.gestureBlend = Math.min(1, st.gestureBlend + h / 0.075)
      st.popTimer = Math.max(0, st.popTimer - h)
    }
    return headHint
  }
}
