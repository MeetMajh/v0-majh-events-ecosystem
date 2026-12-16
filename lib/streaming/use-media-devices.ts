"use client"

import { useCallback, useEffect, useState } from "react"

/*
  The cameras and microphones this device can use right now: built-in front and back cameras on phones and
  tablets, USB webcams, and wireless ones the system sees (Continuity Camera on a Mac, Bluetooth or Wi-Fi
  webcams, a phone running a webcam app, OBS Virtual Camera). The list refreshes when one is plugged in or
  removed. Browsers only reveal device names after the person has allowed the camera once, so the list
  starts with generic names and fills in after the first permission.
*/

export type MediaChoice = { deviceId: string; label: string; facing?: "front" | "back" }

function facingOf(label: string): "front" | "back" | undefined {
  const l = label.toLowerCase()
  if (/\b(front|user|facetime|selfie)\b/.test(l)) return "front"
  if (/\b(back|rear|environment)\b/.test(l)) return "back"
  return undefined
}

export function useMediaDevices() {
  const [cameras, setCameras] = useState<MediaChoice[]>([])
  const [mics, setMics] = useState<MediaChoice[]>([])
  const supported = typeof navigator !== "undefined" && !!navigator.mediaDevices?.enumerateDevices

  const refresh = useCallback(async () => {
    if (!supported) return
    const all = await navigator.mediaDevices.enumerateDevices().catch(() => [] as MediaDeviceInfo[])
    const name = (d: MediaDeviceInfo, i: number, kind: string) => d.label || `${kind} ${i + 1}`
    setCameras(all.filter((d) => d.kind === "videoinput" && d.deviceId)
      .map((d, i) => ({ deviceId: d.deviceId, label: name(d, i, "Camera"), facing: facingOf(d.label) })))
    setMics(all.filter((d) => d.kind === "audioinput" && d.deviceId && d.deviceId !== "communications")
      .map((d, i) => ({ deviceId: d.deviceId, label: name(d, i, "Microphone") })))
  }, [supported])

  useEffect(() => {
    if (!supported) return
    void refresh()
    navigator.mediaDevices.addEventListener("devicechange", refresh)
    return () => navigator.mediaDevices.removeEventListener("devicechange", refresh)
  }, [supported, refresh])

  return { cameras, mics, refresh }
}

/** Phones and tablets: true when the browser can't share the screen (iOS Safari, Android browsers). */
export function canShareScreen() {
  if (typeof navigator === "undefined" || typeof navigator.mediaDevices?.getDisplayMedia !== "function") return false
  // Android browsers may expose the function but refuse every call; iPhone/iPad never allow it (an iPad reports a Mac)
  const ua = navigator.userAgent
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return false
  if (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) return false
  return true
}

/**
 * Video constraints for a chosen camera. `facing` picks the front or back camera on a phone when no
 * particular device is chosen (or the device list has no names yet).
 */
export function cameraConstraints(deviceId: string | null, facing: "front" | "back"): MediaTrackConstraints {
  const base: MediaTrackConstraints = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }
  return deviceId
    ? { ...base, deviceId: { exact: deviceId } }
    : { ...base, facingMode: { ideal: facing === "front" ? "user" : "environment" } }
}
