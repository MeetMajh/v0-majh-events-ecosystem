"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import QRCode from "qrcode"
import { Room, RoomEvent, Track, type RemoteTrack } from "livekit-client"

/*
  Studio side of "use my phone as a camera" (/api/studio/phone, migration 181). `connect()` makes a fresh link (older
  links stop working), draws it as a QR code, and joins the link's relay room as a hidden watcher. When the phone starts
  its camera, `phoneTrack` is its video (and `phoneAudio` its microphone, if the phone turned it on); the Studio uses
  them like any other camera. `disconnect()` turns the link off.
*/
export function usePhoneCamera() {
  const [link, setLink] = useState<{ token: string; url: string; expiresAt: string } | null>(null)
  const [qr, setQr] = useState<string | null>(null)
  const [phoneTrack, setPhoneTrack] = useState<MediaStreamTrack | null>(null)
  const [phoneAudio, setPhoneAudio] = useState<MediaStreamTrack | null>(null)
  const [status, setStatus] = useState<"off" | "waiting" | "connected" | "error">("off")
  const [error, setError] = useState<string | null>(null)
  const roomRef = useRef<Room | null>(null)

  const leave = useCallback(async () => {
    await roomRef.current?.disconnect().catch(() => undefined)
    roomRef.current = null
    setPhoneTrack(null)
    setPhoneAudio(null)
  }, [])

  const connect = useCallback(async () => {
    setError(null)
    await leave()
    try {
      const made = await fetch("/api/studio/phone", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "create" }),
      }).then((r) => r.json())
      if (!made.ok) throw new Error(made.reason ?? "Couldn't make a phone link.")
      setLink({ token: made.token, url: made.url, expiresAt: made.expiresAt })
      setQr(await QRCode.toDataURL(made.url, { margin: 1, width: 240 }))

      const pass = await fetch("/api/studio/phone", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "token", token: made.token, role: "studio" }),
      }).then((r) => r.json())
      if (!pass.ok) throw new Error(pass.reason ?? "Couldn't watch for the phone.")

      const room = new Room({ adaptiveStream: false, dynacast: false })
      roomRef.current = room
      const take = (track: RemoteTrack) => {
        if (track.kind === Track.Kind.Video) {
          setPhoneTrack(track.mediaStreamTrack)
          setStatus("connected")
        } else if (track.kind === Track.Kind.Audio) {
          setPhoneAudio(track.mediaStreamTrack)
        }
      }
      room
        .on(RoomEvent.TrackSubscribed, (track) => take(track))
        .on(RoomEvent.TrackUnsubscribed, (track) => {
          if (track.kind === Track.Kind.Video) {
            setPhoneTrack(null)
            setStatus("waiting")
          } else setPhoneAudio(null)
        })
        .on(RoomEvent.ParticipantDisconnected, () => {
          setPhoneTrack(null)
          setPhoneAudio(null)
          setStatus("waiting")
        })
      await room.connect(pass.url, pass.token)
      // a phone that was already sending
      for (const p of room.remoteParticipants.values()) {
        for (const pub of p.trackPublications.values()) if (pub.track) take(pub.track as RemoteTrack)
      }
      setStatus((s) => (s === "connected" ? s : "waiting"))
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't connect a phone.")
      setStatus("error")
    }
  }, [leave])

  const disconnect = useCallback(async () => {
    const token = link?.token
    await leave()
    setStatus("off")
    setLink(null)
    setQr(null)
    if (token) {
      await fetch("/api/studio/phone", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "revoke", token }),
      }).catch(() => undefined)
    }
  }, [leave, link])

  useEffect(() => () => {
    void roomRef.current?.disconnect()
  }, [])

  return { link, qr, phoneTrack, phoneAudio, status, error, connect, disconnect }
}
