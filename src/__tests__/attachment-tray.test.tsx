import '@testing-library/jest-dom/vitest';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useLayoutEffect, useState } from 'react';

// jsdom lacks image decoding. Browser tests verify real PNG bytes and pixels.
vi.mock('../services/imageReview', async () => import('./imageReviewFixture'));

const apiMocks = vi.hoisted(() => ({
  uploadChatAttachment: vi.fn(),
}));

vi.mock('../services/api', async importOriginal => {
  const actual = await importOriginal<typeof import('../services/api')>();
  return {
    ...actual,
    ChatAPI: {
      ...actual.ChatAPI,
      uploadChatAttachment: apiMocks.uploadChatAttachment,
    },
  };
});

import { AttachmentTray } from '../components/AttachmentTray';
import type { ChatAttachment } from '../services/api';
import type { DiagnosticAttachmentCapability } from '../services/diagnosticFiles';
import { readDiagnosticFile } from '../services/diagnosticFiles';


interface HarnessProps {
  initial?: ChatAttachment[];
  signedIn?: boolean;
  compact?: boolean;
  onBusyChange?: (busy: boolean) => void;
  onRemoveAttachment?: (attachment: ChatAttachment) => void | Promise<void>;
  diagnosticCapability?: DiagnosticAttachmentCapability;
  conversationId?: string;
  initialDraft?: string;
  maxMessageBytes?: number;
}

const Harness = ({
  initial = [],
  signedIn = true,
  compact = false,
  onBusyChange,
  onRemoveAttachment,
  diagnosticCapability,
  conversationId = 'conv_current',
  initialDraft = '',
  maxMessageBytes,
}: HarnessProps) => {
  const [attachments, setAttachments] = useState(initial);
  const [draft, setDraft] = useState(initialDraft);
  return (
    <>
      <div className={compact ? 'wf-composer-shell' : undefined}>
        <AttachmentTray
          compact={compact}
          signedIn={signedIn}
          conversationId={conversationId}
          attachments={attachments}
          onChange={setAttachments}
          onBusyChange={onBusyChange}
          onRemoveAttachment={onRemoveAttachment}
          diagnosticCapability={diagnosticCapability}
          maxMessageBytes={maxMessageBytes}
        />
        {compact && <textarea aria-label="Composer text" value={draft} onChange={event => setDraft(event.target.value)} />}
      </div>
    </>
  );
};

const attachment = (overrides: Partial<ChatAttachment> = {}): ChatAttachment => ({
  id: 'att_1234567890abcdef1234567890abcdef',
  name: 'report.txt',
  mime: 'text/plain',
  size: 12,
  expires_at: Date.now() + 60_000,
  ...overrides,
});

const diagnostics: DiagnosticAttachmentCapability = {
  enabled: true,
  maxAttachments: 4,
  maxImageBytes: 8 * 1024 * 1024,
  maxTextFileBytes: 1024 * 1024,
  maxTotalTextBytes: 131072,
  maxTotalImageBytes: 16 * 1024 * 1024,
};

beforeEach(() => {
  apiMocks.uploadChatAttachment.mockReset();
});

afterEach(() => cleanup());

describe('AttachmentTray', () => {
  it.each([false, true])('a drop during a change to disabled=%s sees the displayed state', async disabled => {
    const sample = new File(['OK'], 'current.txt', { type: 'text/plain' });
    apiMocks.uploadChatAttachment.mockResolvedValue({ success: true, attachment: attachment({ name: sample.name }) });
    function Boundary({ active }: { active: boolean }) {
      const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
      // Dispatch at commit, before passive effects, as when another file
      // arrives just as a busy tray becomes available or a send begins.
      useLayoutEffect(() => {
        if (!active) return;
        const drop = new Event('drop', { bubbles: true, cancelable: true });
        Object.defineProperty(drop, 'dataTransfer', { value: { files: [sample] } });
        screen.getByRole('region', { name: 'File attachment drop zone' }).dispatchEvent(drop);
      }, [active]);
      return <AttachmentTray signedIn disabled={active ? disabled : !disabled} attachments={attachments} onChange={setAttachments} />;
    }
    const { rerender } = render(<Boundary active={false} />);
    rerender(<Boundary active />);
    expect(apiMocks.uploadChatAttachment).toHaveBeenCalledTimes(disabled ? 0 : 1);
    if (!disabled) expect(await screen.findByText(/current\.txt ·/)).toBeInTheDocument();
  });

  it('holds mixed uploads until image approval and exposes only server-issued handles', async () => {
    const first = attachment();
    const second = attachment({
      id: 'att_abcdefabcdefabcdefabcdefabcdefab',
      name: 'screen.png',
      mime: 'image/png',
      size: 2048,
    });
    apiMocks.uploadChatAttachment
      .mockResolvedValueOnce({ success: true, attachment: first })
      .mockResolvedValueOnce({ success: true, attachment: second });
    const busyChanges = vi.fn();
    const { container } = render(<Harness onBusyChange={busyChanges} />);
    const input = container.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input).not.toBeNull();

    const files = [
      new File(['diagnostic'], 'report.txt', { type: 'text/plain' }),
      new File(['image'], 'screen.png', { type: 'image/png' }),
    ];
    fireEvent.change(input!, { target: { files } });
    await screen.findByRole('img', { name: 'Image preview' });
    expect(apiMocks.uploadChatAttachment).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Upload selected files' }));
    expect(await screen.findByText(/report\.txt · 12 B/)).toBeInTheDocument();
    expect(await screen.findByText(/screen\.png · 2 KB/)).toBeInTheDocument();
    expect(apiMocks.uploadChatAttachment).toHaveBeenCalledTimes(2);
    expect(apiMocks.uploadChatAttachment).toHaveBeenNthCalledWith(1, files[0], expect.objectContaining({
      conversationId: 'conv_current',
      signal: expect.any(AbortSignal),
    }));
    expect(apiMocks.uploadChatAttachment.mock.calls[1][0]).not.toBe(files[1]);
    expect(apiMocks.uploadChatAttachment.mock.calls[1][0].name).toBe('reviewed-image-1.png');
    expect(busyChanges).toHaveBeenNthCalledWith(1, true);
    expect(busyChanges).toHaveBeenLastCalledWith(false);
  });

  it('supports paste and drop while rejecting unsupported or oversized files locally', async () => {
    const pasted = attachment({ name: 'pasted.json', mime: 'application/json' });
    const dropped = attachment({
      id: 'att_ffffffffffffffffffffffffffffffff',
      name: 'dropped.webp',
      mime: 'image/webp',
    });
    apiMocks.uploadChatAttachment
      .mockResolvedValueOnce({ success: true, attachment: pasted })
      .mockResolvedValueOnce({ success: true, attachment: dropped });
    render(<Harness />);
    const region = screen.getByRole('region', { name: 'File attachment drop zone' });

    const pastedFile = new File(['{}'], 'pasted.json', { type: 'application/json' });
    fireEvent.paste(region, {
      clipboardData: {
        items: [{ kind: 'file', getAsFile: () => pastedFile }],
      },
    });
    expect(await screen.findByText(/pasted\.json · 12 B/)).toBeInTheDocument();

    const droppedFile = new File(['image'], 'dropped.webp', { type: 'image/webp' });
    fireEvent.drop(region, { dataTransfer: { files: [droppedFile] } });
    await screen.findByRole('img', { name: 'Image preview' });
    expect(apiMocks.uploadChatAttachment).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Upload reviewed image' }));
    expect(await screen.findByText(/dropped\.webp · 12 B/)).toBeInTheDocument();

    const unsupported = new File(['pdf'], 'manual.pdf', { type: 'application/pdf' });
    fireEvent.drop(region, { dataTransfer: { files: [unsupported] } });
    expect(await screen.findByRole('alert')).toHaveTextContent('choose a JPG, PNG, WebP, TXT, CSV, or JSON');

    const oversized = new File(
      [new Uint8Array(1024 * 1024 + 1)],
      'oversized.txt',
      { type: 'text/plain' },
    );
    fireEvent.drop(region, { dataTransfer: { files: [oversized] } });
    expect(await screen.findByRole('alert')).toHaveTextContent('text files must be 1 MB or smaller');
    expect(apiMocks.uploadChatAttachment).toHaveBeenCalledTimes(2);
  });

  it('rejects MIME/extension mismatches locally in both directions', async () => {
    render(<Harness />);
    const region = screen.getByRole('region', { name: 'File attachment drop zone' });

    const textAsImage = new File([new Uint8Array(2 * 1024 * 1024)], 'notes.png', { type: 'text/plain' });
    fireEvent.drop(region, { dataTransfer: { files: [textAsImage] } });
    expect(await screen.findByRole('alert')).toHaveTextContent(/mismatch/);
    expect(apiMocks.uploadChatAttachment).not.toHaveBeenCalled();

    const imageAsText = new File(['image'], 'photo.txt', { type: 'image/png' });
    fireEvent.drop(region, { dataTransfer: { files: [imageAsText] } });
    expect(await screen.findByRole('alert')).toHaveTextContent(/mismatch/);
    expect(apiMocks.uploadChatAttachment).not.toHaveBeenCalled();
  });

  it('keeps files with only one type signal working', async () => {
    apiMocks.uploadChatAttachment.mockResolvedValue({ success: true, attachment: attachment() });
    const { container } = render(<Harness />);
    const input = container.querySelector<HTMLInputElement>('input[type="file"]');
    const extensionOnly = new File(['log'], 'only-extension.txt', { type: '' });
    fireEvent.change(input!, { target: { files: [extensionOnly] } });
    await waitFor(() => expect(apiMocks.uploadChatAttachment).toHaveBeenCalledTimes(1));
  });

  it('shows truthful queue progress while an upload is pending', async () => {
    let finishUpload: ((value: { success: true; attachment: ChatAttachment }) => void) | undefined;
    apiMocks.uploadChatAttachment.mockImplementation(() => new Promise(resolve => {
      finishUpload = resolve;
    }));
    const { container } = render(<Harness />);
    const input = container.querySelector<HTMLInputElement>('input[type="file"]');
    fireEvent.change(input!, {
      target: { files: [new File(['log'], 'pending.txt', { type: 'text/plain' })] },
    });

    expect(await screen.findByText(/Uploading 1 of 1: pending\.txt/)).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Attachment upload progress' })).toHaveAttribute('aria-valuenow', '0');

    finishUpload?.({ success: true, attachment: attachment({ name: 'pending.txt' }) });
    expect(await screen.findByText(/pending\.txt · 12 B/)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('progressbar')).not.toBeInTheDocument());
  });

  it('awaits server cleanup before removing a chip and preserves it on an in-use error', async () => {
    const onRemoveAttachment = vi.fn()
      .mockRejectedValueOnce(new Error('This file is linked to a support case.'))
      .mockResolvedValueOnce(undefined);
    render(<Harness initial={[attachment()]} onRemoveAttachment={onRemoveAttachment} />);

    fireEvent.click(screen.getByLabelText('Remove report.txt'));
    expect(await screen.findByRole('alert')).toHaveTextContent('linked to a support case');
    expect(screen.getByText(/report\.txt · 12 B/)).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Remove report.txt'));
    await waitFor(() => expect(screen.queryByText(/report\.txt · 12 B/)).not.toBeInTheDocument());
    expect(onRemoveAttachment).toHaveBeenCalledTimes(2);
  });

  it('keeps member-only controls unavailable to guests', () => {
    render(<Harness signedIn={false} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Sign in to attach');
    expect(screen.queryByRole('button', { name: 'Add files' })).not.toBeInTheDocument();
  });

  it('pastes copied spreadsheet cells as text, not as the picture that comes with them', () => {
    render(<Harness compact />);
    const picture = new File(['image'], 'image.png', { type: 'image/png' });
    const pasted = fireEvent.paste(screen.getByRole('textbox', { name: 'Composer text' }), {
      clipboardData: {
        types: ['text/plain', 'text/html', 'Files'],
        items: [{ kind: 'string' }, { kind: 'string' }, { kind: 'file', getAsFile: () => picture }],
        getData: () => 'A1\tB1',
      },
    });
    expect(pasted).toBe(true); // Not prevented, so the browser inserts the text.
    expect(apiMocks.uploadChatAttachment).not.toHaveBeenCalled();
  });

  it.each([
    ['a picture copied in Firefox, which comes with its address', ['text/plain', 'text/html', 'Files'], 'https://example.com/a.png'],
    ['a file copied in Finder, which comes with its name', ['text/plain', 'Files'], 'my picture.png'],
  ])('uploads %s', async (_name, types, text) => {
    render(<Harness compact />);
    const picture = new File(['image'], 'image.png', { type: 'image/png' });
    fireEvent.paste(screen.getByRole('textbox', { name: 'Composer text' }), {
      clipboardData: { types, items: [{ kind: 'string' }, { kind: 'file', getAsFile: () => picture }], getData: () => text },
    });
    await screen.findByRole('img', { name: 'Image preview' });
    expect(apiMocks.uploadChatAttachment).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Upload reviewed image' }));
    await waitFor(() => expect(apiMocks.uploadChatAttachment).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'reviewed-image-1.png', type: 'image/png' }), expect.anything()));
  });

  it('accepts paste and drop anywhere in the compact composer', async () => {
    apiMocks.uploadChatAttachment
      .mockResolvedValueOnce({ success: true, attachment: attachment({ name: 'pasted.png', mime: 'image/png' }) })
      .mockResolvedValueOnce({ success: true, attachment: attachment({ id: 'att_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', name: 'dropped.txt' }) });
    const { container } = render(<Harness compact />);
    const composer = container.querySelector<HTMLElement>('.wf-composer-shell')!;
    const textarea = screen.getByRole('textbox', { name: 'Composer text' });

    const pasted = new File(['image'], 'pasted.png', { type: 'image/png' });
    const pasteEvent = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(pasteEvent, 'clipboardData', {
      value: { items: [{ kind: 'file', getAsFile: () => pasted }] },
    });
    textarea.dispatchEvent(pasteEvent);
    await screen.findByRole('img', { name: 'Image preview' });
    expect(apiMocks.uploadChatAttachment).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Upload reviewed image' }));
    await waitFor(() => expect(apiMocks.uploadChatAttachment).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'reviewed-image-1.png' }),
      expect.objectContaining({ conversationId: 'conv_current' }),
    ));
    expect(await screen.findByLabelText('Attached files')).toHaveTextContent('pasted.png');

    const dropped = new File(['log'], 'dropped.txt', { type: 'text/plain' });
    const dropEvent = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(dropEvent, 'dataTransfer', { value: { files: [dropped] } });
    composer.dispatchEvent(dropEvent);
    expect(await screen.findByLabelText('Attached files')).toHaveTextContent('dropped.txt');
    expect(apiMocks.uploadChatAttachment).toHaveBeenCalledTimes(2);
  });

  it('leaves dragged text to the browser', () => {
    const { container } = render(<Harness compact />);
    const composer = container.querySelector<HTMLElement>('.wf-composer-shell')!;
    const drag = (type: string, types: string[]) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'dataTransfer', { value: { types, files: [] } });
      composer.dispatchEvent(event);
      return event.defaultPrevented;
    };
    for (const type of ['dragenter', 'dragover', 'dragleave', 'drop']) {
      expect(drag(type, ['text/plain', 'text/html'])).toBe(false);
      expect(drag(type, ['Files'])).toBe(true);
    }
  });

  it('offers long pasted text for explicit review and lets the user select it after success', async () => {
    apiMocks.uploadChatAttachment.mockResolvedValue({ success: true, attachment: attachment({ name: 'pasted-diagnostic.txt.reviewed.txt' }) });
    render(<Harness compact diagnosticCapability={diagnostics} initialDraft="prefix suffix" maxMessageBytes={16} />);
    const textarea = screen.getByRole('textbox', { name: 'Composer text' }) as HTMLTextAreaElement;
    textarea.setSelectionRange(7, 7);
    const pasted = 'password=secret\nWindows error';
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: { items: [], getData: () => pasted } });
    fireEvent(textarea, event);
    expect(event.defaultPrevented).toBe(false);
    // jsdom does not carry out the browser's default paste insertion.
    const expected = `prefix ${pasted}suffix`;
    fireEvent.change(textarea, { target: { value: expected } });
    expect(screen.getByRole('button', { name: 'Review pasted text' })).toBeInTheDocument();
    expect(apiMocks.uploadChatAttachment).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Review pasted text' }));
    expect(await screen.findByRole('textbox', { name: 'Reviewed text for pasted-diagnostic.txt' })).toHaveValue(pasted);
    fireEvent.click(screen.getByRole('button', { name: 'Apply 1 suggested redactions to pasted-diagnostic.txt' }));
    expect(textarea).toHaveValue(expected);
    expect(apiMocks.uploadChatAttachment).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Upload reviewed selection' }));
    await screen.findByRole('button', { name: 'Select pasted text' });
    expect(screen.getByText(/Diagnostic attached\. The original text remains/).closest('[role="status"]')).toBeInTheDocument();
    expect(textarea).toHaveValue(expected);
    fireEvent.click(await screen.findByRole('button', { name: 'Select pasted text' }));
    expect(textarea).toHaveFocus();
    expect(textarea.selectionStart).toBe(7);
    expect(textarea.selectionEnd).toBe(7 + pasted.length);
    expect(textarea).toHaveValue(expected);
    const uploaded = apiMocks.uploadChatAttachment.mock.calls[0]![0] as File;
    expect(await readDiagnosticFile(uploaded, 1024 * 1024)).toBe('password=[REDACTED]\nWindows error');
    fireEvent.click(screen.getByLabelText('Remove pasted-diagnostic.txt.reviewed.txt'));
    await waitFor(() => expect(screen.queryByLabelText('Attached files')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Select pasted text' }));
    expect(screen.getByText(/uploaded diagnostic is no longer available/)).toBeInTheDocument();
    expect(textarea).toHaveValue(expected);
  });

  it('preserves the pasted draft on cancelled review and upload failure', async () => {
    apiMocks.uploadChatAttachment.mockRejectedValue(new Error('Upload unavailable'));
    render(<Harness compact diagnosticCapability={diagnostics} maxMessageBytes={4} />);
    const textarea = screen.getByRole('textbox', { name: 'Composer text' }) as HTMLTextAreaElement;
    fireEvent.paste(textarea, { clipboardData: { items: [], getData: () => 'long diagnostic' } });
    fireEvent.change(textarea, { target: { value: 'long diagnostic' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review pasted text' }));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel review' }));
    expect(textarea).toHaveValue('long diagnostic');
    expect(apiMocks.uploadChatAttachment).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Review pasted text' }));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: 'Upload reviewed selection' }));
    expect(await screen.findByText(/Upload unavailable/)).toBeInTheDocument();
    expect(textarea).toHaveValue('long diagnostic');
    expect(screen.queryByRole('button', { name: 'Select pasted text' })).not.toBeInTheDocument();
  });

  it('never removes later edits and offers no conversion without reviewed-upload capability', async () => {
    let finish: ((result: { success: true; attachment: ChatAttachment }) => void) | undefined;
    apiMocks.uploadChatAttachment.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const { rerender } = render(<Harness compact diagnosticCapability={diagnostics} maxMessageBytes={4} />);
    const textarea = screen.getByRole('textbox', { name: 'Composer text' }) as HTMLTextAreaElement;
    fireEvent.paste(textarea, { clipboardData: { items: [], getData: () => 'long diagnostic' } });
    fireEvent.change(textarea, { target: { value: 'long diagnostic' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review pasted text' }));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: 'Upload reviewed selection' }));
    fireEvent.change(textarea, { target: { value: 'long diagnostic plus later edits' } });
    finish?.({ success: true, attachment: attachment() });
    await waitFor(() => expect(screen.getByLabelText('Attached files')).toBeInTheDocument());
    expect(textarea).toHaveValue('long diagnostic plus later edits');
    fireEvent.click(await screen.findByRole('button', { name: 'Select pasted text' }));
    expect(await screen.findByText(/The draft changed after the upload/)).toBeInTheDocument();
    expect(textarea).toHaveValue('long diagnostic plus later edits');

    rerender(<Harness compact maxMessageBytes={4} />);
    fireEvent.paste(textarea, { clipboardData: { items: [], getData: () => 'second long diagnostic' } });
    expect(screen.queryByRole('button', { name: 'Review pasted text' })).not.toBeInTheDocument();
  });

  it('compares normalized textarea line endings while preserving the Windows clipboard text for review', async () => {
    apiMocks.uploadChatAttachment.mockResolvedValue({ success: true, attachment: attachment() });
    render(<Harness compact diagnosticCapability={diagnostics} maxMessageBytes={4} />);
    const textarea = screen.getByRole('textbox', { name: 'Composer text' }) as HTMLTextAreaElement;
    fireEvent.paste(textarea, { clipboardData: { items: [], getData: () => 'line one\r\nline two' } });
    fireEvent.change(textarea, { target: { value: 'line one\nline two' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review pasted text' }));
    expect(await screen.findByRole('textbox', { name: 'Reviewed text for pasted-diagnostic.txt' })).toHaveValue('line one\nline two');
    fireEvent.click(screen.getByRole('button', { name: 'Upload reviewed selection' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Select pasted text' }));
    expect(textarea.selectionStart).toBe(0);
    expect(textarea.selectionEnd).toBe('line one\nline two'.length);
  });

  it('leaves pastes untouched for guests and below-limit messages', () => {
    const { rerender } = render(<Harness compact signedIn={false} diagnosticCapability={diagnostics} maxMessageBytes={4} />);
    let textarea = screen.getByRole('textbox', { name: 'Composer text' });
    const guestPaste = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(guestPaste, 'clipboardData', { value: { items: [], getData: () => 'long diagnostic' } });
    fireEvent(textarea, guestPaste);
    expect(guestPaste.defaultPrevented).toBe(false);
    expect(screen.queryByRole('button', { name: 'Review pasted text' })).not.toBeInTheDocument();
    rerender(<Harness compact diagnosticCapability={diagnostics} maxMessageBytes={4} />);
    textarea = screen.getByRole('textbox', { name: 'Composer text' });
    fireEvent.paste(textarea, { clipboardData: { items: [], getData: () => 'short'.slice(0, 4) } });
    expect(screen.queryByRole('button', { name: 'Review pasted text' })).not.toBeInTheDocument();
    expect(apiMocks.uploadChatAttachment).not.toHaveBeenCalled();
  });

  it('withdraws a paste offer if reviewed diagnostic capability is revoked', () => {
    const { rerender } = render(<Harness compact diagnosticCapability={diagnostics} maxMessageBytes={4} />);
    const textarea = screen.getByRole('textbox', { name: 'Composer text' });
    fireEvent.paste(textarea, { clipboardData: { items: [], getData: () => 'long diagnostic' } });
    fireEvent.change(textarea, { target: { value: 'long diagnostic' } });
    expect(screen.getByRole('button', { name: 'Review pasted text' })).toBeInTheDocument();
    rerender(<Harness compact maxMessageBytes={4} />);
    expect(screen.queryByRole('button', { name: 'Review pasted text' })).not.toBeInTheDocument();
    expect(textarea).toHaveValue('long diagnostic');
    expect(apiMocks.uploadChatAttachment).not.toHaveBeenCalled();
  });

  it('clears the select-paste action when switching conversations', async () => {
    apiMocks.uploadChatAttachment.mockResolvedValue({ success: true, attachment: attachment() });
    const { rerender } = render(<Harness compact diagnosticCapability={diagnostics} maxMessageBytes={4} conversationId="conv_a" />);
    const textarea = screen.getByRole('textbox', { name: 'Composer text' });
    fireEvent.paste(textarea, { clipboardData: { items: [], getData: () => 'long diagnostic' } });
    fireEvent.change(textarea, { target: { value: 'long diagnostic' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review pasted text' }));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: 'Upload reviewed selection' }));
    await screen.findByRole('button', { name: 'Select pasted text' });
    rerender(<Harness compact diagnosticCapability={diagnostics} maxMessageBytes={4} conversationId="conv_b" />);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Select pasted text' })).not.toBeInTheDocument());
    expect(textarea).toHaveValue('long diagnostic');
  });

  it('keeps the maximum compact attachment set in one horizontally scrollable row', () => {
    const attachments = Array.from({ length: 8 }, (_, index) => attachment({
      id: `att_${String(index).padStart(32, 'a')}`,
      name: `long-diagnostic-file-${index}.txt`,
    }));
    render(
      <div id="react-chat-container">
        <style>{readFileSync('src/App.css', 'utf8')}</style>
        <Harness compact initial={attachments} />
      </div>,
    );

    const row = screen.getByLabelText('Attached files');
    expect(row.children).toHaveLength(8);
    expect(window.getComputedStyle(row).display).toBe('flex');
    expect(window.getComputedStyle(row).flexWrap).toBe('nowrap');
    expect(window.getComputedStyle(row).overflowX).toBe('auto');
  });

  it('reviews local text, explicitly applies redactions and uploads only the edited UTF-8 derivative', async () => {
    apiMocks.uploadChatAttachment.mockResolvedValue({ success: true, attachment: attachment({ name: 'report.log.reviewed.txt' }) });
    const busyChanges = vi.fn();
    render(<Harness diagnosticCapability={diagnostics} onBusyChange={busyChanges} />);
    fireEvent.drop(screen.getByRole('region', { name: 'File attachment drop zone' }), {
      dataTransfer: { files: [new File(['password=secret\nWindows build 26100'], 'report.log', { type: 'text/plain' })] },
    });
    expect(await screen.findByRole('dialog', { name: 'Review diagnostic files' })).toBeInTheDocument();
    expect(apiMocks.uploadChatAttachment).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox', { name: 'Reviewed text for report.log' })).toHaveValue('password=secret\nWindows build 26100');
    fireEvent.click(screen.getByRole('button', { name: 'Apply 1 suggested redactions to report.log' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Reviewed text for report.log' }), { target: { value: 'password=[REDACTED]\nWindows build 26100\nReviewed note' } });
    expect(screen.getByLabelText('Numbered uploaded lines for report.log')).toHaveTextContent('3 Reviewed note');
    fireEvent.click(screen.getByRole('button', { name: 'Upload reviewed selection' }));
    await waitFor(() => expect(apiMocks.uploadChatAttachment).toHaveBeenCalledTimes(1));
    const uploaded = apiMocks.uploadChatAttachment.mock.calls[0]![0] as File;
    expect(uploaded.name).toBe('report.log.reviewed.txt');
    expect(await readDiagnosticFile(uploaded, 1024 * 1024)).toBe('password=[REDACTED]\nWindows build 26100\nReviewed note');
    await waitFor(() => expect(busyChanges).toHaveBeenLastCalledWith(false));
  });

  it('cancels review without uploading or changing existing handles', async () => {
    const busyChanges = vi.fn();
    render(<Harness initial={[attachment()]} diagnosticCapability={diagnostics} onBusyChange={busyChanges} />);
    fireEvent.drop(screen.getByRole('region', { name: 'File attachment drop zone' }), {
      dataTransfer: { files: [new File(['<report>local only</report>'], 'report.xml', { type: 'text/xml' })] },
    });
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel review' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByLabelText('Attached files')).toHaveTextContent('report.txt');
    expect(apiMocks.uploadChatAttachment).not.toHaveBeenCalled();
    expect(busyChanges).toHaveBeenLastCalledWith(false);
  });

  it('rejects binary NFO before review and keeps the exact omitted filename visible', async () => {
    render(<Harness diagnosticCapability={diagnostics} />);
    fireEvent.drop(screen.getByRole('region', { name: 'File attachment drop zone' }), {
      dataTransfer: { files: [new File([new Uint8Array([0x4d, 0x5a, 0, 0])], 'private.nfo', { type: 'application/octet-stream' })] },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(/private\.nfo:.*binary file/);
    expect(apiMocks.uploadChatAttachment).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('blocks combined text oversize until the user edits it, with no truncation', async () => {
    apiMocks.uploadChatAttachment.mockResolvedValue({ success: true, attachment: attachment({ id: 'att_cccccccccccccccccccccccccccccccc', name: 'large.log.reviewed.txt' }) });
    render(<Harness initial={[attachment({ size: 131060 })]} diagnosticCapability={diagnostics} />);
    fireEvent.drop(screen.getByRole('region', { name: 'File attachment drop zone' }), {
      dataTransfer: { files: [new File(['x'.repeat(100)], 'large.log', { type: 'text/plain' })] },
    });
    await screen.findByRole('dialog');
    expect(screen.getByRole('alert')).toHaveTextContent(/Selected text totals.*no text will be truncated/);
    expect(screen.getByRole('button', { name: 'Upload reviewed selection' })).toBeDisabled();
    expect(screen.getByRole('textbox', { name: 'Reviewed text for large.log' })).toHaveValue('x'.repeat(100));
    fireEvent.change(screen.getByRole('textbox', { name: 'Reviewed text for large.log' }), { target: { value: 'x'.repeat(12) } });
    expect(screen.getByRole('button', { name: 'Upload reviewed selection' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Upload reviewed selection' }));
    await waitFor(() => expect(apiMocks.uploadChatAttachment).toHaveBeenCalledTimes(1));
    expect((apiMocks.uploadChatAttachment.mock.calls[0]![0] as File).size).toBe(12);
  });

  it('enforces the four-file turn limit through explicit selection and reports exclusions', async () => {
    apiMocks.uploadChatAttachment.mockResolvedValue({ success: true, attachment: attachment({ name: 'included.txt' }) });
    render(<Harness initial={Array.from({ length: 3 }, (_, i) => attachment({ id: `existing_${i}`, name: `${i}.txt` }))} diagnosticCapability={diagnostics} />);
    fireEvent.drop(screen.getByRole('region', { name: 'File attachment drop zone' }), {
      dataTransfer: { files: [new File(['one'], 'one.log'), new File(['two'], 'two.log')] },
    });
    await screen.findByRole('dialog');
    expect(screen.getByRole('button', { name: 'Upload reviewed selection' })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Include two.log' }));
    expect(screen.getByText('two.log will be excluded.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Upload reviewed selection' }));
    await waitFor(() => expect(apiMocks.uploadChatAttachment).toHaveBeenCalledTimes(1));
    expect(apiMocks.uploadChatAttachment.mock.calls[0]![0].name).toBe('one.log.reviewed.txt');
    expect(await screen.findByRole('alert')).toHaveTextContent('two.log: excluded from upload by your selection');
  });

  it('uses server limits for images and leaves legacy diagnostic extensions disabled without capability', async () => {
    const { rerender } = render(<Harness />);
    fireEvent.drop(screen.getByRole('region', { name: 'File attachment drop zone' }), {
      dataTransfer: { files: [new File(['report'], 'report.log', { type: 'application/octet-stream' })] },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('choose a JPG, PNG, WebP, TXT, CSV, or JSON');
    rerender(<Harness diagnosticCapability={{ ...diagnostics, maxTotalImageBytes: 4 }} />);
    fireEvent.drop(screen.getByRole('region', { name: 'File attachment drop zone' }), {
      dataTransfer: { files: [new File(['123'], 'one.png', { type: 'image/png' }), new File(['456'], 'two.png', { type: 'image/png' })] },
    });
    await screen.findByRole('img', { name: 'Image preview' });
    fireEvent.click(screen.getByRole('button', { name: 'Next image' }));
    await screen.findByText(/two\.png · 20 × 20/);
    const submit = screen.getByRole('button', { name: 'Upload reviewed images' });
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    expect(await screen.findByRole('alert')).toHaveTextContent('exceeds the file or combined image limit');
    expect(apiMocks.uploadChatAttachment).not.toHaveBeenCalled();
  });

  it('discards a private local preview when the conversation changes', async () => {
    const busyChanges = vi.fn();
    const { rerender } = render(<Harness diagnosticCapability={diagnostics} onBusyChange={busyChanges} />);
    fireEvent.drop(screen.getByRole('region', { name: 'File attachment drop zone' }), {
      dataTransfer: { files: [new File(['local private text'], 'private.log')] },
    });
    await screen.findByRole('dialog');
    rerender(<Harness diagnosticCapability={diagnostics} onBusyChange={busyChanges} conversationId="conv_other" />);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(apiMocks.uploadChatAttachment).not.toHaveBeenCalled();
    expect(busyChanges).toHaveBeenLastCalledWith(false);
  });
});
