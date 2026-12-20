import { useEffect, useRef, useState } from 'react'
import { Html5QrcodeScanner, Html5QrcodeScanType } from 'html5-qrcode'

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
      const normalized = code.trim()
      if (/^\d{6}$/.test(normalized)) return normalized
    }
  } catch {
    // Continue with raw text for manually generated QR codes.
  }

  return /^\d{6}$/.test(trimmed) ? trimmed : null
}

export function QrScanner({ onScan, onError }: QrScannerProps) {
  const onScanRef = useRef(onScan)
  const onErrorRef = useRef(onError)
  const [scanned, setScanned] = useState(false)

  useEffect(() => {
    onScanRef.current = onScan
  }, [onScan])

  useEffect(() => {
    onErrorRef.current = onError
  }, [onError])

  useEffect(() => {
    const scanner = new Html5QrcodeScanner(
      'qr-reader',
      {
        fps: 10,
        qrbox: { width: 250, height: 250 },
        rememberLastUsedCamera: true,
        supportedScanTypes: [Html5QrcodeScanType.SCAN_TYPE_CAMERA]
      },
      false
    )

    scanner.render(
      (decodedText) => {
        const code = extractGameCode(decodedText)
        if (!code) {
          onErrorRef.current('QR code is not a Boundary Tag join link')
          return
        }
        setScanned(true)
        onScanRef.current(code)
        void scanner.clear()
          .catch((caught) => onErrorRef.current(caught instanceof Error ? caught.message : 'Could not stop QR scanner'))
      },
      undefined
    )

    return () => {
      void scanner.clear()
        .catch((caught) => onErrorRef.current(caught instanceof Error ? caught.message : 'Could not stop QR scanner'))
    }
  }, [])

  return (
    <div className="scanner">
      <div id="qr-reader" />
      {scanned && <p className="muted" role="status">QR code scanned. Enter your player name, then join.</p>}
    </div>
  )
}
