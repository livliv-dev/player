// Thin WebGL2 render pass drawing hands into Player's shared WebGL2 context.
// Strictly saves and restores every WebGL2 state slot it touches so Puppet & Mark see zero side effects.
import {
  HAND_VERTEX_COUNT,
  buildHandMesh,
  buildHandMeshIndices,
  solveForearmAndWrist,
} from './biomechanics'
import type { InternalHandState } from './classifier'
import type { CharacterHandMetrics, HandPackKind, HandPackManifest, HandPoseId } from './types'
import { HAND_POSES } from './types'

const VS = `#version 300 es
precision highp float;
in vec2 aPos;
in vec2 aUv;
uniform vec2 uRes;
out vec2 vUv;
void main() {
  vUv = aUv;
  vec2 ndc = vec2(aPos.x / uRes.x * 2.0 - 1.0, 1.0 - aPos.y / uRes.y * 2.0);
  gl_Position = vec4(ndc, 0.0, 1.0);
}
`

const FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform float uAlpha;
uniform float uShadow;
uniform float uFadeY;
uniform vec2 uBlurPx;
out vec4 fragColor;

float sampleAlpha(vec2 uv) {
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return 0.0;
  return texture(uTex, uv).a;
}

void main() {
  float fade = uFadeY > 0.01 ? (1.0 - smoothstep(uFadeY - 0.14, uFadeY, vUv.y)) : 1.0;
  if (uShadow > 0.5) {
    vec2 b = uBlurPx;
    float sa = sampleAlpha(vUv) * 0.24
             + (sampleAlpha(vUv + vec2(b.x, 0.0)) + sampleAlpha(vUv - vec2(b.x, 0.0))
              + sampleAlpha(vUv + vec2(0.0, b.y)) + sampleAlpha(vUv - vec2(0.0, b.y))) * 0.12
             + (sampleAlpha(vUv + vec2(b.x, b.y)) + sampleAlpha(vUv + vec2(-b.x, b.y))
              + sampleAlpha(vUv + vec2(b.x, -b.y)) + sampleAlpha(vUv + vec2(-b.x, -b.y))) * 0.07;
    float a = sa * uAlpha * fade;
    if (a < 0.004) discard;
    fragColor = vec4(vec3(0.09, 0.08, 0.16) * a, a);
    return;
  }
  vec4 c = texture(uTex, vUv);
  float a = c.a * uAlpha * fade;
  if (a < 0.004) discard;
  fragColor = vec4(c.rgb * a, a);
}
`

interface LoadedPose {
  tex: WebGLTexture
  w: number
  h: number
  wrist: [number, number]
  cuffEndY: number
  handH: number
}

interface LoadedPack {
  kind: HandPackKind
  isBareArm: boolean
  elbowXFrac: [number, number]
  poses: Record<HandPoseId, LoadedPose>
}

export interface HandDrawOptions {
  width: number
  height: number
  dpr: number
  time: number
  zoomFactor: number
  mode: 'auto' | HandPackKind
  shadow: boolean
  handSize: number
  gateVis: number
  metrics: CharacterHandMetrics
}

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const s = gl.createShader(type)!
  gl.shaderSource(s, src)
  gl.compileShader(s)
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(s) || 'shader compile failed'
    gl.deleteShader(s)
    throw new Error(`LivLiv hands: ${log}`)
  }
  return s
}

function loadImage(url: string, signal?: AbortSignal): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason ?? new DOMException('Aborted', 'AbortError')); return }
    const img = new Image()
    img.crossOrigin = 'anonymous'
    const onAbort = () => { img.src = ''; reject(signal?.reason ?? new DOMException('Aborted', 'AbortError')) }
    signal?.addEventListener('abort', onAbort, { once: true })
    img.onload = () => { signal?.removeEventListener('abort', onAbort); resolve(img) }
    img.onerror = () => { signal?.removeEventListener('abort', onAbort); reject(new Error(`LivLiv hands: failed to load ${url}`)) }
    img.src = url
  })
}

export class HandGlPass {
  private gl: WebGL2RenderingContext | null = null
  private prog: WebGLProgram | null = null
  private vao: WebGLVertexArrayObject | null = null
  private posBuf: WebGLBuffer | null = null
  private uvBuf: WebGLBuffer | null = null
  private idxBuf: WebGLBuffer | null = null
  private idxCount = 0
  private uRes: WebGLUniformLocation | null = null
  private uTex: WebGLUniformLocation | null = null
  private uAlpha: WebGLUniformLocation | null = null
  private uShadow: WebGLUniformLocation | null = null
  private uFadeY: WebGLUniformLocation | null = null
  private uBlurPx: WebGLUniformLocation | null = null

  private readonly posArr = new Float32Array(HAND_VERTEX_COUNT * 2)
  private readonly shPosArr = new Float32Array(HAND_VERTEX_COUNT * 2)
  private readonly uvArr = new Float32Array(HAND_VERTEX_COUNT * 2)

  private activePack: LoadedPack | null = null
  private pendingManifest: { manifest: HandPackManifest; baseUrl?: string; images: Record<HandPoseId, HTMLImageElement> } | null = null

  get packKind(): HandPackKind {
    return this.activePack?.kind ?? this.pendingManifest?.manifest.kind ?? 'bottom_arm'
  }

  get hasPack(): boolean {
    return this.activePack !== null || this.pendingManifest !== null
  }

  /** Fetch all 4 pose images off-GPU; textures are uploaded lazily on the next GL draw (or immediately if GL is ready). */
  async loadManifest(manifest: HandPackManifest, baseUrl?: string, signal?: AbortSignal): Promise<void> {
    const entries = await Promise.all(HAND_POSES.map(async (pose) => {
      const spec = manifest.poses[pose]
      const rawUrl = typeof spec === 'string' ? spec : spec.url
      const resolved = baseUrl ? new URL(rawUrl, baseUrl).href : rawUrl
      const img = await loadImage(resolved, signal)
      return [pose, img] as const
    }))
    if (signal?.aborted) return
    const images = Object.fromEntries(entries) as Record<HandPoseId, HTMLImageElement>
    this.pendingManifest = { manifest, baseUrl, images }
    if (this.gl && !this.gl.isContextLost()) {
      this.commitPending(this.gl)
    }
  }

  clearPack(): void {
    this.pendingManifest = null
    this.deleteActivePack()
  }

  private ensureInit(gl: WebGL2RenderingContext): boolean {
    if (gl.isContextLost()) return false
    if (this.gl === gl && this.prog) return true
    this.releaseGl()
    this.gl = gl

    const vs = compileShader(gl, gl.VERTEX_SHADER, VS)
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FS)
    const prog = gl.createProgram()!
    gl.attachShader(prog, vs)
    gl.attachShader(prog, fs)
    gl.linkProgram(prog)
    gl.deleteShader(vs)
    gl.deleteShader(fs)
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(prog) || 'program link failed'
      gl.deleteProgram(prog)
      throw new Error(`LivLiv hands: ${log}`)
    }
    this.prog = prog
    this.uRes = gl.getUniformLocation(prog, 'uRes')
    this.uTex = gl.getUniformLocation(prog, 'uTex')
    this.uAlpha = gl.getUniformLocation(prog, 'uAlpha')
    this.uShadow = gl.getUniformLocation(prog, 'uShadow')
    this.uFadeY = gl.getUniformLocation(prog, 'uFadeY')
    this.uBlurPx = gl.getUniformLocation(prog, 'uBlurPx')

    const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING)
    const prevBuf = gl.getParameter(gl.ARRAY_BUFFER_BINDING)

    this.vao = gl.createVertexArray()
    gl.bindVertexArray(this.vao)

    this.posBuf = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuf)
    gl.bufferData(gl.ARRAY_BUFFER, this.posArr.byteLength, gl.DYNAMIC_DRAW)
    const aPos = gl.getAttribLocation(prog, 'aPos')
    gl.enableVertexAttribArray(aPos)
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0)

    this.uvBuf = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, this.uvBuf)
    gl.bufferData(gl.ARRAY_BUFFER, this.uvArr.byteLength, gl.DYNAMIC_DRAW)
    const aUv = gl.getAttribLocation(prog, 'aUv')
    gl.enableVertexAttribArray(aUv)
    gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 0, 0)

    const idx = buildHandMeshIndices()
    this.idxCount = idx.length
    this.idxBuf = gl.createBuffer()
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.idxBuf)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW)

    gl.bindVertexArray(prevVao)
    gl.bindBuffer(gl.ARRAY_BUFFER, prevBuf)
    return true
  }

  private commitPending(gl: WebGL2RenderingContext): void {
    const p = this.pendingManifest
    if (!p) return
    this.pendingManifest = null
    this.deleteActivePack()

    const prevTex = gl.getParameter(gl.TEXTURE_BINDING_2D)
    const poses = {} as Record<HandPoseId, LoadedPose>
    for (const id of HAND_POSES) {
      const img = p.images[id]
      const rawSpec = p.manifest.poses[id]
      const spec = typeof rawSpec === 'string' ? { url: rawSpec } : rawSpec
      const tex = gl.createTexture()!
      gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img)
      gl.generateMipmap(gl.TEXTURE_2D)
      poses[id] = {
        tex,
        w: img.naturalWidth || 512,
        h: img.naturalHeight || 512,
        wrist: spec.wrist ?? p.manifest.wrist,
        cuffEndY: spec.cuffEndY ?? p.manifest.cuffEndY,
        handH: spec.handH ?? p.manifest.handH,
      }
    }
    gl.bindTexture(gl.TEXTURE_2D, prevTex)

    this.activePack = {
      kind: p.manifest.kind,
      isBareArm: !!p.manifest.isBareArm,
      elbowXFrac: p.manifest.elbowXFrac ?? [0.06, 0.94],
      poses,
    }
  }

  private deleteActivePack(): void {
    if (!this.activePack || !this.gl || this.gl.isContextLost()) { this.activePack = null; return }
    for (const id of HAND_POSES) this.gl.deleteTexture(this.activePack.poses[id].tex)
    this.activePack = null
  }

  draw(
    gl: WebGL2RenderingContext,
    hands: { left: InternalHandState; right: InternalHandState },
    opts: HandDrawOptions,
  ): void {
    if (opts.gateVis <= 0.005) return
    if (hands.left.active <= 0.005 && hands.right.active <= 0.005) return
    if (!this.ensureInit(gl)) return
    if (this.pendingManifest) this.commitPending(gl)
    if (!this.activePack || !this.prog || !this.vao || !this.posBuf || !this.uvBuf) return

    const w = opts.width, h = opts.height, dpr = opts.dpr
    if (w <= 0 || h <= 0) return

    // Save every GL state slot we touch so Puppet & Mark remain 100% isolated
    const prevProg = gl.getParameter(gl.CURRENT_PROGRAM)
    const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING)
    const prevBuf = gl.getParameter(gl.ARRAY_BUFFER_BINDING)
    const prevActiveTex = gl.getParameter(gl.ACTIVE_TEXTURE)
    const prevBlend = gl.isEnabled(gl.BLEND)
    const prevSrcRgb = gl.getParameter(gl.BLEND_SRC_RGB)
    const prevDstRgb = gl.getParameter(gl.BLEND_DST_RGB)
    const prevSrcA = gl.getParameter(gl.BLEND_SRC_ALPHA)
    const prevDstA = gl.getParameter(gl.BLEND_DST_ALPHA)
    const prevDepth = gl.isEnabled(gl.DEPTH_TEST)
    const prevStencil = gl.isEnabled(gl.STENCIL_TEST)
    const prevScissor = gl.isEnabled(gl.SCISSOR_TEST)

    gl.activeTexture(gl.TEXTURE0)
    const prevTex0 = gl.getParameter(gl.TEXTURE_BINDING_2D)

    const mode: HandPackKind = opts.mode === 'auto' ? this.activePack.kind : opts.mode
    const cm = opts.metrics
    const mAspect = cm.modelAspect || (1024 / 1536)
    const cAspect = w / h
    const drawH = cAspect > mAspect ? h : (w / mAspect)
    const drawW = drawH * mAspect

    const zf = opts.zoomFactor
    const charSpanW = Math.min(w, drawW * Math.max(1, Math.min(1.55, zf)))
    const spanLeft = (w - charSpanW) * 0.5
    const closeupScaleTrim = zf > 1.25 ? (1.0 - Math.min(0.14, (zf - 1.25) * 0.28)) : 1.0
    const effFaceFrac = cm.faceHFrac * 0.52 + 0.215 * 0.48
    const targetHandHPx = drawH * effFaceFrac * 0.87 * opts.handSize * zf * closeupScaleTrim
    const breathDy = Math.sin(opts.time * 2.15) * (drawH * 0.0042)

    gl.useProgram(this.prog)
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.STENCIL_TEST)
    gl.disable(gl.SCISSOR_TEST)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.uniform2f(this.uRes, w, h)
    gl.uniform1i(this.uTex, 0)
    gl.bindVertexArray(this.vao)

    const pack = this.activePack
    for (const side of ['left', 'right'] as const) {
      const st = hands[side]
      if (st.active <= 0.005) continue
      const combAct = st.active * opts.gateVis
      if (combAct <= 0.005) continue

      const easeAct = combAct * combAct * (3 - 2 * combAct)
      const slideDrop = (1 - easeAct) * (h * 0.34)
      const isLeft = side === 'left'

      const swayAng = Math.sin(opts.time * 1.7 + (isLeft ? 1.2 : 0)) * 0.015
      const wx = spanLeft + st.x * charSpanW
      const wy = st.y * h + slideDrop + breathDy * easeAct

      const pop = st.popTimer > 0 ? 1 + 0.048 * Math.sin((st.popTimer / 0.14) * Math.PI) : 1.0
      const openSquashY = st.gesture === 'open' ? (0.91 + 0.09 * st.openness) : 1.0
      const openSquashX = st.gesture === 'open' ? (0.95 + 0.05 * st.openness) : 1.0

      const centerDist = isLeft ? Math.max(0, st.x - 0.28) : Math.max(0, 0.72 - st.x)
      const yawForeshorten = 1.0 - Math.min(0.09, centerDist * 0.14)
      const inwardCant = (isLeft ? 1 : -1) * centerDist * 0.14
      const desiredRoll = st.rollSpring.value + swayAng + inwardCant

      const solved = solveForearmAndWrist({
        side,
        mode,
        wx,
        wy,
        canvasW: w,
        canvasH: h,
        charLeft: spanLeft,
        drawW: charSpanW,
        drawH,
        zoomFactor: zf,
        elbowXFrac: pack.elbowXFrac,
        desiredRoll,
      })

      const drawPose = (poseObj: LoadedPose, alphaMul: number) => {
        if (alphaMul <= 0.01) return
        const sc = (targetHandHPx / Math.max(80, poseObj.handH)) * st.scale * pop
        buildHandMesh({
          side,
          mode,
          isBareArm: pack.isBareArm,
          wx,
          wy,
          dpr,
          poseW: poseObj.w,
          poseH: poseObj.h,
          wristPx: poseObj.wrist,
          cuffEndY: poseObj.cuffEndY,
          scale: sc,
          openSquashX,
          openSquashY,
          yawForeshorten,
          solved,
        }, this.posArr, this.uvArr)

        const uvWrist = poseObj.wrist[1] / poseObj.h
        const fadeY = (mode === 'floating' && pack.kind !== 'floating') ? (uvWrist + 0.08) : 0.0

        gl.bindTexture(gl.TEXTURE_2D, poseObj.tex)
        gl.bindBuffer(gl.ARRAY_BUFFER, this.uvBuf)
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.uvArr)

        if (opts.shadow) {
          const depthMult = Math.max(0.7, st.scale)
          const shOffX = (isLeft ? 9 : -9) * dpr * depthMult
          const shOffY = 12 * dpr * depthMult
          for (let i = 0; i < this.posArr.length; i += 2) {
            this.shPosArr[i] = this.posArr[i] + shOffX
            this.shPosArr[i + 1] = this.posArr[i + 1] + shOffY
          }
          gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuf)
          gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.shPosArr)
          gl.uniform1f(this.uShadow, 1.0)
          gl.uniform1f(this.uFadeY, fadeY)
          gl.uniform2f(this.uBlurPx, 0.016 * depthMult, 0.012 * depthMult)
          gl.uniform1f(this.uAlpha, alphaMul * easeAct * 0.14)
          gl.drawElements(gl.TRIANGLES, this.idxCount, gl.UNSIGNED_SHORT, 0)
        }

        gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuf)
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.posArr)
        gl.uniform1f(this.uShadow, 0.0)
        gl.uniform1f(this.uFadeY, fadeY)
        gl.uniform1f(this.uAlpha, alphaMul * easeAct)
        gl.drawElements(gl.TRIANGLES, this.idxCount, gl.UNSIGNED_SHORT, 0)
      }

      const curPose = pack.poses[st.gesture] ?? pack.poses.open
      const prevPose = pack.poses[st.prevGesture] ?? curPose
      if (st.gestureBlend < 0.99 && prevPose !== curPose) {
        drawPose(prevPose, 1 - st.gestureBlend)
        drawPose(curPose, st.gestureBlend)
      } else {
        drawPose(curPose, 1.0)
      }
    }

    // Restore GL state cleanly
    gl.bindTexture(gl.TEXTURE_2D, prevTex0)
    gl.activeTexture(prevActiveTex)
    gl.bindVertexArray(prevVao)
    gl.bindBuffer(gl.ARRAY_BUFFER, prevBuf)
    gl.useProgram(prevProg)
    gl.blendFuncSeparate(prevSrcRgb, prevDstRgb, prevSrcA, prevDstA)
    if (!prevBlend) gl.disable(gl.BLEND)
    if (prevDepth) gl.enable(gl.DEPTH_TEST)
    if (prevStencil) gl.enable(gl.STENCIL_TEST)
    if (prevScissor) gl.enable(gl.SCISSOR_TEST)
  }

  private releaseGl(): void {
    if (this.gl && !this.gl.isContextLost()) {
      this.deleteActivePack()
      if (this.posBuf) this.gl.deleteBuffer(this.posBuf)
      if (this.uvBuf) this.gl.deleteBuffer(this.uvBuf)
      if (this.idxBuf) this.gl.deleteBuffer(this.idxBuf)
      if (this.vao) this.gl.deleteVertexArray(this.vao)
      if (this.prog) this.gl.deleteProgram(this.prog)
    }
    this.activePack = null
    this.posBuf = this.uvBuf = this.idxBuf = null
    this.vao = null
    this.prog = null
    this.gl = null
  }

  dispose(): void {
    this.pendingManifest = null
    this.releaseGl()
  }
}
