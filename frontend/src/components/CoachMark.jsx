// Telos: the Coach's face — the Telos mark on a cobalt disc (docs/dev/TELOS.md). The built-in
// coaches have no portraits any more: the Coach, the App guide and the Coach between sets all
// wear the brand. A coach someone made themselves keeps the picture they gave it.
export default function CoachMark({ size, className = '' }) {
  return <span className={'coach-mark ' + className} style={size ? { width: size, height: size } : undefined} aria-hidden="true">
    <svg viewBox="0 0 32 32"><circle cx="16" cy="16" r="11" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeDasharray="54 69.1" transform="rotate(-90 16 16)" /><circle cx="9.04" cy="7.49" r="2.6" fill="currentColor" /></svg>
  </span>
}
