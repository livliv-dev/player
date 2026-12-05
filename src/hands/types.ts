import type { View } from '../base'
import type { Params } from '../runtime/params'
import type { ModelDef } from '../runtime/puppet'

/** Supported 2D hand gesture sprite poses. */
export type HandPoseId = 'open' | 'fist' | 'peace' | 'point'

/** Screen-side hand slot (mirrored by default to match face tracking). */
export type HandSide = 'left' | 'right'

/** Rendering style of a hand pack:
 *  - `'bottom_arm'`: character-matched hand + cuff + arc-length Bézier forearm anchored off the bottom border.
 *  - `'floating'`: standalone floating cute paw / glove preset (works cleanly at any zoom, half-body or close-up). */
export type HandPackKind = 'bottom_arm' | 'floating'

/** Built-in procedural hand action ids (usable without a webcam, e.g. for AI chat reactions). */
export type HandActionId = 'wave' | 'peace' | 'point' | 'cheer'

export const HAND_POSES: readonly HandPoseId[] = ['open', 'fist', 'peace', 'point']

/** Per-pose metadata inside a HandPackManifest (all coordinates in sprite pixels). */
export interface HandPoseSpec {
  /** Relative or absolute image URL (WebP / PNG with alpha). */
  url: string
  /** Wrist pivot `[x, y]` in sprite pixels (defaults to pack-level `wrist`). */
  wrist?: [number, number]
  /** Lower cuff boundary Y in sprite pixels (defaults to pack-level `cuffEndY`). */
  cuffEndY?: number
  /** Anatomical reference palm height in sprite pixels (defaults to pack-level `handH`). */
  handH?: number
}

/** Unified hand asset manifest shared by BOTH R3 Pro character packs (`bottom_arm`)
 *  and universal official floating presets (`floating`, e.g. Kawaii Cat Paw). */
export interface HandPackManifest {
  version: 1
  kind: HandPackKind
  /** Default wrist pivot `[x, y]` in sprite pixels. */
  wrist: [number, number]
  /** Default rigid cuff bottom Y in sprite pixels. */
  cuffEndY: number
  /** Reference palm height in sprite pixels (shared across all 4 poses so fists stay naturally compact). */
  handH: number
  /** Outer elbow horizontal anchor fractions `[left, right]` of character width (used in `'bottom_arm'`). */
  elbowXFrac?: [number, number]
  /** True for bare skin forearms (disables clothed sleeve flare). */
  isBareArm?: boolean
  /** 4 pose sprites (all authored as upright RIGHT hand, palm facing camera; left hand mirrors automatically). */
  poses: Record<HandPoseId, string | HandPoseSpec>
}

/** Accepted input to `setPack()`: a manifest URL (`hands.json`), an inline manifest object, or `'none'`. */
export type HandPackSource = string | URL | HandPackManifest | 'none'

/** Normalized pose state for a single hand in screen space (`x, y ∈ [0..1]`). */
export interface HandInput {
  /** Presence weight `0..1` (0 = hidden / resting below frame, 1 = fully shown). */
  active: number
  /** Wrist horizontal position in canvas fraction `0..1` (left -> right). */
  x: number
  /** Wrist vertical position in canvas fraction `0..1` (top -> bottom). */
  y: number
  /** Relative depth/size multiplier (default `1`). */
  scale?: number
  /** Desired palm roll in radians (positive = clockwise on screen). */
  roll?: number
  /** Continuous finger openness `0..1` (drives subtle palm squash/stretch on `'open'`). */
  openness?: number
  /** Active gesture sprite pose. */
  gesture?: HandPoseId
}

export interface HandsInput {
  left?: Partial<HandInput>
  right?: Partial<HandInput>
}

/** Minimal anatomical metrics extracted from a loaded LivLiv `ModelDef` (or provided in tests). */
export interface CharacterHandMetrics {
  modelAspect: number
  faceHFrac: number
  headCxFrac: number
  headCyFrac: number
  headRxFrac: number
  headRyFrac: number
  neckYFrac: number
  topYFrac: number
}

/** Options for `attachHands(player, options)`. */
export interface HandsOptions {
  /** Initial hand pack manifest or URL (optional; can be loaded later via `setPack()`). */
  pack?: HandPackSource
  /** Render arm style override (`'auto'` uses `pack.kind`). Default `'auto'`. */
  mode?: 'auto' | HandPackKind
  /** Only reveal `'bottom_arm'` hands when `player.view.zoom >= 1.40` (crops out original hanging arms to prevent
   *  the 3-arm uncanny effect). `'floating'` presets (like cat paws) ignore this gate. Default `true`. */
  closeupGate?: boolean
  /** Soft 9-tap anime ambient drop shadow behind hands. Default `true`. */
  shadow?: boolean
  /** Subtle torso sway micro-coupling (`bodyX`, `bodyZ`) while hands are raised. Default `true`. */
  torsoCoupling?: boolean
  /** Overall hand scale multiplier (`0.5..1.6`). Default `1.0`. */
  handSize?: number
}

/** Options for `hands.startTracking(options)`. */
export interface HandTrackingOptions {
  /** Reuse an existing playing webcam `<video>` element (e.g. `faceTracking.video`) to share one camera stream. */
  video?: HTMLVideoElement | null
  /** Camera device id when opening a dedicated camera stream (ignored if `video` is supplied). */
  deviceId?: string
  /** Mirror horizontally (default `true`, matching face tracking). */
  mirror?: boolean
  /** MediaPipe WASM folder URL. Default: jsDelivr `@mediapipe/tasks-vision@0.10.32/wasm` (or host self-hosted URL). */
  wasmUrl?: string
  /** `hand_landmarker.task` model URL. Default: Google MediaPipe model bucket (host self-hosted in production). */
  modelUrl?: string
  /** Optional getter returning the latest detected face anchor in normalized camera coordinates (`[0..1]`) so
   *  hands stay locked cleanly relative to the user's face and trigger the face-occlusion guard when raised over it. */
  getFaceAnchor?: () => { x: number; y: number; size: number } | null
  /** Pause/freeze hand jump when a hand briefly crosses the face (default `true`). */
  occlusionGuard?: boolean
  /** Active detection rate when hands are visible (default `15` Hz). */
  activeFps?: number
  /** Idle polling rate when no hands are in frame (default `7.5` Hz). */
  idleFps?: number
}

export interface HandActionOptions {
  /** Action duration in seconds (default varies by action, ~2.2–2.8 s). */
  duration?: number
  /** Which side performs single-hand actions (`'wave'`, `'peace'`, `'point'`). Default `'right'`. */
  side?: HandSide
}

/** Snapshot of current filtered hand state (read-only telemetry for HUDs / debugging). */
export interface HandSnapshot {
  readonly left: Readonly<Required<HandInput>>
  readonly right: Readonly<Required<HandInput>>
  readonly tracking: boolean
  readonly occlusionActive: boolean
  readonly gateVisibility: number
}

/** Public controller returned by `attachHands(player, options)`. */
export interface HandController {
  /** Load or swap the active hand pack (`'none'` hides hands cleanly). */
  setPack(source: HandPackSource, options?: { signal?: AbortSignal }): Promise<void>
  /** Push external hand state (mouse puppet, remote stream, custom tracker). Cleared when `null` is passed. */
  setState(input: HandsInput | null): void
  /** Play a built-in non-webcam gesture action (e.g. `'wave'`, `'peace'`, `'point'`, `'cheer'`). */
  trigger(action: HandActionId, options?: HandActionOptions): void
  /** Stop any currently playing procedural action. */
  stopAction(): void
  /** Compute the ideal close-up bust `View` for the currently loaded model (keeps hanging arms outside the frame). */
  closeupView(): View | null
  /** Start optional MediaPipe `HandLandmarker` webcam tracking (lazy-loaded on first call). */
  startTracking(options?: HandTrackingOptions): Promise<void>
  /** Stop webcam hand tracking (only stops the MediaPipe camera stream if opened by this controller). */
  stopTracking(): void
  /** Current live hand state & telemetry. */
  readonly snapshot: HandSnapshot
  /** Toggle close-up framing gate for `'bottom_arm'` packs. */
  closeupGate: boolean
  /** Toggle soft ambient shadow pass. */
  shadow: boolean
  /** Toggle torso micro-coupling. */
  torsoCoupling: boolean
  /** Overall hand scale multiplier (`0.5..1.6`). */
  handSize: number
  /** Active pack rendering kind, or `null` when no pack is loaded. */
  readonly packKind: HandPackKind | null
  /** Detach from player and release all WebGL2 resources, drivers, and camera tracks. */
  dispose(): void
}

/** Frame inputs passed to `HandSession.step()` by low-level `Puppet` hosts. */
export interface HandStepContext {
  /** Effective camera zoom factor (`puppet.zoom * puppet.view.s`). */
  zoom: number
  /** True while face tracking is actively driving head angles. */
  tracked?: boolean
}

/** Frame inputs passed to `HandSession.render()` right after `puppet.render()`. */
export interface HandRenderFrame {
  width: number
  height: number
  dpr: number
  time: number
  zoom: number
  model: ModelDef | null
}

/** Low-level host-driven hand session (used directly by hosts running `Puppet` without `Player`, and wrapped by `attachHands`). */
export interface HandSession extends HandController {
  /** Advance springs, webcam hand tracker, and procedural actions; returns additive pose offsets for the host frame. */
  step(dt: number, ctx: HandStepContext): Partial<Params> | null
  /** Draw hands directly into the shared WebGL2 context right after `puppet.render()`. */
  render(gl: WebGL2RenderingContext, frame: HandRenderFrame): void
}

const SAFE_URL = /^(?:https?:\/\/|\/|\.\/|[A-Za-z0-9_][A-Za-z0-9_./-]*\.(?:webp|png|jpg|jpeg)(?:\?[^#\s]*)?)/i
const BAD_PATH = /(?:^|\/)\.\.(?:\/|$)|[\u0000-\u001f\u007f]/

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

function checkPair(v: unknown, name: string): [number, number] {
  if (!Array.isArray(v) || v.length !== 2 || !isFiniteNum(v[0]) || !isFiniteNum(v[1])) {
    throw new Error(`LivLiv hands: ${name} must be a pair of finite numbers`)
  }
  return [v[0], v[1]]
}

function checkUrl(v: unknown, name: string): string {
  if (typeof v !== 'string' || !v.trim() || BAD_PATH.test(v) || /^javascript:/i.test(v.trim()) || !SAFE_URL.test(v.trim())) {
    throw new Error(`LivLiv hands: ${name} is not a safe image URL`)
  }
  return v.trim()
}

/** Strictly validate and normalize a `HandPackManifest` from untrusted JSON (`hands.json` or `model['x-hands']`). */
export function readHandManifest(raw: unknown): HandPackManifest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('LivLiv hands: manifest must be an object')
  }
  const m = raw as Record<string, unknown>
  const version = m.version ?? 1
  if (version !== 1) throw new Error(`LivLiv hands: unsupported manifest version ${String(version)}`)
  const kind: HandPackKind = m.kind === 'floating' ? 'floating' : m.kind === 'bottom_arm' || m.kind === undefined ? 'bottom_arm' : (() => {
    throw new Error(`LivLiv hands: unknown kind "${String(m.kind)}"`)
  })()
  const wrist = m.wrist !== undefined ? checkPair(m.wrist, 'wrist') : [256, 304] as [number, number]
  const cuffEndY = m.cuffEndY !== undefined ? (isFiniteNum(m.cuffEndY) ? m.cuffEndY : (() => { throw new Error('LivLiv hands: cuffEndY must be finite') })()) : wrist[1] + 64
  const handH = m.handH !== undefined ? (isFiniteNum(m.handH) && m.handH >= 32 && m.handH <= 4096 ? m.handH : (() => { throw new Error('LivLiv hands: handH out of range') })()) : 256
  let elbowXFrac: [number, number] | undefined
  if (m.elbowXFrac !== undefined) {
    const pair = checkPair(m.elbowXFrac, 'elbowXFrac')
    if (pair[0] < -0.5 || pair[0] > 1.5 || pair[1] < -0.5 || pair[1] > 1.5) {
      throw new Error('LivLiv hands: elbowXFrac out of range')
    }
    elbowXFrac = pair
  }
  const rawPoses = m.poses
  if (!rawPoses || typeof rawPoses !== 'object' || Array.isArray(rawPoses)) {
    throw new Error('LivLiv hands: poses must be an object')
  }
  const posesObj = rawPoses as Record<string, unknown>
  const poses = {} as Record<HandPoseId, HandPoseSpec>
  for (const id of HAND_POSES) {
    const entry = posesObj[id]
    if (typeof entry === 'string') {
      poses[id] = { url: checkUrl(entry, `poses.${id}`), wrist, cuffEndY, handH }
    } else if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const e = entry as Record<string, unknown>
      poses[id] = {
        url: checkUrl(e.url, `poses.${id}.url`),
        wrist: e.wrist !== undefined ? checkPair(e.wrist, `poses.${id}.wrist`) : wrist,
        cuffEndY: e.cuffEndY !== undefined ? (isFiniteNum(e.cuffEndY) ? e.cuffEndY : cuffEndY) : cuffEndY,
        handH: e.handH !== undefined && isFiniteNum(e.handH) && e.handH >= 32 ? e.handH : handH,
      }
    } else {
      throw new Error(`LivLiv hands: missing required pose "${id}"`)
    }
  }
  return {
    version: 1,
    kind,
    wrist,
    cuffEndY,
    handH,
    elbowXFrac,
    isBareArm: Boolean(m.isBareArm),
    poses,
  }
}
