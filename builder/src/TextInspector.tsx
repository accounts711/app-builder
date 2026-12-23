import type { Block, BlockConfig } from './types'
import './css/theme.css'

/** The text element's settings: the words, Markdown on or off, and a callout style. `plain` (editor notes) hides the extras. */
export function TextInspector({ block, onChange, plain }: { block: Block; onChange: (b: Block) => void; plain?: boolean }) {
  const c = block.config
  const setC = (p: Partial<BlockConfig>) => onChange({ ...block, config: { ...c, ...p } })
  return (
    <div className="stack text-insp">
      <label>Text<textarea rows={plain ? 6 : 7} value={c.text ?? ''} onChange={(e) => setC({ text: e.target.value })} /></label>
      {!plain && (
        <>
          <label className="check"><input type="checkbox" checked={c.markdown ?? false} onChange={(e) => setC({ markdown: e.target.checked || undefined })} />Format as Markdown</label>
          <label>Show as a callout
            <select value={c.callout ?? ''} onChange={(e) => setC({ callout: (e.target.value || undefined) as BlockConfig['callout'] })}>
              <option value="">No, plain text</option>
              <option value="info">Info (blue)</option>
              <option value="warning">Warning (amber)</option>
              <option value="success">Success (green)</option>
            </select>
          </label>
        </>
      )}
      <small className="md-help">
        {plain ? 'Notes take Markdown: ' : c.markdown ? 'Markdown: ' : 'Tick “Format as Markdown” to use: '}
        <code># Heading</code> <code>## Smaller</code> <code>**bold**</code> <code>*italic*</code> <code>- bullet</code> <code>1. numbered</code> <code>[link](https://…)</code> <code>`code`</code> <code>==pill==</code> <code>==green: On track==</code> (or amber, red, blue). Emoji work as they are. A blank line starts a new paragraph.
      </small>
    </div>
  )
}
