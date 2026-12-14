import { PlayCompanion } from "@/components/play/play-companion"

/** Every /play page shares one companion: alerts, result reminders and the pop-out mini window. */
export default function PlayLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {children}
      <PlayCompanion />
    </>
  )
}
