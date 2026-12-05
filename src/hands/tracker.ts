// Lazy-loaded MediaPipe HandLandmarker adapter for `@livliv-dev/player/hands`.
// Shares an existing `<video>` element when provided (e.g. `faceTracking.video`) so face + hand
// tracking use one single webcam stream; otherwise manages its own camera stream cleanly.
import type { HandStateFilter, Landmark3D } from './classifier'
import type { HandTrackingOptions } from './types'

// Kept local so `@livliv-dev/player/hands` has zero runtime imports from `FaceTracker`.
const MP_VISION_VERSION = '1.1.1'
const DEFAULT_WASM = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VISION_VERSION}/wasm`
const DEFAULT_HAND_MODEL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task'

interface MediaPipeHandResult {
  landmarks?: Landmark3D[][]
  handednesses?: { categoryName?: string }[][]
}

interface MediaPipeHandLandmarker {
  detectForVideo(video: HTMLVideoElement, timestampMs: number): MediaPipeHandResult
  close?(): void
}

let cachedLandmarker: Promise<MediaPipeHandLandmarker> | null = null
let cachedKey = ''

async function getHandLandmarker(wasmUrl: string, modelUrl: string): Promise<MediaPipeHandLandmarker> {
  const key = `${wasmUrl}|${modelUrl}`
  if (cachedLandmarker && cachedKey === key) return cachedLandmarker
  cachedKey = key
  cachedLandmarker = (async () => {
    const mp = await import('@mediapipe/tasks-vision')
    const resolver = await mp.FilesetResolver.forVisionTasks(wasmUrl)
    try {
      return await mp.HandLandmarker.createFromOptions(resolver, {
        baseOptions: { modelAssetPath: modelUrl, delegate: 'GPU' },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.55,
        minHandPresenceConfidence: 0.50,
        minTrackingConfidence: 0.50,
      }) as unknown as MediaPipeHandLandmarker
    } catch {
      return await mp.HandLandmarker.createFromOptions(resolver, {
        baseOptions: { modelAssetPath: modelUrl, delegate: 'CPU' },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.55,
        minHandPresenceConfidence: 0.50,
        minTrackingConfidence: 0.50,
      }) as unknown as MediaPipeHandLandmarker
    }
  })()
  cachedLandmarker.catch(() => { if (cachedKey === key) cachedLandmarker = null })
  return cachedLandmarker
}

export class WebcamHandTracker {
  running = false
  private landmarker: MediaPipeHandLandmarker | null = null
  private video: HTMLVideoElement | null = null
  private ownStream: MediaStream | null = null
  private lastVideoTime = -1
  private lastPollMs = 0
  private lastDetectHadHands = false
  private activeIntervalMs = 66 // ~15 Hz
  private idleIntervalMs = 133  // ~7.5 Hz
  private getFaceAnchor: HandTrackingOptions['getFaceAnchor']

  async start(filter: HandStateFilter, options: HandTrackingOptions = {}): Promise<void> {
    this.stop()
    filter.mirror = options.mirror ?? true
    filter.occlusionGuard = options.occlusionGuard ?? true
    this.getFaceAnchor = options.getFaceAnchor
    this.activeIntervalMs = 1000 / Math.max(4, Math.min(30, options.activeFps ?? 15))
    this.idleIntervalMs = 1000 / Math.max(2, Math.min(20, options.idleFps ?? 7.5))

    const wasmUrl = options.wasmUrl ?? DEFAULT_WASM
    const modelUrl = options.modelUrl ?? DEFAULT_HAND_MODEL
    this.landmarker = await getHandLandmarker(wasmUrl, modelUrl)

    if (options.video) {
      this.video = options.video
      this.ownStream = null
    } else {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          ...(options.deviceId ? { deviceId: { exact: options.deviceId } } : { facingMode: 'user' }),
          width: { ideal: 640 },
          height: { ideal: 480 },
          frameRate: { ideal: 30 },
        },
        audio: false,
      })
      const video = document.createElement('video')
      video.playsInline = true
      video.muted = true
      video.srcObject = stream
      await video.play()
      this.video = video
      this.ownStream = stream
    }

    this.lastVideoTime = -1
    this.lastPollMs = 0
    this.lastDetectHadHands = false
    this.running = true
  }

  /** Poll on the player's animation tick with idle backoff (7.5 Hz when idle -> 15 Hz when active). */
  poll(filter: HandStateFilter, nowMs: number): void {
    if (!this.running || !this.landmarker || !this.video) return
    if (this.video.readyState < 2 || this.video.videoWidth === 0) return

    const minInterval = this.lastDetectHadHands ? this.activeIntervalMs : this.idleIntervalMs
    if (nowMs - this.lastPollMs < minInterval) return
    const vt = this.video.currentTime
    if (vt === this.lastVideoTime) return
    this.lastVideoTime = vt
    this.lastPollMs = nowMs

    if (this.getFaceAnchor) filter.setFaceAnchor(this.getFaceAnchor())

    const res = this.landmarker.detectForVideo(this.video, nowMs)
    const landmarks = res.landmarks ?? []
    const handedness = (res.handednesses ?? []).map((h) => h?.[0]?.categoryName)
    this.lastDetectHadHands = landmarks.length > 0
    filter.ingest(landmarks, handedness, nowMs * 0.001)
  }

  stop(): void {
    this.running = false
    if (this.ownStream) {
      for (const tr of this.ownStream.getTracks()) tr.stop()
      if (this.video) this.video.srcObject = null
      this.ownStream = null
    }
    this.video = null
    this.lastVideoTime = -1
    this.lastDetectHadHands = false
  }
}
