// QR code drawing and scanning pull in two libraries; load them only when a QR is actually shown.
import { lazy, Suspense, type ComponentProps } from 'react';

const QrCodeImpl = lazy(() => import('./QrCode').then((m) => ({ default: m.QrCode })));
const QrScannerImpl = lazy(() => import('./QrScanner').then((m) => ({ default: m.QrScanner })));

export function QrCode(props: ComponentProps<typeof QrCodeImpl>) {
  return <Suspense fallback={<div className="qr-skel" style={{ width: props.size ?? 208, height: props.size ?? 208 }} aria-hidden="true" />}><QrCodeImpl {...props} /></Suspense>;
}
export function QrScanner(props: ComponentProps<typeof QrScannerImpl>) {
  return <Suspense fallback={null}><QrScannerImpl {...props} /></Suspense>;
}
