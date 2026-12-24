import { useEffect, useRef, useState } from 'react'
import './css/forms.css'
import './css/touch-forms.css'

// The browser's own barcode reader (Chrome, Edge, Safari 17+ on phones). TypeScript's DOM types do not know it yet.
interface Detected { rawValue: string }
interface Detector { detect(source: CanvasImageSource | Blob | ImageData): Promise<Detected[]> }
type DetectorCtor = new (opts?: { formats?: string[] }) => Detector
const detectorCtor = (): DetectorCtor | undefined => (typeof window !== 'undefined' ? (window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector : undefined)

/** Can this browser read barcodes at all (live or from a photo)? */
export const canScan = () => !!detectorCtor()
const canLiveScan = () => canScan() && typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia

/**
 * A small window that reads a barcode or QR code: live from the camera when the browser allows it, otherwise from a photo taken
 * with the camera button, and when neither works it says so. The first code read is handed back and the window closes.
 */
export function Scan({ onResult, onClose }: { onResult: (text: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const file = useRef<HTMLInputElement>(null)
  const [mode] = useState<'live' | 'photo' | 'none'>(() => (canLiveScan() ? 'live' : canScan() ? 'photo' : 'none'))
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const done = useRef(false)
  const finish = (text: string) => { if (done.current) return; done.current = true; onResult(text); onClose() }

  useEffect(() => {
    if (mode !== 'live') return
    const Ctor = detectorCtor()
    if (!Ctor) return
    let stream: MediaStream | undefined, timer = 0, stopped = false
    const detector = new Ctor()
    const tick = async () => {
      if (stopped || done.current) return
      const v = video.current
      if (v && v.readyState >= 2) {
        try { const found = await detector.detect(v); const hit = found.find((f) => f.rawValue); if (hit) { finish(hit.rawValue); return } }
        catch { /* a frame that could not be read: try the next one */ }
      }
      timer = window.setTimeout(tick, 150)
    }
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
      .then((s) => { if (stopped) { s.getTracks().forEach((t) => t.stop()); return } stream = s; if (video.current) { video.current.srcObject = s; void video.current.play().catch(() => {}) } tick() })
      .catch((e: Error) => setErr(e.name === 'NotAllowedError' ? 'The camera was not allowed. You can still take a photo of the code below.' : 'The camera could not be opened. You can still take a photo of the code below.'))
    // always let go of the camera when the window closes
    return () => { stopped = true; window.clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode])

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    document.addEventListener('keydown', k, true)
    return () => document.removeEventListener('keydown', k, true)
  }, [onClose])

  const fromPhoto = async (f: File | undefined) => {
    if (!f) return
    const Ctor = detectorCtor()
    if (!Ctor) return
    setBusy(true); setErr('')
    try {
      const bmp = await createImageBitmap(f)
      const found = await new Ctor().detect(bmp)
      const hit = found.find((x) => x.rawValue)
      if (hit) finish(hit.rawValue); else setErr('No code was found in that photo. Hold the camera closer and try again.')
    } catch { setErr('That photo could not be read. Try again.') }
    finally { setBusy(false) }
  }

  return (
    <div className="scan-bg" onClick={(e) => { e.stopPropagation(); onClose() }}>
      <div className="scan" role="dialog" aria-label="Scan a code" onClick={(e) => e.stopPropagation()}>
        <header><b>Scan a barcode or QR code</b><button type="button" onClick={onClose} aria-label="Close">✕</button></header>
        {mode === 'live' && !err && (
          <>
            <div className="scan-frame"><video ref={video} muted playsInline /></div>
            <div className="scan-msg">Point the camera at the code. It is read as soon as it is in view.</div>
          </>
        )}
        {mode === 'none' && <div className="scan-msg">Scanning is not supported in this browser. Type the number in instead, or try Chrome or Safari on a phone.</div>}
        {err && <div className="scan-err">{err}</div>}
        {mode !== 'none' && (mode === 'photo' || err) && (
          <div className="scan-msg">
            <button type="button" disabled={busy} onClick={() => file.current?.click()}>{busy ? 'Reading…' : '📷 Take a photo of the code'}</button>
            <input ref={file} type="file" accept="image/*" capture="environment" style={{ display: 'none' }} onChange={(e) => { void fromPhoto(e.target.files?.[0]); e.target.value = '' }} />
          </div>
        )}
        <footer><button type="button" onClick={onClose}>Cancel</button></footer>
      </div>
    </div>
  )
}

/** The "Scan" button that sits beside a text or number box; the code read goes into the box. */
export function ScanButton({ onResult, disabled }: { onResult: (text: string) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" disabled={disabled} title="Scan a barcode or QR code" onClick={(e) => { e.stopPropagation(); setOpen(true) }}>▦ Scan</button>
      {open && <Scan onResult={onResult} onClose={() => setOpen(false)} />}
    </>
  )
}
