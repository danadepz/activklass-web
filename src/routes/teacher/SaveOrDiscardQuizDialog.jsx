import { ink } from '@/theme'
import Button from '@/components/ui/Button'
import Modal from '@/components/ui/Modal'

/**
 * Asked when a teacher leaves a quiz they have just created or generated
 * without keeping it (quizLeaveGuard.js). Three ways out, so it is its own
 * modal rather than confirmDialog, which answers yes or no.
 *
 * `busy` is 'save' or 'discard' while that choice is being written; every
 * button is locked then, so a second click cannot race the first.
 */
export default function SaveOrDiscardQuizDialog({ open, busy = null, onSave, onDiscard, onStay }) {
  const locked = !!busy
  return (
    <Modal
      open={open}
      onClose={() => { if (!locked) onStay() }}
      closeOnBackdrop={!locked}
      title="Save This Quiz?"
      size="md"
      showClose={false}
      footer={
        <>
          <Button variant="quiet" radius={12} onClick={onStay} disabled={locked} style={{ flex: 1 }}>
            Keep Editing
          </Button>
          <Button variant="danger" radius={12} onClick={onDiscard} disabled={locked} style={{ flex: 1 }}>
            {busy === 'discard' ? 'Discarding…' : 'Discard'}
          </Button>
          <Button variant="primary" radius={12} onClick={onSave} disabled={locked} autoFocus style={{ flex: 1 }}>
            {busy === 'save' ? 'Saving…' : 'Save as Draft'}
          </Button>
        </>
      }
    >
      <p style={{ margin: 0, color: ink, lineHeight: 1.55 }}>
        This quiz is not in your drafts yet. Save as Draft keeps it, with any changes you made, so
        you can finish it later. Discard deletes it.
      </p>
    </Modal>
  )
}
