import { useEffect, useRef, useState } from 'react'
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode'

interface QrScannerProps {
  onScan: (code: string) => void
  onError: (message: string) => void
}

function extractGameCode(text: string): string | null {
  const trimmed = text.trim()
  try {
    const url = new URL(trimmed)
    const code = url.searchParams.get('code')
    if (code) {
      const normalized = code.trim().toUpperCase()
      if (/^[A-Z0-9]{6}$/.test(normalized)) return normalized
    }
  } catch {
    // Continue with the raw text for manually generated QR codes.
  }

  const code = trimmed.toUpperCase()
  return /^[A-Z0-9]{6}$/.test(code) ? code : null
}

export function QrScanner({ onScan, onError }: QrScannerProps) {
  const scannerRef = useRef<Html5Qrcode | null>(null)
  const [scanning, setScanning] = useState(false)
  const [scanned, setScanned] = useState(false)

  useEffect(() => {
    return () => {
      const scanner = scannerRef.current
      if (scanner?.isScanning) {
        void scanner.stop()
          .then(() => scanner.clear())
          .catch((caught) => onError(caught instanceof Error ? caught.message : 'Could not stop QR scanner'))
      } else {
        scanner?.clear()
      }
    }
  }, [onError])

  async function startScanning() {
    setScanned(false)
    const scanner = scannerRef.current ?? new Html5Qrcode('qr-reader', {
      formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
      verbose: false
    })
    scannerRef.current = scanner

    try {
      await scanner.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 250, height: 250 }, aspectRatio: 1 },
        (decodedText) => {
          const code = extractGameCode(decodedText)
          if (!code) {
            onError('QR code is not a Boundary Tag join link')
            return
          }
          setScanned(true)
          setScanning(false)
          onScan(code)
          void scanner.stop()
            .then(() => scanner.clear())
            .catch((caught) => onError(caught instanceof Error ? caught.message : 'Could not stop QR scanner'))
        },
        undefined
      )
      setScanning(true)
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : 'Could not start QR scanner'
      onError(message)
    }
  }

  return (
    <div className="scanner">
      <div id="qr-reader" />
      <button type="button" className="secondary" disabled={scanning} onClick={() => void startScanning()}>
        {scanning ? 'Scanning…' : 'Scan QR code'}
      </button>
      {scanned && <p className="muted" role="status">QR code scanned. Enter your player name, then join.</p>}
    </div>
  )
}
