// Pure deterministic biomechanics, framing math, and 3-zone mesh construction for 2D anime hands.
// Zero DOM / WebGL / MediaPipe dependencies so every invariant is unit-testable in Node.
import type { View } from '../base'
import type { ModelDef } from '../runtime/puppet'
import type { CharacterHandMetrics, HandPackKind, HandSide } from './types'

/** Mesh grid dimensions (Hand | 1:1 Rigid Cuff | Arc-Length Bézier Forearm). */
export const HAND_GRID_COLS = 8
export const HAND_ROWS_HAND = 7
export const HAND_ROWS_CUFF = 5
export const HAND_ROWS_ARM = 14
export const HAND_GRID_ROWS = HAND_ROWS_HAND + HAND_ROWS_CUFF + HAND_ROWS_ARM
export const HAND_VERTEX_COUNT = (HAND_GRID_ROWS + 1) * (HAND_GRID_COLS + 1)

/** Near-critically damped wrist tendon spring constants (ζ = c / (2 * sqrt(k)) ≈ 0.92).
 *  Firm and responsive with zero rubbery/jelly wobble. */
export const WRIST_SPRING_K = 140
export const WRIST_SPRING_C = 21.8

/** Asymmetric anatomical coronal wrist deviation soft-limits (radians):
 *  - Radial (toward thumb): ~11° (0.19 rad)
 *  - Ulnar (toward pinky): ~17° (0.29 rad) */
export const WRIST_MAX_RADIAL = 0.19
export const WRIST_MAX_ULNAR = 0.29

/** Close-up framing gate smoothstep thresholds for `'bottom_arm'` packs. */
export const CLOSEUP_GATE_MIN_ZOOM = 1.32
export const CLOSEUP_GATE_SPAN = 0.16 // fully open by zoom >= 1.48 (~50% at 1.40)

export const DEFAULT_CHAR_METRICS: CharacterHandMetrics = {
  modelAspect: 1024 / 1536,
  faceHFrac: 0.215,
  headCxFrac: 0.5,
  headCyFrac: 0.25,
  headRxFrac: 0.175,
  headRyFrac: 0.13,
  neckYFrac: 0.36,
  topYFrac: 0.02,
}

/** Extract normalized anatomical proportions from a LivLiv `ModelDef`. */
export function extractCharacterMetrics(model: Pick<ModelDef, 'canvas' | 'anchors'> | null | undefined): CharacterHandMetrics {
  if (!model?.canvas || !model.anchors) return { ...DEFAULT_CHAR_METRICS }
  const [mw, mh] = model.canvas
  if (!(mw > 0 && mh > 0)) return { ...DEFAULT_CHAR_METRICS }
  const A = model.anchors
  const faceH = A.face ? Math.max(80, A.face[3] - A.face[1]) : mh * 0.215
  const hd = A.head || { cx: mw * 0.5, cy: mh * 0.25, rx: mw * 0.17, ry: mh * 0.13 }
  return {
    modelAspect: mw / mh,
    faceHFrac: faceH / mh,
    headCxFrac: hd.cx / mw,
    headCyFrac: hd.cy / mh,
    headRxFrac: hd.rx / mw,
    headRyFrac: hd.ry / mh,
    neckYFrac: (A.neck_y ?? (hd.cy + hd.ry)) / mh,
    topYFrac: (A.top_y ?? 0) / mh,
  }
}

/** Compute ideal Close-Up Bust framing `{ x, y, zoom, head }` so head-top -> upper-mid-chest fills
 *  the viewport and original hanging lower arms stay cleanly cropped below the bottom border. */
export function computeCloseupView(metrics: CharacterHandMetrics): View {
  const topFrac = Math.max(0, metrics.topYFrac - metrics.headRyFrac * 0.18)
  const botFrac = Math.min(0.62, Math.max(0.50, metrics.neckYFrac + metrics.headRyFrac * 1.48))
  const span = Math.max(0.45, botFrac - topFrac)
  const zoom = Math.min(1.95, Math.max(1.52, 1.0 / span))
  // Map topFrac near top NDC (+0.96): ndc(top) = zoom * (1 - 2 * topFrac) + 2 * y = 0.96
  const y = (0.96 - zoom * (1 - 2 * topFrac)) / 2
  return {
    x: 0,
    y: Number(y.toFixed(3)),
    zoom: Number(zoom.toFixed(3)),
    head: false,
  }
}

/** Compute visibility gate `0..1` for the current camera zoom and pack kind.
 *  - `'floating'` packs (e.g. cute cat paw presets) are always allowed (`1.0`).
 *  - `'bottom_arm'` character-sleeve packs require close-up framing (`zoom >= 1.32..1.48`) when `gateEnabled` is true. */
export function closeupGateTarget(zoom: number, gateEnabled: boolean, packKind: HandPackKind): number {
  if (!gateEnabled || packKind === 'floating') return 1.0
  const t = Math.max(0, Math.min(1, (zoom - CLOSEUP_GATE_MIN_ZOOM) / CLOSEUP_GATE_SPAN))
  return t * t * (3 - 2 * t)
}

export interface SpringScalar {
  value: number
  velocity: number
}

/** Advance a near-critically damped wrist roll spring by `dt` seconds (clamped for stability). */
export function stepWristSpring(state: SpringScalar, target: number, dt: number): number {
  const h = Math.max(0, Math.min(0.05, dt))
  if (h === 0) return state.value
  const acc = WRIST_SPRING_K * (target - state.value) - WRIST_SPRING_C * state.velocity
  state.velocity += acc * h
  state.value += state.velocity * h
  return state.value
}

export interface ForearmSolveParams {
  side: HandSide
  mode: HandPackKind
  wx: number
  wy: number
  canvasW: number
  canvasH: number
  charLeft: number
  drawW: number
  drawH: number
  zoomFactor: number
  elbowXFrac: [number, number]
  desiredRoll: number
}

export interface ForearmSolveResult {
  elbowX: number
  elbowY: number
  aimAngle: number
  relRoll: number
  handAngle: number
  cuffAngle: number
}

/** Solve forearm-led elbow coupling and asymmetric biomechanical wrist soft-stops.
 *  ~75% of a wave/tilt rotates the whole forearm from the off-screen elbow; the wrist only
 *  deviates within anatomical radial (~11°) / ulnar (~17°) `tanh` bounds. */
export function solveForearmAndWrist(p: ForearmSolveParams): ForearmSolveResult {
  const isLeft = p.side === 'left'
  const [elL, elR] = p.elbowXFrac
  const zSpread = Math.min(1, Math.max(0, (p.zoomFactor - 1.0) / 0.6))
  const effElL = elL * (1 - zSpread) + 0.04 * zSpread
  const effElR = elR * (1 - zSpread) + 0.96 * zSpread

  const elbowY = p.canvasH + p.drawH * (0.08 + 0.04 * zSpread)
  const approxArmLen = Math.max(120, elbowY - p.wy)
  const baseElbowX = isLeft ? (p.charLeft + p.drawW * effElL) : (p.charLeft + p.drawW * effElR)

  // Dynamic forearm-led shift: tilting the hand shifts the off-screen elbow slightly so the entire forearm rotates cohesively
  const rollShift = -Math.sin(Math.max(-0.55, Math.min(0.55, p.desiredRoll))) * approxArmLen * 0.42
  const elbowX = baseElbowX + (p.wx - baseElbowX) * 0.22 + rollShift

  const aimAngle = Math.atan2(p.wx - elbowX, elbowY - p.wy)
  const rawDelta = p.desiredRoll - aimAngle

  // On RIGHT hand (palm forward, thumb on LEFT): negative delta = radial (<= ~11°), positive = ulnar (<= ~17°).
  // Mirrored cleanly for LEFT hand.
  const maxNeg = isLeft ? WRIST_MAX_ULNAR : WRIST_MAX_RADIAL
  const maxPos = isLeft ? WRIST_MAX_RADIAL : WRIST_MAX_ULNAR
  const relRoll = rawDelta >= 0
    ? maxPos * Math.tanh((rawDelta * 0.55) / maxPos)
    : -maxNeg * Math.tanh((-rawDelta * 0.55) / maxNeg)

  const handAngle = p.mode === 'bottom_arm'
    ? (aimAngle + relRoll)
    : Math.max(-0.44, Math.min(0.44, p.desiredRoll))
  const cuffAngle = aimAngle + relRoll * 0.22

  return { elbowX, elbowY, aimAngle, relRoll, handAngle, cuffAngle }
}

export interface HandMeshParams {
  side: HandSide
  mode: HandPackKind
  isBareArm: boolean
  wx: number
  wy: number
  dpr: number
  poseW: number
  poseH: number
  wristPx: [number, number]
  cuffEndY: number
  scale: number
  openSquashX: number
  openSquashY: number
  yawForeshorten: number
  solved: ForearmSolveResult
}

/** Populate `posOut` (screen px) and `uvOut` (0..1) for the 3-zone grid mesh:
 *  Zone 1 (Hand): 3-row smooth wrist bend in bottom 18% of palm (zero sharp crease).
 *  Zone 2 (Cuff): 1:1 rigid aspect cuff (buckles/trim never stretch vertically).
 *  Zone 3 (Forearm): true arc-length unrolled quadratic Bézier shaft toward off-screen elbow. */
export function buildHandMesh(p: HandMeshParams, posOut: Float32Array, uvOut: Float32Array): void {
  const isLeft = p.side === 'left'
  const mirrorSign = isLeft ? -1 : 1
  const ux0 = p.wristPx[0] / p.poseW
  const uvWrist = p.wristPx[1] / p.poseH
  const uvCuffEnd = Math.min(0.88, Math.max(uvWrist + 0.02, p.cuffEndY / p.poseH))
  const pxPerU = p.poseW * p.scale
  const pxPerV = p.poseH * p.scale
  const { handAngle, cuffAngle, elbowX, elbowY } = p.solved

  const cC = Math.cos(cuffAngle), sC = Math.sin(cuffAngle)
  const cuffLenPx = (uvCuffEnd - uvWrist) * pxPerV
  const cuffEndX = p.wx - cuffLenPx * sC
  const cuffEndY = p.wy + cuffLenPx * cC

  const safeElbowY = Math.max(elbowY, cuffEndY + 75)
  const midX = (cuffEndX + elbowX) * 0.5
  const midY = (cuffEndY + safeElbowY) * 0.5
  const bowSign = isLeft ? -1 : 1
  const shaftSpan = Math.hypot(elbowX - cuffEndX, safeElbowY - cuffEndY)
  const cpx = midX + bowSign * Math.min(28 * p.dpr, shaftSpan * 0.06)
  const cpy = midY + shaftSpan * 0.05

  // Precompute cumulative arc length along the Bézier forearm shaft so UVs unroll at 1:1 scale
  const shaftPts: { px: number; py: number; rightX: number; rightY: number; s: number; t: number }[] = []
  let cumLen = 0
  for (let i = 0; i <= HAND_ROWS_ARM; i++) {
    const t = i / HAND_ROWS_ARM
    const omt = 1 - t
    const px = omt * omt * cuffEndX + 2 * omt * t * cpx + t * t * elbowX
    const py = omt * omt * cuffEndY + 2 * omt * t * cpy + t * t * safeElbowY
    let tx = 2 * omt * (cpx - cuffEndX) + 2 * t * (elbowX - cpx)
    let ty = 2 * omt * (cpy - cuffEndY) + 2 * t * (safeElbowY - cpy)
    const tl = Math.max(1e-4, Math.hypot(tx, ty))
    tx /= tl; ty /= tl
    if (i > 0) cumLen += Math.hypot(px - shaftPts[i - 1].px, py - shaftPts[i - 1].py)
    shaftPts.push({ px, py, rightX: ty, rightY: -tx, s: cumLen, t })
  }

  const availV = Math.max(0.05, 0.992 - uvCuffEnd)
  const naturalShaftPx = availV * pxPerV
  const uvPerPx = cumLen <= naturalShaftPx ? (1.0 / pxPerV) : (availV / Math.max(1, cumLen))

  let vi = 0
  for (let r = 0; r <= HAND_GRID_ROWS; r++) {
    let v: number, cx: number, cy: number, rightX: number, rightY: number, widthScale = 1.0

    if (r <= HAND_ROWS_HAND) {
      v = (r / HAND_ROWS_HAND) * uvWrist
      const nearWrist = Math.max(0, Math.min(1, (v - uvWrist * 0.82) / Math.max(0.01, uvWrist * 0.18)))
      const rowAng = p.mode === 'floating'
        ? handAngle
        : handAngle + (cuffAngle - handAngle) * (nearWrist * nearWrist * 0.35)
      const cr = Math.cos(rowAng), sr = Math.sin(rowAng)
      const localY = (v - uvWrist) * pxPerV * p.openSquashY
      cx = p.wx - localY * sr
      cy = p.wy + localY * cr
      rightX = cr; rightY = sr
      widthScale = p.openSquashX * p.yawForeshorten
    } else if (r <= HAND_ROWS_HAND + HAND_ROWS_CUFF || p.mode === 'floating') {
      const frac = p.mode === 'floating'
        ? (r - HAND_ROWS_HAND) / (HAND_ROWS_CUFF + HAND_ROWS_ARM)
        : (r - HAND_ROWS_HAND) / HAND_ROWS_CUFF
      v = p.mode === 'floating'
        ? uvWrist + frac * (1.0 - uvWrist)
        : uvWrist + frac * (uvCuffEnd - uvWrist)
      const sFrac = frac * frac * (3 - 2 * frac)
      const blendAng = p.mode === 'floating'
        ? handAngle
        : handAngle + (cuffAngle - handAngle) * (0.35 + 0.65 * sFrac)
      const cb = Math.cos(blendAng), sb = Math.sin(blendAng)
      const localY = (v - uvWrist) * pxPerV
      cx = p.wx - localY * sb
      cy = p.wy + localY * cb
      rightX = cb; rightY = sb
      widthScale = p.yawForeshorten
    } else {
      const si = r - HAND_ROWS_HAND - HAND_ROWS_CUFF
      const pt = shaftPts[si]
      v = Math.min(0.995, uvCuffEnd + pt.s * uvPerPx)
      cx = pt.px; cy = pt.py
      rightX = pt.rightX; rightY = pt.rightY
      const flare = p.isBareArm ? 0.0 : 0.09
      widthScale = p.yawForeshorten * (1.0 + flare * pt.t)
    }

    for (let c = 0; c <= HAND_GRID_COLS; c++) {
      const u = c / HAND_GRID_COLS
      const localX = (u - ux0) * pxPerU * mirrorSign * widthScale
      posOut[vi] = cx + localX * rightX
      posOut[vi + 1] = cy + localX * rightY
      uvOut[vi] = u
      uvOut[vi + 1] = v
      vi += 2
    }
  }
}

/** Build static triangle index buffer for the hand grid mesh. */
export function buildHandMeshIndices(): Uint16Array {
  const idx: number[] = []
  const stride = HAND_GRID_COLS + 1
  for (let r = 0; r < HAND_GRID_ROWS; r++) {
    for (let c = 0; c < HAND_GRID_COLS; c++) {
      const a = r * stride + c
      const b = a + 1
      const d = a + stride
      const e = d + 1
      idx.push(a, d, b, b, d, e)
    }
  }
  return new Uint16Array(idx)
}
