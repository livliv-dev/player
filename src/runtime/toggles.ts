// Optional toggle slots (format 4.4): orthogonal to expressions, smooth fade, group exclusivity.
// Pure data + math (no WebGL / DOM), tested directly through its interface.
import { pickLabel, type Labels } from './format'

/** fade duration for a toggle layer switching on or off (s) */
export const TOGGLE_FADE = 0.18
/** schema-valid sentinel written in `layer.show` (`{ "x_toggle": 1 }`) so pre-0.7 players hide toggle layers cleanly */
export const TOGGLE_SENTINEL = 'x_toggle'

/** model-level toggle slot declaration (v4 `model.toggles[]`, mirrors `expressions[]`) */
export interface ToggleDef {
  id: string
  group?: string
  default?: boolean
  label?: Labels
  hotkey?: string
}

/** snapshot of one toggle slot on the loaded model */
export interface ToggleInfo {
  id: string
  group: string | null
  on: boolean
  defaultOn: boolean
  label?: string
  labels?: Labels
  hotkey?: string
}

/** minimal layer shape read by ToggleStore */
export interface ToggleLayerLike {
  toggle?: string
  toggle_group?: string
  toggle_default?: boolean
  toggle_show?: Record<string, number>
  show?: Record<string, number>
  hide?: Record<string, number>
}

interface Slot {
  id: string
  group: string | null
  defaultOn: boolean
  label?: string
  labels?: Labels
  hotkey?: string
}

/** parse a layer's `toggle` reference: `"<id>"` -> shown when on; `"!<id>"` -> shown when off */
export function parseToggleRef(ref: string): { id: string; invert: boolean } {
  return ref.startsWith('!') ? { id: ref.slice(1), invert: true } : { id: ref, invert: false }
}

/** stateful toggle manager owned by Puppet (one source of truth for targets, fade alphas, and group exclusivity) */
export class ToggleStore {
  private slots: Slot[] = []
  private byId = new Map<string, Slot>()
  private target: Record<string, number> = {}
  private shown: Record<string, number> = {}

  /** build toggle slots from top-level `model.toggles[]` (preferred, format 4.4) plus any layer-declared fallbacks */
  init(layers: ToggleLayerLike[], decls?: ToggleDef[], lang = 'en'): void {
    const slots: Slot[] = []
    const byId = new Map<string, Slot>()
    const groupOn = new Set<string>()
    const target: Record<string, number> = {}
    const shown: Record<string, number> = {}

    const register = (
      id: string,
      group: string | null,
      wantDefaultOn: boolean,
      labels?: Labels,
      hotkey?: string,
    ) => {
      if (!id || byId.has(id)) return
      let defaultOn = wantDefaultOn
      if (defaultOn && group) {
        if (groupOn.has(group)) defaultOn = false
        else groupOn.add(group)
      }
      const slot: Slot = {
        id,
        group,
        defaultOn,
        ...(labels ? { label: pickLabel(labels, lang, id), labels } : {}),
        ...(hotkey && /^[1-9]$/.test(hotkey) ? { hotkey } : {}),
      }
      slots.push(slot)
      byId.set(id, slot)
      const v = defaultOn ? 1 : 0
      target[id] = v
      shown[id] = v
    }

    for (const d of decls || []) {
      if (!d || typeof d.id !== 'string') continue
      register(d.id, d.group || null, d.default !== false, d.label, d.hotkey)
    }
    for (const L of layers || []) {
      if (!L.toggle) continue
      const { id, invert } = parseToggleRef(L.toggle)
      if (!id || byId.has(id)) continue
      // a negated-only reference ("!<id>") without a declaration defaults the toggle to off so the base layer starts shown
      register(id, L.toggle_group || null, invert ? false : L.toggle_default !== false)
    }

    this.slots = slots
    this.byId = byId
    this.target = target
    this.shown = shown
  }

  get size(): number { return this.slots.length }

  list(): ToggleInfo[] {
    return this.slots.map((s) => ({
      id: s.id,
      group: s.group,
      on: (this.target[s.id] ?? 0) > 0.5,
      defaultOn: s.defaultOn,
      ...(s.label !== undefined ? { label: s.label } : {}),
      ...(s.labels !== undefined ? { labels: s.labels } : {}),
      ...(s.hotkey !== undefined ? { hotkey: s.hotkey } : {}),
    }))
  }

  /** current target state map (id -> on/off), suitable for PlaybackPose and Player.toggles */
  state(): Record<string, boolean> {
    const out: Record<string, boolean> = {}
    for (const s of this.slots) out[s.id] = (this.target[s.id] ?? 0) > 0.5
    return out
  }

  /** current rendered alpha (0..1) of a toggle slot */
  alpha(id: string): number { return this.shown[id] ?? 0 }

  /** switch one slot on or off, enforcing group mutual exclusivity; returns false if unknown */
  set(id: string, on: boolean, immediate = false): boolean {
    const slot = this.byId.get(id)
    if (!slot) return false
    const want = on ? 1 : 0
    this.target[id] = want
    if (immediate) this.shown[id] = want
    if (want && slot.group) {
      for (const other of this.slots) {
        if (other.id !== id && other.group === slot.group) {
          this.target[other.id] = 0
          if (immediate) this.shown[other.id] = 0
        }
      }
    }
    return true
  }

  /** apply a batch of toggle states deterministically (off first, then on respecting group exclusivity) */
  setMany(patch: Record<string, boolean>, immediate = false): void {
    for (const [id, on] of Object.entries(patch)) if (!on) this.set(id, false, immediate)
    for (const [id, on] of Object.entries(patch)) if (on) this.set(id, true, immediate)
  }

  /** carry active toggle targets from a previous Puppet load while preserving group exclusivity */
  carry(prev: ToggleStore): void {
    if (!this.slots.length || !prev.slots.length) return
    const prevState = prev.state()
    // apply off transitions first, then on transitions, so newly added default-on items don't collide with carried ones
    const onIds: string[] = []
    for (const s of this.slots) {
      if (!(s.id in prevState)) continue
      if (prevState[s.id]) onIds.push(s.id)
      else {
        this.target[s.id] = 0
        this.shown[s.id] = prev.alpha(s.id)
      }
    }
    for (const id of onIds) {
      this.set(id, true, false)
      this.shown[id] = prev.alpha(id)
    }
  }

  /** advance smooth fade alphas by dt seconds */
  step(dt: number): void {
    if (!(dt > 0) || !this.slots.length) return
    const delta = dt / TOGGLE_FADE
    for (const s of this.slots) {
      const want = this.target[s.id] ?? 0
      const cur = this.shown[s.id] ?? 0
      if (cur === want) continue
      this.shown[s.id] = Math.abs(want - cur) <= delta ? want : cur + Math.sign(want - cur) * delta
    }
  }

  /** combined opacity (0..1) of a layer from toggle / show / hide / legacy toggle_show & tg: keys */
  layerAlpha(L: ToggleLayerLike, exprOf: (id: string) => number): number {
    const val = (k: string) => (k.startsWith('tg:') ? this.alpha(k.slice(3)) : exprOf(k))
    const sum = (m?: Record<string, number>, skipSentinels = false) => {
      let a = 0, n = 0
      for (const [k, v] of Object.entries(m || {})) {
        if (skipSentinels && (k === TOGGLE_SENTINEL || k.startsWith('tg:'))) continue
        n++; a += v * val(k)
      }
      return n === 0 && skipSentinels ? 1 : Math.min(1, Math.max(0, a))
    }
    const hideSum = (m?: Record<string, number>) => {
      let a = 0
      for (const [k, v] of Object.entries(m || {})) a += v * val(k)
      return Math.min(1, Math.max(0, a))
    }
    if (L.toggle) {
      const { id, invert } = parseToggleRef(L.toggle)
      const ta = invert ? 1 - this.alpha(id) : this.alpha(id)
      const es = L.show ? sum(L.show, true) : 1
      const ts = L.toggle_show ? sum(L.toggle_show, false) : 1
      const hs = L.hide ? 1 - hideSum(L.hide) : 1
      return ta * es * ts * hs
    }
    return (L.show ? sum(L.show, false) : 1) * (L.toggle_show ? sum(L.toggle_show, false) : 1) * (L.hide ? 1 - hideSum(L.hide) : 1)
  }
}
