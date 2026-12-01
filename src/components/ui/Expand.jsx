// Smooth expand / collapse (MOTION.md pattern 1): grid rows 0fr ↔ 1fr with a
// content fade (CSS in index.css). Content stays mounted; closed = inert.
export default function Expand({ open, children, className }) {
  return (
    <div className={['expand', className].filter(Boolean).join(' ')} data-open={open ? 'true' : 'false'} inert={!open || undefined}>
      <div>{children}</div>
    </div>
  )
}
