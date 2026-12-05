// @livliv-dev/player/hands: standalone, opt-in 2D Live2D-style hand overlay & webcam hand tracking.
//
// Zero bytes in the core `@livliv-dev/player` bundle unless imported. Draws directly into the
// Player's shared WebGL2 context (before the watermark pass) via the internal post-render seam so
// OBS capture, screenshots and video exports include hands natively with zero dual-canvas lag.
import type { Driver, Frame, View } from './base'
import type { Player } from './index'
import { addOverlay, type OverlayFrame } from './overlay'
import type { Params } from './runtime/params'
import type { ModelDef } from './runtime/puppet'
import { HandActionPlayer } from './hands/actions'
import {
  closeupGateTarget,
  computeCloseupView,
  extractCharacterMetrics,
  stepWristSpring,
} from './hands/biomechanics'
import {
  HandStateFilter,
  createHandState,
  toPublicHandInput,
  type InternalHandState,
} from './hands/classifier'
import { HandGlPass } from './hands/gl_pass'
import { WebcamHandTracker } from './hands/tracker'
import {
  HAND_POSES,
  readHandManifest,
  type CharacterHandMetrics,
  type HandActionId,
  type HandActionOptions,
  type HandController,
  type HandInput,
  type HandPackKind,
  type HandPackManifest,
  type HandPackSource,
  type HandPoseId,
  type HandPoseSpec,
  type HandRenderFrame,
  type HandSession,
  type HandSide,
  type HandSnapshot,
  type HandStepContext,
  type HandsInput,
  type HandsOptions,
  type HandTrackingOptions,
} from './hands/types'

export {
  HAND_POSES,
  computeCloseupView,
  readHandManifest,
}
export type {
  CharacterHandMetrics,
  HandActionId,
  HandActionOptions,
  HandController,
  HandInput,
  HandPackKind,
  HandPackManifest,
  HandPackSource,
  HandPoseId,
  HandPoseSpec,
  HandRenderFrame,
  HandSession,
  HandSide,
  HandSnapshot,
  HandStepContext,
  HandsInput,
  HandsOptions,
  HandTrackingOptions,
}

function applyManualInput(dst: InternalHandState, src: Partial<HandInput> | undefined, dt: number): void {
  const h = Math.max(0, Math.min(0.05, dt))
  if (!src) {
    dst.active += (0 - dst.active) * Math.min(1, h * 6)
    stepWristSpring(dst.rollSpring, dst.roll, h)
    dst.gestureBlend = Math.min(1, dst.gestureBlend + h / 0.075)
    dst.popTimer = Math.max(0, dst.popTimer - h)
    return
  }
  const targetAct = typeof src.active === 'number' && Number.isFinite(src.active)
    ? Math.max(0, Math.min(1, src.active)) : 0
  dst.active += (targetAct - dst.active) * Math.min(1, h * 12)
  if (typeof src.x === 'number' && Number.isFinite(src.x)) dst.x += (Math.max(0, Math.min(1, src.x)) - dst.x) * Math.min(1, h * 16)
  if (typeof src.y === 'number' && Number.isFinite(src.y)) dst.y += (Math.max(0, Math.min(1, src.y)) - dst.y) * Math.min(1, h * 16)
  if (typeof src.scale === 'number' && Number.isFinite(src.scale)) dst.scale += (Math.max(0.5, Math.min(1.6, src.scale)) - dst.scale) * Math.min(1, h * 12)
  if (typeof src.roll === 'number' && Number.isFinite(src.roll)) dst.roll = Math.max(-1.2, Math.min(1.2, src.roll))
  if (typeof src.openness === 'number' && Number.isFinite(src.openness)) dst.openness += (Math.max(0, Math.min(1, src.openness)) - dst.openness) * Math.min(1, h * 14)
  if (src.gesture && src.gesture !== dst.gesture) {
    dst.prevGesture = dst.gesture
    dst.gesture = src.gesture
    dst.gestureBlend = 0
    dst.popTimer = 0.14
  }
  stepWristSpring(dst.rollSpring, dst.roll, h)
  dst.gestureBlend = Math.min(1, dst.gestureBlend + h / 0.075)
  dst.popTimer = Math.max(0, dst.popTimer - h)
}

/** Create a standalone host-driven 2D hand session for low-level `Puppet` integrations (e.g. livliv.ai Workbench).
 *  Call `step(dt, { zoom, tracked })` before `puppet.update(dt)` and `render(gl, frame)` right after `puppet.render()`. */
export function createHandSession(options: HandsOptions = {}, getModel?: () => ModelDef | null): HandSession {
  const glPass = new HandGlPass()
  const filter = new HandStateFilter()
  const actions = new HandActionPlayer()
  const tracker = new WebcamHandTracker()
  const manual = { left: createHandState('left'), right: createHandState('right') }

  let disposed = false
  let manualInput: HandsInput | null = null
  let metrics: CharacterHandMetrics | null = null
  let lastModelRef: unknown = null
  let gateVis = 1.0
  let loadSeq = 0
  let packAbort: AbortController | null = null

  let mode: 'auto' | HandPackKind = options.mode ?? 'auto'
  let closeupGate = options.closeupGate ?? true
  let shadow = options.shadow ?? true
  let torsoCoupling = options.torsoCoupling ?? true
  let handSize = typeof options.handSize === 'number' && Number.isFinite(options.handSize)
    ? Math.max(0.5, Math.min(1.6, options.handSize)) : 1.0

  const currentHands = (): { left: InternalHandState; right: InternalHandState } => {
    if (tracker.running) return { left: filter.left, right: filter.right }
    if (manualInput) return manual
    return { left: actions.left, right: actions.right }
  }

  const syncMetrics = (model: OverlayFrame['model']) => {
    if (model && model !== lastModelRef) {
      lastModelRef = model
      metrics = extractCharacterMetrics(model)
    }
  }

  const session: HandSession = {
    step(dt: number, ctx: HandStepContext): Partial<Params> | null {
      if (disposed) return null
      const zoom = ctx.zoom
      const effectiveKind: HandPackKind = mode === 'auto' ? glPass.packKind : mode
      const targetGate = closeupGateTarget(zoom, closeupGate, effectiveKind)
      gateVis += (targetGate - gateVis) * Math.min(1, dt * 8)
      filter.yBias = Math.max(0, Math.min(1, (zoom - 1.0) / 0.65)) * 0.19

      let offsets: Partial<Params> | null = null
      if (tracker.running) {
        const nowMs = performance.now()
        tracker.poll(filter, nowMs)
        filter.step(dt, nowMs * 0.001)
      } else if (manualInput) {
        applyManualInput(manual.left, manualInput.left, dt)
        applyManualInput(manual.right, manualInput.right, dt)
      } else if (actions.active) {
        const headHint = actions.step(dt, zoom)
        if (headHint && !ctx.tracked) offsets = { ...headHint }
      }

      if (torsoCoupling && glPass.hasPack && gateVis > 0.05) {
        const { left: l, right: r } = currentHands()
        const liftR = r.active * gateVis * Math.max(0, 0.96 - r.y)
        const liftL = l.active * gateVis * Math.max(0, 0.96 - l.y)
        const asym = liftR - liftL
        const wavePush = (r.active * r.rollSpring.value + l.active * l.rollSpring.value) * gateVis * 1.4
        if (Math.abs(asym) > 1e-4 || Math.abs(wavePush) > 1e-4) {
          offsets ??= {}
          offsets.bodyX = (offsets.bodyX ?? 0) + asym * 3.8 + wavePush * 0.7
          offsets.bodyZ = (offsets.bodyZ ?? 0) - asym * 2.2 - wavePush * 0.5
        }
      }
      return offsets
    },

    render(gl: WebGL2RenderingContext, frame: HandRenderFrame): void {
      if (disposed) return
      syncMetrics(frame.model)
      if (!glPass.hasPack) return
      glPass.draw(gl, currentHands(), {
        width: frame.width,
        height: frame.height,
        dpr: frame.dpr,
        time: frame.time,
        zoomFactor: frame.zoom,
        mode,
        shadow,
        handSize,
        gateVis,
        metrics: metrics ?? extractCharacterMetrics(frame.model),
      })
    },

    async setPack(source: HandPackSource, loadOpts?: { signal?: AbortSignal }): Promise<void> {
      if (disposed) return
      packAbort?.abort()
      const ac = new AbortController()
      packAbort = ac
      const seq = ++loadSeq
      const onExtAbort = () => ac.abort(loadOpts?.signal?.reason)
      if (loadOpts?.signal) {
        if (loadOpts.signal.aborted) { ac.abort(loadOpts.signal.reason); throw ac.signal.reason }
        loadOpts.signal.addEventListener('abort', onExtAbort, { once: true })
      }
      try {
        if (source === 'none') {
          glPass.clearPack()
          return
        }
        let manifest: HandPackManifest
        let baseUrl: string | undefined
        if (typeof source === 'string' || source instanceof URL) {
          const href = new URL(String(source), typeof document !== 'undefined' ? document.baseURI : undefined).href
          const res = await fetch(href, { signal: ac.signal })
          if (!res.ok) throw new Error(`LivLiv hands: HTTP ${res.status} loading ${href}`)
          manifest = readHandManifest(await res.json())
          baseUrl = href
        } else {
          manifest = readHandManifest(source)
          baseUrl = typeof document !== 'undefined' ? document.baseURI : undefined
        }
        if (disposed || seq !== loadSeq) return
        await glPass.loadManifest(manifest, baseUrl, ac.signal)
      } finally {
        loadOpts?.signal?.removeEventListener('abort', onExtAbort)
      }
    },

    setState(input: HandsInput | null): void {
      manualInput = input
    },

    trigger(action: HandActionId, actOpts?: HandActionOptions): void {
      if (disposed) return
      manualInput = null
      actions.trigger(action, actOpts)
    },

    stopAction(): void {
      actions.stop()
    },

    closeupView(): View | null {
      const m = metrics ?? (getModel ? (() => { const cur = getModel(); return cur ? extractCharacterMetrics(cur) : null })() : null)
      if (!m) return null
      return computeCloseupView(m)
    },

    async startTracking(trackOpts?: HandTrackingOptions): Promise<void> {
      if (disposed) return
      filter.reset()
      await tracker.start(filter, trackOpts)
    },

    stopTracking(): void {
      tracker.stop()
      filter.reset()
    },

    get snapshot(): HandSnapshot {
      const h = currentHands()
      return {
        left: toPublicHandInput(h.left),
        right: toPublicHandInput(h.right),
        tracking: tracker.running,
        occlusionActive: filter.occlusionActive,
        gateVisibility: gateVis,
      }
    },

    get packKind(): HandPackKind | null {
      return glPass.hasPack ? glPass.packKind : null
    },

    get closeupGate() { return closeupGate },
    set closeupGate(v: boolean) { closeupGate = Boolean(v) },

    get shadow() { return shadow },
    set shadow(v: boolean) { shadow = Boolean(v) },

    get torsoCoupling() { return torsoCoupling },
    set torsoCoupling(v: boolean) { torsoCoupling = Boolean(v) },

    get handSize() { return handSize },
    set handSize(v: number) {
      if (typeof v === 'number' && Number.isFinite(v)) handSize = Math.max(0.5, Math.min(1.6, v))
    },

    dispose(): void {
      if (disposed) return
      disposed = true
      packAbort?.abort()
      tracker.stop()
      glPass.dispose()
    },
  }

  if (options.pack && options.pack !== 'none') {
    void session.setPack(options.pack).catch(() => { /* caller may also call setPack explicitly */ })
  }

  return session
}

/** Attach a self-contained 2D hand overlay + optional webcam hand tracker to a LivLiv `Player`.
 *  - Draws into the Player's shared WebGL2 canvas right before the watermark pass (OBS/recording ready).
 *  - Enforces close-up bust framing gate (`zoom >= 1.40`) on `'bottom_arm'` packs to prevent 3-arm uncanniness;
 *    `'floating'` packs (such as cute cat-paw presets) work cleanly at any zoom.
 *  - Uses forearm-led elbow coupling + asymmetric anatomical wrist soft-limits (~11° radial / ~17° ulnar). */
export function attachHands(player: Player, options: HandsOptions = {}): HandController {
  const session = createHandSession(options, () => (player as unknown as { puppet?: { model?: OverlayFrame['model'] } }).puppet?.model ?? null)
  let detached = false

  const driver: Driver = {
    order: 20,
    update(frame: Frame) {
      const delta = session.step(frame.dt, { zoom: player.view.zoom, tracked: frame.tracked })
      if (delta) frame.add(delta)
    },
    dispose() {
      controller.dispose()
    },
  }

  const removeDriver = player.use(driver)
  const removeOverlay = addOverlay(player, (ov: OverlayFrame) => {
    session.render(ov.gl, {
      width: ov.width,
      height: ov.height,
      dpr: ov.dpr,
      time: ov.time,
      zoom: ov.view.zoom,
      model: ov.model,
    })
  })

  const controller: HandController = {
    setPack: (source, opts) => session.setPack(source, opts),
    setState: (input) => session.setState(input),
    trigger: (action, opts) => session.trigger(action, opts),
    stopAction: () => session.stopAction(),
    closeupView: () => (player.model ? session.closeupView() : null),
    startTracking: (opts) => session.startTracking(opts),
    stopTracking: () => session.stopTracking(),
    get snapshot() { return session.snapshot },
    get packKind() { return session.packKind },
    get closeupGate() { return session.closeupGate },
    set closeupGate(v: boolean) { session.closeupGate = v },
    get shadow() { return session.shadow },
    set shadow(v: boolean) { session.shadow = v },
    get torsoCoupling() { return session.torsoCoupling },
    set torsoCoupling(v: boolean) { session.torsoCoupling = v },
    get handSize() { return session.handSize },
    set handSize(v: number) { session.handSize = v },
    dispose(): void {
      if (detached) return
      detached = true
      removeOverlay()
      removeDriver()
      session.dispose()
    },
  }

  return controller
}
