import type { DeviceFacts } from "./types"

// Counts animation frames for `ms` milliseconds and returns frames per second.
// WHY: an iPad mini 5 draws at 60 Hz. An M1 iPad Pro draws at 120 Hz. The
// frame rate sets the lowest input-to-frame time.
export function measureFrameRate(ms = 2000): Promise<number> {
  return new Promise((resolve) => {
    let frames = 0
    let start = 0
    const step = (now: number) => {
      if (start === 0) start = now
      else frames += 1
      if (now - start >= ms) resolve(Math.round((frames / (now - start)) * 1000))
      else requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  })
}

export function collectDeviceFacts(): DeviceFacts {
  const nav = navigator as Navigator & { standalone?: boolean }
  const pointerProto = typeof PointerEvent === "undefined" ? undefined : PointerEvent.prototype
  return {
    userAgent: navigator.userAgent,
    platform: navigator.platform,
    maxTouchPoints: navigator.maxTouchPoints,
    screen: { w: screen.width, h: screen.height },
    inner: { w: window.innerWidth, h: window.innerHeight },
    dpr: window.devicePixelRatio,
    navigatorStandalone: typeof nav.standalone === "boolean" ? nav.standalone : null,
    displayModeStandalone: window.matchMedia("(display-mode: standalone)").matches,
    hasCoalesced: pointerProto !== undefined && "getCoalescedEvents" in pointerProto,
    hasPredicted: pointerProto !== undefined && "getPredictedEvents" in pointerProto,
    hasTouchEvent: "TouchEvent" in window,
    frameRate: null,
  }
}
