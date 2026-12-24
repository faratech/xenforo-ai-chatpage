import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Tooltip } from './Tooltip';
import { BannerAlert } from './StartupPrimitives';
import { Icon } from './icons';
import { NativeChip } from './NativeDialog';
import { APIError, ChatAPI } from '../services/api';
import type { ChatAttachment } from '../services/api';
import { useChatDialogs } from '../services/chatPanels';
import { reportClientEvent } from '../services/telemetry';
import {
  DIAGNOSTIC_EXTENSIONS,
  diagnosticBudgetErrors,
  readDiagnosticFile,
  reviewedDiagnosticFile,
  suggestDiagnosticRedactions,
  utf8Size,
} from '../services/diagnosticFiles';
import type { DiagnosticAttachmentCapability } from '../services/diagnosticFiles';

export type { DiagnosticAttachmentCapability } from '../services/diagnosticFiles';

export const ATTACHMENT_MAX_COUNT = 8;
export const ATTACHMENT_MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const ATTACHMENT_MAX_TEXT_BYTES = 1024 * 1024;
export const ATTACHMENT_ACCEPT = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'text/plain',
  'text/csv',
  'application/json',
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.txt',
  '.csv',
  '.json',
].join(',');

const IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const TEXT_MIMES = new Set(['text/plain', 'text/csv', 'application/json']);
const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp']);
const TEXT_EXTENSIONS = new Set(['txt', 'csv', 'json']);

type AttachmentKind = 'image' | 'text';

interface UploadProgress {
  completed: number;
  total: number;
  fileName: string;
}

interface ReviewFile {
  file: File;
  text?: string;
  included: boolean;
}

interface DiagnosticReview {
  files: ReviewFile[];
  omissions: string[];
  conversationId?: string;
  pastedDraft?: PastedDraft;
}

interface PastedDraft {
  text: string;
  expectedDraft: string;
  textarea: HTMLTextAreaElement;
  conversationId?: string;
  selectionStart: number;
  selectionEnd: number;
}

interface UploadedPaste extends PastedDraft {
  attachmentId: string;
}

export interface AttachmentTrayProps {
  /** Uploads are a member-only backend capability. */
  signedIn: boolean;
  /** Opaque, server-issued handles currently linked to the composer. */
  attachments: readonly ChatAttachment[];
  /** Called after every successful upload and when a handle is removed. */
  onChange: (attachments: ChatAttachment[]) => void;
  conversationId?: string;
  disabled?: boolean;
  /** Kept configurable for reuse, but never allowed above the backend limit. */
  maxAttachments?: number;
  onBusyChange?: (busy: boolean) => void;
  /** Compact controls designed to sit inside the rounded message composer. */
  compact?: boolean;
  /** Server-advertised reviewed text uploads; absent preserves legacy uploads. */
  diagnosticCapability?: DiagnosticAttachmentCapability;
  /** Composer's UTF-8 message limit, used only for the optional long-paste offer. */
  maxMessageBytes?: number;
  /**
   * Optional server cleanup hook. The chip remains when this rejects (for
   * example, when the backend reports that a saved case still uses the file).
   */
  onRemoveAttachment?: (attachment: ChatAttachment) => void | Promise<void>;
}

const fileExtension = (name: string): string => {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot + 1).toLocaleLowerCase();
};

const kindForMime = (mime: string): AttachmentKind | null => {
  if (IMAGE_MIMES.has(mime)) return 'image';
  if (TEXT_MIMES.has(mime)) return 'text';
  return null;
};

const kindForExtension = (extension: string): AttachmentKind | null => {
  if (IMAGE_EXTENSIONS.has(extension)) return 'image';
  if (TEXT_EXTENSIONS.has(extension)) return 'text';
  return null;
};

const attachmentKind = (file: File, diagnostics = false): AttachmentKind | null => {
  const mimeKind = kindForMime(file.type.toLocaleLowerCase());
  const extensionKind = diagnostics && DIAGNOSTIC_EXTENSIONS.has(fileExtension(file.name))
    ? 'text' : kindForExtension(fileExtension(file.name));
  if (mimeKind && extensionKind && mimeKind !== extensionKind) return null;
  return mimeKind ?? extensionKind;
};

const hasKindMismatch = (file: File, diagnostics = false): boolean => {
  const mimeKind = kindForMime(file.type.toLocaleLowerCase());
  const extensionKind = diagnostics && DIAGNOSTIC_EXTENSIONS.has(fileExtension(file.name))
    ? 'text' : kindForExtension(fileExtension(file.name));
  return mimeKind !== null && extensionKind !== null && mimeKind !== extensionKind;
};

const validateFile = (file: File, capability?: DiagnosticAttachmentCapability): string | null => {
  if (hasKindMismatch(file, capability?.enabled)) {
    return `${file.name}: file type and extension mismatch — the content type and filename extension point to different file kinds. Rename the file or choose a file whose type and extension agree.`;
  }
  const kind = attachmentKind(file, capability?.enabled);
  if (!kind) return `${file.name}: choose a JPG, PNG, WebP, TXT, CSV, or JSON${capability?.enabled ? ', LOG, XML, or text NFO' : ''} file.`;
  if (file.size < 1) return `${file.name}: empty files cannot be uploaded.`;
  const limit = kind === 'image'
    ? capability?.maxImageBytes ?? ATTACHMENT_MAX_IMAGE_BYTES
    : capability?.maxTextFileBytes ?? ATTACHMENT_MAX_TEXT_BYTES;
  if (file.size > limit) {
    if (capability?.enabled) return `${file.name}: exceeds the ${formatAttachmentSize(limit)} ${kind === 'image' ? 'image' : 'original text file'} limit. Export a smaller file; nothing was uploaded.`;
    return `${file.name}: ${kind === 'image' ? 'images must be 8 MB or smaller' : 'text files must be 1 MB or smaller'}.`;
  }
  return null;
};

export const formatAttachmentSize = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const uploadErrorMessage = (error: unknown, fileName: string): string => {
  if (error instanceof APIError || error instanceof Error) {
    return `${fileName}: ${error.message}`;
  }
  return `${fileName}: the upload could not be completed.`;
};

/**
 * Member-only upload surface. Files are validated locally for fast feedback,
 * then uploaded immediately so parents only receive server-issued handles.
 */
export const AttachmentTray = ({
  signedIn,
  attachments,
  onChange,
  conversationId,
  disabled = false,
  maxAttachments = ATTACHMENT_MAX_COUNT,
  onBusyChange,
  onRemoveAttachment,
  compact = false,
  diagnosticCapability,
  maxMessageBytes,
}: AttachmentTrayProps) => {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const compactTriggerRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const latestAttachmentsRef = useRef<readonly ChatAttachment[]>(attachments);
  const onBusyChangeRef = useRef(onBusyChange);
  const mountedRef = useRef(true);
  const dragDepthRef = useRef(0);
  const operationRef = useRef(false);
  const operationGenerationRef = useRef(0);
  const [dragActive, setDragActive] = useState(false);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [review, setReview] = useState<DiagnosticReview | null>(null);
  const dialogs = useChatDialogs(review !== null && signedIn);
  const [pastedDraft, setPastedDraft] = useState<PastedDraft | null>(null);
  const [uploadedPaste, setUploadedPaste] = useState<UploadedPaste | null>(null);
  const capability = diagnosticCapability?.enabled ? diagnosticCapability : undefined;
  const limit = Math.min(capability?.maxAttachments ?? ATTACHMENT_MAX_COUNT, Math.max(1, Math.floor(maxAttachments)));
  const busy = progress !== null || removingId !== null || preparing || review !== null;
  const unavailable = disabled || busy || !signedIn;
  const remaining = Math.max(0, limit - attachments.length);
  const accept = capability ? `${ATTACHMENT_ACCEPT},.log,.xml,.nfo,text/xml,application/xml` : ATTACHMENT_ACCEPT;

  useEffect(() => {
    latestAttachmentsRef.current = attachments;
  }, [attachments]);

  useEffect(() => {
    onBusyChangeRef.current = onBusyChange;
  }, [onBusyChange]);

  useEffect(() => {
    // React Strict Mode replays mount effects in development, so restore this
    // flag on every setup rather than leaving the replayed instance inert.
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      operationGenerationRef.current += 1;
      abortRef.current?.abort();
      onBusyChangeRef.current?.(false);
    };
  }, []);

  useEffect(() => {
    // Keep local diagnostic bytes scoped to the originating chat and identity.
    return () => {
      operationGenerationRef.current += 1;
      operationRef.current = false;
      abortRef.current?.abort();
      setPreparing(false);
      setReview(null);
      setPastedDraft(null);
      setUploadedPaste(null);
      setProgress(null);
      onBusyChangeRef.current?.(false);
    };
  }, [conversationId, signedIn]);

  const performUploads = useCallback(async (validFiles: readonly File[], validationErrors: readonly string[], onUploaded?: (attachment: ChatAttachment) => void) => {
    const generation = operationGenerationRef.current;
    const controller = new AbortController();
    abortRef.current = controller;
    const uploadErrors: string[] = [];
    try {
      for (let index = 0; index < validFiles.length; index += 1) {
        const file = validFiles[index];
        if (!file) continue;
        if (mountedRef.current) {
          setProgress({ completed: index, total: validFiles.length, fileName: file.name });
        }
        try {
          const response = await ChatAPI.uploadChatAttachment(file, {
            conversationId,
            signal: controller.signal,
          });
          if (!mountedRef.current || controller.signal.aborted || generation !== operationGenerationRef.current) return;
          const next = [...latestAttachmentsRef.current, response.attachment];
          latestAttachmentsRef.current = next;
          onChange(next);
          onUploaded?.(response.attachment);
          setProgress({ completed: index + 1, total: validFiles.length, fileName: file.name });
          reportClientEvent('attachment_uploaded', {
            outcome: attachmentKind(file) ?? 'unknown',
            value: file.size / (1024 * 1024),
          });
        } catch (uploadError) {
          if (controller.signal.aborted) return;
          uploadErrors.push(uploadErrorMessage(uploadError, file.name));
        }
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      if (mountedRef.current && generation === operationGenerationRef.current) {
        operationRef.current = false;
        setProgress(null);
        if (uploadErrors.length > 0) {
          setError([...validationErrors, ...uploadErrors].join(' '));
        }
        onBusyChangeRef.current?.(false);
      }
    }
  }, [conversationId, onChange]);

  const uploadFiles = useCallback(async (selectedFiles: readonly File[], paste?: PastedDraft) => {
    if (unavailable || operationRef.current || selectedFiles.length === 0) return;
    const slots = Math.max(0, limit - latestAttachmentsRef.current.length);
    if (slots === 0) {
      setError(`Remove a file before adding another. You can attach up to ${limit}.`);
      return;
    }
    const validationErrors: string[] = [];
    const validFiles: File[] = [];
    for (const file of selectedFiles) {
      const validationError = validateFile(file, capability);
      if (validationError) validationErrors.push(validationError);
      else if (!capability && validFiles.length >= slots) validationErrors.push(`${file.name}: omitted; only ${slots} more ${slots === 1 ? 'file fits' : 'files fit'} in this message.`);
      else if (capability && validFiles.length >= limit) validationErrors.push(`${file.name}: omitted; review up to ${limit} files at a time. Choose this file in a later selection.`);
      else validFiles.push(file);
    }
    setError(validationErrors.length ? validationErrors.join(' ') : null);
    if (!validFiles.length) return;
    operationRef.current = true;
    onBusyChangeRef.current?.(true);

    if (capability && validFiles.some(file => attachmentKind(file, true) === 'text')) {
      const generation = operationGenerationRef.current;
      setPreparing(true);
      const files: ReviewFile[] = [];
      for (const file of validFiles) {
        try {
          const text = attachmentKind(file, true) === 'text'
            ? await readDiagnosticFile(file, capability.maxTextFileBytes) : undefined;
          files.push({ file, text, included: true });
        } catch (readError) {
          validationErrors.push(uploadErrorMessage(readError, file.name));
        }
      }
      if (!mountedRef.current || generation !== operationGenerationRef.current) return;
      setPreparing(false);
      if (!files.length) {
        operationRef.current = false;
        setError(validationErrors.join(' '));
        onBusyChangeRef.current?.(false);
        return;
      }
      setReview({ files, omissions: validationErrors, conversationId, pastedDraft: paste });
      return;
    }
    if (capability) {
      const budgetErrors = diagnosticBudgetErrors([...latestAttachmentsRef.current, ...validFiles.map(file => ({ name: file.name, size: file.size, mime: 'image/*' }))], { ...capability, maxAttachments: limit });
      if (budgetErrors.length) {
        operationRef.current = false;
        setError([...validationErrors, ...budgetErrors].join(' '));
        onBusyChangeRef.current?.(false);
        return;
      }
    }
    await performUploads(validFiles, validationErrors);
  }, [capability, conversationId, limit, performUploads, unavailable]);

  const resetFileInput = () => {
    if (inputRef.current) inputRef.current.value = '';
  };

  const handleFileInput = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    resetFileInput();
    void uploadFiles(files);
  };

  const handleDragEnter = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (unavailable) return;
    dragDepthRef.current += 1;
    setDragActive(true);
  };

  const handleDragLeave = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragActive(false);
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    dragDepthRef.current = 0;
    setDragActive(false);
    if (unavailable) return;
    void uploadFiles(Array.from(event.dataTransfer.files));
  };

  const handlePaste = (event: React.ClipboardEvent<HTMLDivElement>) => {
    if (unavailable) return;
    const files = Array.from(event.clipboardData.items)
      .filter(item => item.kind === 'file')
      .map(item => item.getAsFile())
      .filter((file): file is File => file !== null);
    if (files.length === 0) return;
    event.preventDefault();
    void uploadFiles(files);
  };

  useEffect(() => {
    if (!compact) return undefined;
    const composer = compactTriggerRef.current?.closest<HTMLElement>('.wf-composer-shell');
    if (!composer) return undefined;

    // The browser handles dragged text itself.
    const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files');
    const onDragEnter = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (unavailable) return;
      dragDepthRef.current += 1;
      setDragActive(true);
    };
    const onDragOver = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (!unavailable && event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    };
    const onDragLeave = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setDragActive(false);
    };
    const onDrop = (event: DragEvent) => {
      if (!hasFiles(event) && !event.dataTransfer?.files.length) return;
      event.preventDefault();
      dragDepthRef.current = 0;
      setDragActive(false);
      if (unavailable || !event.dataTransfer) return;
      void uploadFiles(Array.from(event.dataTransfer.files));
    };
    const onPaste = (event: ClipboardEvent) => {
      if (unavailable) return;
      const files = Array.from(event.clipboardData?.items ?? [])
        .filter(item => item.kind === 'file')
        .map(item => item.getAsFile())
        .filter((file): file is File => file !== null);
      const text = event.clipboardData?.getData?.('text/plain') ?? '';
      // Excel and Word add a picture of the copied cells or text, and the reader wants the text.
      // Text that is one word is the address of a picture copied in Firefox.
      if (files.length === 0 || (/\s/.test(text) && event.clipboardData?.types.includes('text/html'))) {
        // Let the browser insert the text normally; uploading never edits it.
        const textarea = event.target;
        if (!(textarea instanceof HTMLTextAreaElement) || !capability || !maxMessageBytes || !text) return;
        const before = textarea.value.slice(0, textarea.selectionStart);
        const after = textarea.value.slice(textarea.selectionEnd);
        // Textareas normalize pasted CRLF and CR to LF in their value; keep
        // the original text for review while comparing the browser's value.
        const expectedDraft = before + text.replace(/\r\n?/g, '\n') + after;
        setUploadedPaste(null);
        if (utf8Size(expectedDraft) > maxMessageBytes && utf8Size(text) > capability.maxTextFileBytes) {
          setPastedDraft(null);
          setError(`The pasted text exceeds the ${formatAttachmentSize(capability.maxTextFileBytes)} original text file limit. It remains in your draft; shorten the text before attaching it.`);
          return;
        }
        setPastedDraft(utf8Size(expectedDraft) > maxMessageBytes
          ? { text, expectedDraft, textarea, conversationId,
            selectionStart: before.length, selectionEnd: expectedDraft.length - after.length }
          : null);
        return;
      }
      event.preventDefault();
      void uploadFiles(files);
    };

    composer.addEventListener('dragenter', onDragEnter);
    composer.addEventListener('dragover', onDragOver);
    composer.addEventListener('dragleave', onDragLeave);
    composer.addEventListener('drop', onDrop);
    composer.addEventListener('paste', onPaste);
    return () => {
      composer.removeEventListener('dragenter', onDragEnter);
      composer.removeEventListener('dragover', onDragOver);
      composer.removeEventListener('dragleave', onDragLeave);
      composer.removeEventListener('drop', onDrop);
      composer.removeEventListener('paste', onPaste);
    };
  }, [compact, unavailable, uploadFiles, capability, maxMessageBytes, conversationId]);

  const removeAttachment = async (attachment: ChatAttachment) => {
    if (busy || disabled) return;
    setRemovingId(attachment.id);
    setError(null);
    onBusyChange?.(true);
    try {
      await onRemoveAttachment?.(attachment);
      if (!mountedRef.current) return;
      const next = latestAttachmentsRef.current.filter(item => item.id !== attachment.id);
      latestAttachmentsRef.current = next;
      onChange([...next]);
    } catch (removeError) {
      if (mountedRef.current) {
        setError(uploadErrorMessage(removeError, attachment.name));
      }
    } finally {
      if (mountedRef.current) {
        setRemovingId(null);
        onBusyChange?.(false);
      }
    }
  };

  const selectedReviewFiles = review?.files.filter(file => file.included) ?? [];
  const reviewErrors = capability && review ? diagnosticBudgetErrors([
    ...attachments,
    ...selectedReviewFiles.map(({ file, text }) => ({
      name: file.name,
      size: text === undefined ? file.size : utf8Size(text),
      mime: text === undefined ? 'image/*' : 'text/plain',
    })),
  ], { ...capability, maxAttachments: limit }) : [];
  if (review && !selectedReviewFiles.length) reviewErrors.push('Select at least one file to upload.');

  const cancelReview = () => {
    setReview(null);
    operationRef.current = false;
    onBusyChangeRef.current?.(false);
  };

  const approveReview = () => {
    if (!review || reviewErrors.length || !capability || disabled || review.conversationId !== conversationId) return;
    const files = selectedReviewFiles.map(({ file, text }) => text === undefined
      ? file : reviewedDiagnosticFile(file.name, text));
    const omissions = [...review.omissions, ...review.files.filter(file => !file.included)
      .map(({ file }) => `${file.name}: excluded from upload by your selection.`)];
    setError(omissions.length ? omissions.join(' ') : null);
    setReview(null);
    const paste = review.pastedDraft;
    void performUploads(files, omissions, paste ? attachment => {
      setPastedDraft(current => current === paste ? null : current);
      setUploadedPaste({ ...paste, attachmentId: attachment.id });
    } : undefined);
  };

  const selectUploadedPaste = () => {
    if (!uploadedPaste || uploadedPaste.conversationId !== conversationId) return;
    const attachment = latestAttachmentsRef.current.find(item => item.id === uploadedPaste.attachmentId);
    if (!attachment || attachment.expires_at <= Date.now()) {
      setUploadedPaste(null);
      setError('The uploaded diagnostic is no longer available. Keep or reattach your pasted text.');
      return;
    }
    const { textarea, expectedDraft, selectionStart, selectionEnd } = uploadedPaste;
    if (!textarea.isConnected || textarea.value !== expectedDraft) {
      setUploadedPaste(null);
      setError('The draft changed after the upload. Remove any pasted diagnostic text you do not want to send.');
      return;
    }
    textarea.focus();
    textarea.setSelectionRange(selectionStart, selectionEnd);
  };

  const reviewPastedText = () => {
    if (!pastedDraft || pastedDraft.conversationId !== conversationId || !capability || unavailable) return;
    if (!pastedDraft.textarea.isConnected || pastedDraft.textarea.value !== pastedDraft.expectedDraft) {
      setPastedDraft(null);
      setError('The draft changed after the paste. Paste the diagnostic text again to review it as a file.');
      return;
    }
    void uploadFiles([new File([pastedDraft.text], 'pasted-diagnostic.txt', { type: 'text/plain' })], pastedDraft);
  };

  const reviewDialog = !dialogs ? review && (
    // Keep the notice off the textarea row. Shrinking the autosizing input
    // during review can retrigger resize observers in the same frame.
    <BannerAlert
      severity="info"
      role="status"
      style={compact ? { order: 1, flex: '1 0 100%' } : undefined}
      action={<button type="button" className="wf-btn wf-btn-inherit wf-btn-sm" onClick={cancelReview}>Cancel review</button>}
    >
      Loading diagnostic review…
    </BannerAlert>
  ) : (
    <dialogs.Dialog open={review !== null && signedIn} onClose={cancelReview} fullWidth maxWidth="md" aria-labelledby={`${inputId}-review-title`}>
      <dialogs.DialogTitle id={`${inputId}-review-title`}>Review diagnostic files</dialogs.DialogTitle>
      <dialogs.DialogContent dividers>
        <div className="wf-stack">
          <BannerAlert severity="info" role="note">
            Originals stay on your device during review. Only included files and the edited UTF-8 text below will be uploaded after you approve.
            Diagnostic line references will refer to the uploaded text. Automated redaction suggestions can miss private information; check the text yourself.
          </BannerAlert>
          {review?.omissions.map((omission, index) => <BannerAlert severity="warning" key={index}>{omission}</BannerAlert>)}
          {review?.files.map(({ file, text, included }, index) => {
            const suggestion = text === undefined ? null : suggestDiagnosticRedactions(text);
            return (
              <div key={index} className="wf-card">
                <dialogs.Checkbox
                  checked={included}
                  onChange={event => setReview(current => current && ({
                    ...current,
                    files: current.files.map((item, fileIndex) => fileIndex === index ? { ...item, included: event.target.checked } : item),
                  }))}
                  label={`Include ${file.name}`}
                />
                {!included && <p role="status" style={{ margin: '4px 0 0', fontSize: '0.85rem', color: 'var(--wf-muted)' }}>{file.name} will be excluded.</p>}
                {text !== undefined ? (
                  <div className="wf-stack-sm" style={{ marginTop: 8 }}>
                    <span style={{ fontSize: '0.75rem', color: 'var(--wf-muted)' }}>
                      Uploaded name: {file.name}.reviewed.txt · {utf8Size(text).toLocaleString()} UTF-8 bytes · {text.split('\n').length} lines
                    </span>
                    <dialogs.TextField
                      label={`Reviewed text for ${file.name}`}
                      value={text}
                      onChange={event => setReview(current => current && ({
                        ...current,
                        files: current.files.map((item, fileIndex) => fileIndex === index ? { ...item, text: event.target.value } : item),
                      }))}
                      multiline
                      minRows={4}
                      disabled={!included}
                      spellCheck={false}
                      monospace
                      helperText="Edit or remove private and irrelevant text. Nothing is automatically truncated."
                    />
                    {suggestion !== null && suggestion.count > 0 && (
                      <button
                        type="button"
                        className="wf-btn wf-btn-outlined wf-btn-sm"
                        style={{ alignSelf: 'flex-start' }}
                        disabled={!included}
                        onClick={() => setReview(current => current && ({
                          ...current,
                          files: current.files.map((item, fileIndex) => fileIndex === index ? { ...item, text: suggestion.text } : item),
                        }))}
                      >
                        Apply {suggestion.count} suggested redactions to {file.name}
                      </button>
                    )}
                    <details>
                      <summary style={{ cursor: 'pointer', fontSize: '0.85rem', color: 'var(--wf-muted)' }}>
                        Preview numbered uploaded lines for {file.name}
                      </summary>
                      <pre aria-label={`Numbered uploaded lines for ${file.name}`} className="wf-pre-box">
                        {text.split('\n').map((line, lineIndex) => `${lineIndex + 1}  ${line}`).join('\n')}
                      </pre>
                    </details>
                  </div>
                ) : <p style={{ margin: '4px 0 0', fontSize: '0.85rem', color: 'var(--wf-muted)' }}>Image · {formatAttachmentSize(file.size)}</p>}
              </div>
            );
          })}
          <p role="status" style={{ margin: 0, fontSize: '0.85rem', color: 'var(--wf-muted)' }}>
            {selectedReviewFiles.length} files selected; {review ? review.files.length - selectedReviewFiles.length : 0} excluded.
            {' '}Existing attachments also count toward message limits.
          </p>
          {reviewErrors.map((reviewError, index) => <BannerAlert key={index} severity="warning" role="alert">{reviewError}</BannerAlert>)}
        </div>
      </dialogs.DialogContent>
      <dialogs.DialogActions>
        <button type="button" className="wf-btn" onClick={cancelReview}>Cancel review</button>
        <button type="button" className="wf-btn wf-btn-contained" onClick={approveReview} disabled={reviewErrors.length > 0 || disabled || !capability}>
          Upload reviewed selection
        </button>
      </dialogs.DialogActions>
    </dialogs.Dialog>
  );

  if (!signedIn) {
    return (
      <BannerAlert severity="info" variant="outlined">
        Sign in to attach screenshots, logs, or text files to this chat.
      </BannerAlert>
    );
  }

  const fileIcon = <Icon name="file" size={15} />;

  const cloudUploadIcon = <Icon name="cloudUp" size={22} style={{ color: dragActive ? 'var(--wf-primary)' : 'inherit' }} />;

  const percent = progress ? Math.round(100 * progress.completed / progress.total) : 0;
  const uploadProgress = busy && progress && (
    <div aria-live="polite" style={compact ? { order: 1, flex: '1 0 100%' } : undefined}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 4, fontSize: '0.75rem', color: 'var(--wf-muted)' }}>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          Uploading {Math.min(progress.completed + 1, progress.total)} of {progress.total}: {progress.fileName}
        </span>
        {!compact && <span>{percent}%</span>}
      </div>
      <progress
        max={100}
        value={percent}
        aria-valuenow={percent}
        aria-label="Attachment upload progress"
        style={{ display: 'block', width: '100%', height: 4, accentColor: 'var(--wf-primary)' }}
      />
    </div>
  );

  if (compact) {
    return (
      <div style={{ display: 'contents' }} aria-busy={busy}>
        {reviewDialog}
        <div
          ref={compactTriggerRef}
          id={`${inputId}-compact-trigger`}
          role="region"
          aria-label="File attachment drop zone"
          aria-describedby={`${inputId}-guidance`}
          style={{
            minHeight: 34,
            display: 'flex',
            alignItems: 'center',
            gap: 5,
            flex: '0 0 auto',
            borderRadius: 10,
            background: dragActive ? 'var(--wf-hover)' : 'transparent',
            outline: dragActive ? '1px dashed var(--wf-primary)' : 'none',
          }}
        >
          <Tooltip title={remaining === 0 ? 'Attachment limit reached' : 'Attach screenshots or files'}>
            <span>
              <button
                type="button"
                className="wf-icon-btn"
                disabled={unavailable || remaining === 0}
                aria-label="Attach screenshots or files"
                style={{ color: 'var(--wf-muted)', padding: 6 }}
                onClick={() => inputRef.current?.click()}
              >
                <Icon name="paperclip" size={18} />
              </button>
              <input
                ref={inputRef}
                id={inputId}
                type="file"
                accept={accept}
                multiple
                hidden
                onChange={handleFileInput}
              />
            </span>
          </Tooltip>
          <span
            id={`${inputId}-guidance`}
            className="wf-sr-only"
            style={attachments.length ? { display: 'none' } : undefined}
          >
            Add a screenshot, log, or text file · {remaining} slots available
          </span>
        </div>

        {attachments.length > 0 && (
          <div
            aria-label="Attached files"
            style={{
              order: -1,
              flex: '1 0 100%',
              width: '100%',
              minWidth: 0,
              display: 'flex',
              flexWrap: 'nowrap',
              gap: 4,
              overflowX: 'auto',
              overscrollBehaviorX: 'contain',
              paddingBottom: 2,
            }}
          >
            {attachments.map(attachment => (
              <NativeChip
                key={attachment.id}
                icon={fileIcon}
                label={`${attachment.name} · ${formatAttachmentSize(attachment.size)}`}
                disabled={disabled}
                onDelete={busy ? undefined : () => void removeAttachment(attachment)}
                deleteLabel={`Remove ${attachment.name}`}
                className="wf-attach-chip-compact"
              />
            ))}
          </div>
        )}

        {uploadProgress}
        {preparing && <span role="status" style={{ flex: '1 0 100%', fontSize: '0.75rem', color: 'var(--wf-muted)' }}>Preparing local diagnostic preview…</span>}

        {pastedDraft && capability && !busy && (
          <BannerAlert
            severity="info"
            style={{ order: 1, flex: '1 0 100%' }}
            action={(
              <>
                <button type="button" className="wf-btn wf-btn-inherit wf-btn-sm" onClick={reviewPastedText} disabled={unavailable || remaining === 0}>
                  Review pasted text
                </button>
                <button type="button" className="wf-icon-btn" aria-label="Close" onClick={() => setPastedDraft(null)}>×</button>
              </>
            )}
          >
            This draft exceeds the message limit. You can review the pasted text as a diagnostic attachment.
          </BannerAlert>
        )}

        {uploadedPaste && capability && !busy && (
          <BannerAlert
            severity="success"
            role="status"
            style={{ order: 1, flex: '1 0 100%' }}
            action={(
              <>
                <button type="button" className="wf-btn wf-btn-inherit wf-btn-sm" onClick={selectUploadedPaste}>
                  Select pasted text
                </button>
                <button type="button" className="wf-icon-btn" aria-label="Close" onClick={() => setUploadedPaste(null)}>×</button>
              </>
            )}
          >
            Diagnostic attached. The original text remains in your draft; remove it if you do not want to send it as a message.
          </BannerAlert>
        )}

        {error && (
          <BannerAlert
            severity="error"
            role="alert"
            style={{ order: 1, flex: '1 0 100%' }}
            action={<button type="button" className="wf-icon-btn" aria-label="Close" onClick={() => setError(null)}>×</button>}
          >
            {error}
          </BannerAlert>
        )}
      </div>
    );
  }

  return (
    <div className="wf-stack-sm" aria-busy={busy}>
      {reviewDialog}
      <div
        role="region"
        tabIndex={unavailable ? -1 : 0}
        aria-label="File attachment drop zone"
        aria-describedby={`${inputId}-guidance`}
        onDragEnter={handleDragEnter}
        onDragOver={(event) => {
          event.preventDefault();
          if (!unavailable) event.dataTransfer.dropEffect = 'copy';
        }}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onPaste={handlePaste}
        style={{
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 10,
          minHeight: 64,
          padding: '9px 12px',
          border: `1px dashed ${dragActive ? 'var(--wf-primary)' : 'var(--wf-border)'}`,
          borderRadius: 12,
          color: disabled ? 'var(--wf-muted)' : 'var(--wf-muted)',
          background: dragActive ? 'var(--wf-hover)' : 'transparent',
          transition: 'border-color 120ms ease, background-color 120ms ease',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 }}>
          {cloudUploadIcon}
          <div style={{ minWidth: 0 }}>
            <div style={{ color: 'var(--wf-text)', fontWeight: 700, fontSize: '0.875rem' }}>
              Drop or paste files here
            </div>
            <p id={`${inputId}-guidance`} style={{ margin: '2px 0 0', fontSize: '0.75rem', color: 'var(--wf-muted)' }}>
              {capability
                ? `JPG, PNG, WebP up to ${formatAttachmentSize(capability.maxImageBytes)}; review UTF-8 or BOM-marked UTF-16 TXT, CSV, JSON, LOG, XML, text NFO. ${formatAttachmentSize(capability.maxTotalTextBytes)} combined text per message.`
                : 'JPG, PNG, WebP up to 8 MB; UTF-8 TXT, CSV, JSON up to 1 MB.'}
              {' '}{remaining} of {limit} slots available.
            </p>
          </div>
        </div>
        <button
          type="button"
          className="wf-btn wf-btn-outlined wf-btn-sm"
          disabled={unavailable || remaining === 0}
          style={{ flexShrink: 0 }}
          onClick={() => inputRef.current?.click()}
        >
          <Icon name="paperclip" size={16} />
          Add files
        </button>
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          accept={accept}
          multiple
          hidden
          onChange={handleFileInput}
        />
      </div>

      {preparing && <span role="status" style={{ fontSize: '0.75rem', color: 'var(--wf-muted)' }}>Preparing local diagnostic preview…</span>}

      {uploadProgress}

      {error && (
        <BannerAlert
          severity="error"
          role="alert"
          action={<button type="button" className="wf-icon-btn" aria-label="Close" onClick={() => setError(null)}>×</button>}
        >
          {error}
        </BannerAlert>
      )}

      {attachments.length > 0 && (
        <div className="wf-row" aria-label="Attached files">
          {attachments.map(attachment => (
            <NativeChip
              key={attachment.id}
              icon={fileIcon}
              label={`${attachment.name} · ${formatAttachmentSize(attachment.size)}`}
              disabled={disabled}
              onDelete={busy ? undefined : () => void removeAttachment(attachment)}
              deleteLabel={`Remove ${attachment.name}`}
            />
          ))}
        </div>
      )}
    </div>
  );
};
