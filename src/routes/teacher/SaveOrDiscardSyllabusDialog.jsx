import { ink } from '@/theme'
import Button from '@/components/ui/Button'
import Modal from '@/components/ui/Modal'

/**
 * Asked when a teacher leaves the syllabus editor with something to lose
 * (syllabusLeave.js decides when, and `choice` carries the words). Three ways
 * out, so it is its own modal rather than confirmDialog, which answers yes or
 * no. Same look as the quiz editor's Save This Quiz? popup.
 *
 * `busy` is 'save' or 'discard' while that choice is being carried out; every
 * button is locked then, so a second click cannot race the first.
 */
export default function SaveOrDiscardSyllabusDialog({ open, choice, busy = null, onSave, onDiscard, onStay }) {
  if (!choice) return null
  const locked = !!busy
  return (
    <Modal
      open={open}
      onClose={() => { if (!locked) onStay() }}
      closeOnBackdrop={!locked}
      title={choice.title}
      size="md"
      showClose={false}
      footer={
        <>
          <Button variant="quiet" radius={12} onClick={onStay} disabled={locked} style={{ flex: 1 }}>
            {choice.stayLabel}
          </Button>
          <Button variant="danger" radius={12} onClick={onDiscard} disabled={locked} style={{ flex: 1 }}>
            {busy === 'discard' ? 'Discarding…' : choice.discardLabel}
          </Button>
          <Button variant="primary" radius={12} onClick={onSave} disabled={locked} autoFocus style={{ flex: 1 }}>
            {busy === 'save' ? 'Saving…' : choice.saveLabel}
          </Button>
        </>
      }
    >
      <p style={{ margin: 0, color: ink, lineHeight: 1.55 }}>{choice.message}</p>
    </Modal>
  )
}
