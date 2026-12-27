import { useEffect, useState, type RefObject } from 'react';

interface SelectionProps {
  pane: RefObject<HTMLElement | null>;
  onQuote: (id: string, text: string) => boolean;
}

/** One listener per chat, independent of the number of answers. Never quote
 * another message, a code toolbar or an interactive citation. */
export function QuoteSelection({ pane, onQuote }: SelectionProps) {
  const [passage, setPassage] = useState<{ id: string; text: string }>();
  useEffect(() => {
    function changed() {
      const selection = window.getSelection();
      if (selection?.rangeCount === 1 && !selection.isCollapsed) {
        const range = selection.getRangeAt(0);
        const node = range.commonAncestorContainer;
        const body = (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>('[data-wf-answer]');
        const id = body?.dataset.wfAnswer;
        if (id && pane.current?.contains(body)
          && !Array.from(body.querySelectorAll('button,.wf-code-toolbar')).some(el => range.intersectsNode(el))) {
          const text = selection.toString();
          if (text.trim()) {
            setPassage({ id, text });
            return;
          }
        }
      }
      setPassage(undefined);
    }
    document.addEventListener('selectionchange', changed);
    return () => document.removeEventListener('selectionchange', changed);
  }, [pane]);

  return passage && (
    <button type="button" className="wf-btn wf-btn-sm wf-btn-outlined wf-ask"
      onMouseDown={event => event.preventDefault()}
      onClick={() => onQuote(passage.id, passage.text)}>
      Ask about selection
    </button>
  );
}
