// Post-render WebGL2 overlay seam for opt-in modules (e.g. `@livliv-dev/player/hands`).
// Stored in a module-private WeakMap — identical to `setFrameHooks` in `base.ts` — so `Player`
// gains zero public or protected members and core bundles carry zero bytes of overlay code.
import type { View } from './base'
import type { ModelDef } from './runtime/puppet'

/** Context passed to an attached WebGL2 overlay right after `Puppet.render()` and before `Mark.draw()`.
 *  @internal */
export interface OverlayFrame {
  readonly gl: WebGL2RenderingContext
  readonly canvas: HTMLCanvasElement
  readonly width: number
  readonly height: number
  readonly dpr: number
  readonly view: Readonly<View>
  readonly time: number
  readonly dt: number
  readonly model: ModelDef | null
}

/** @internal */
export type OverlayDraw = (frame: OverlayFrame) => void

const overlays = new WeakMap<object, Set<OverlayDraw>>()

/** Attach a post-render WebGL2 draw callback to a Player instance. Returns its detach function.
 *  @internal */
export function addOverlay(player: object, draw: OverlayDraw): () => void {
  let set = overlays.get(player)
  if (!set) { set = new Set(); overlays.set(player, set) }
  set.add(draw)
  return () => {
    const s = overlays.get(player)
    if (!s) return
    s.delete(draw)
    if (s.size === 0) overlays.delete(player)
  }
}

/** Run attached overlays (no-op when none are attached).
 *  @internal */
export function drawOverlays(player: object, frame: OverlayFrame): void {
  const set = overlays.get(player)
  if (!set || set.size === 0) return
  for (const fn of set) fn(frame)
}

/** Detach all overlays when a Player is disposed.
 *  @internal */
export function clearOverlays(player: object): void {
  overlays.delete(player)
}
