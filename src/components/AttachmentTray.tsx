import { lazy, Suspense, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Tooltip } from './Tooltip';
import { BannerAlert } from './StartupPrimitives';
import { Icon } from './icons';
import { NativeChip } from './NativeDialog';
import { ChatAPI } from '../services/api';
import type { ChatAttachment } from '../services/api';
import { useChatDialogs } from '../services/chatPanels';
import { reportClientEvent } from '../services/telemetry';
import { loadOptionalModule } from '../services/lazyImport';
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

const ImageReview = lazy(() => loadOptionalModule(async () => ({ default: (await import('./ImageReview')).ImageReview })));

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
  pdf?: boolean;
  pages?: number;
  problem?: string;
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
  generation?: string;
  pdfReview?: boolean;
  /** Kept configurable for reuse, but never allowed above the backend limit. */
  maxAttachments?: number;
  onBusyChange?: (busy: boolean) => void;
  /** Compact controls designed to sit inside the rounded message composer. */
  compact?: boolean;
  /** Server-advertised reviewed text uploads; absent preserves legacy uploads. */
  diagnosticCapability?: DiagnosticAttachmentCapability;
  /** Composer's UTF-8 message limit, used only for the optional long-paste offer. */
  maxMessageBytes?: number;
  /** The chip remains if server cleanup fails. */
  onRemoveAttachment?: (attachment: ChatAttachment) => void | Promise<void>;
}

const fileExtension = (name: string): string => {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot + 1).toLocaleLowerCase();
};

const isPdf = (file: File) => fileExtension(file.name) === 'pdf' || file.type === 'application/pdf';

const attachmentKind = (file: File, diagnostics = false): AttachmentKind | 'mismatch' | null => {
  const mime = file.type.toLowerCase();
  const ext = fileExtension(file.name);
  const fromMime = IMAGE_MIMES.has(mime) ? 'image' : TEXT_MIMES.has(mime) ? 'text' : null;
  const fromName = IMAGE_EXTENSIONS.has(ext) ? 'image'
    : TEXT_EXTENSIONS.has(ext) || (diagnostics && DIAGNOSTIC_EXTENSIONS.has(ext)) ? 'text' : null;
  return fromMime && fromName && fromMime !== fromName ? 'mismatch' : fromMime ?? fromName;
};

const validateFile = (file: File, capability?: DiagnosticAttachmentCapability, pdfReview = false): string | null => {
  if (isPdf(file)) {
    if (!pdfReview || !capability?.enabled) return 'PDF review is unavailable. Please choose a JPG, PNG, WebP, TXT, CSV, or JSON file.';
    if (fileExtension(file.name) !== 'pdf' || utf8Size(file.name) > 230) return 'Choose a PDF with a short .pdf filename.';
    return file.size && file.size <= 8 * 1024 * 1024 ? null : 'Choose a non-empty PDF up to 8 MiB.';
  }
  const kind = attachmentKind(file, capability?.enabled);
  if (kind === 'mismatch') {
    return `${file.name}: file type and extension mismatch. Check the file format or choose another file.`;
  }
  if (!kind) return `${file.name}: choose a JPG, PNG, WebP, TXT, CSV, or JSON${capability?.enabled ? ', LOG, XML, or text NFO' : ''} file.`;
  if (file.size < 1) return `${file.name}: empty files cannot be uploaded.`;
  const limit = kind === 'image'
    ? capability?.maxImageBytes ?? ATTACHMENT_MAX_IMAGE_BYTES
    : capability?.maxTextFileBytes ?? ATTACHMENT_MAX_TEXT_BYTES;
  if (file.size > limit) {
    if (capability?.enabled) return `${file.name}: exceeds the ${formatAttachmentSize(limit)} ${kind === 'image' ? 'image' : 'original text file'} limit. Export a smaller file. Nothing was uploaded.`;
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
  if (error instanceof Error) {
    return `${fileName}: ${error.message}`;
  }
  return `${fileName}: the upload could not be completed.`;
};

/**
 * Member-only upload surface. Keep originals local until the corresponding
 * review completes. Only opaque server handles reach the parent composer.
 */
function useAttachments({
  signedIn,
  attachments,
  onChange,
  conversationId,
  disabled = false,
  maxAttachments = ATTACHMENT_MAX_COUNT,
  onBusyChange,
  onRemoveAttachment,
  compact = false,
  generation: stageGeneration,
  pdfReview,
  diagnosticCapability,
  maxMessageBytes,
}: AttachmentTrayProps) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLDivElement>(null);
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
  const [pictures, setPictures] = useState<{ files: File[]; images: File[]; errors: string[]; generation: number }>();
  const dialogs = useChatDialogs(review !== null && signedIn);
  const [pastedDraft, setPastedDraft] = useState<PastedDraft | null>(null);
  const [uploadedPaste, setUploadedPaste] = useState<UploadedPaste | null>(null);
  const capability = diagnosticCapability?.enabled ? diagnosticCapability : undefined;
  const limit = Math.min(diagnosticCapability?.maxAttachments ?? ATTACHMENT_MAX_COUNT, Math.max(1, Math.floor(maxAttachments)));
  const busy = progress !== null || removingId !== null || preparing || review !== null || !!pictures;
  const unavailable = disabled || busy || !signedIn;
  const remaining = Math.max(0, limit - attachments.length);
  const accept = capability ? `${ATTACHMENT_ACCEPT},.log,.xml,.nfo,text/xml,application/xml${pdfReview ? ',.pdf,application/pdf' : ''}` : ATTACHMENT_ACCEPT;

  useLayoutEffect(() => {
    latestAttachmentsRef.current = attachments;
  }, [attachments]);

  useLayoutEffect(() => {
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
      setPictures(undefined);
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
            ...(stageGeneration ? { generation: stageGeneration } : {}),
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
  }, [conversationId, onChange, stageGeneration]);

  const prepareFiles = useCallback(async (validFiles: File[], validationErrors: string[], paste?: PastedDraft) => {
    if (capability && validFiles.some(file => isPdf(file) || attachmentKind(file, true) === 'text')) {
      const generation = operationGenerationRef.current;
      setPreparing(true);
      const files: ReviewFile[] = [];
      for (const file of validFiles) {
        try {
          if (isPdf(file)) {
            files.push({ file, pdf: true, included: true });
            continue;
          }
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
    await performUploads(validFiles, validationErrors);
  }, [capability, conversationId, performUploads]);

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
      const validationError = validateFile(file, capability, pdfReview);
      if (validationError) validationErrors.push(validationError);
      else if (!capability && validFiles.length >= slots) validationErrors.push(`${file.name}: omitted; only ${slots} more ${slots === 1 ? 'file fits' : 'files fit'} in this message.`);
      else if (capability && validFiles.length >= limit) validationErrors.push(`${file.name}: omitted; review up to ${limit} files at a time. Choose this file in a later selection.`);
      else validFiles.push(file);
    }
    setError(validationErrors.length ? validationErrors.join(' ') : null);
    if (!validFiles.length) return;
    const images = validFiles.filter(file => !isPdf(file) && attachmentKind(file, true) === 'image');
    if (images.length > slots) {
      setError(`Only ${slots} image slots are available. Choose fewer images.`);
      return;
    }
    operationRef.current = true;
    onBusyChangeRef.current?.(true);
    if (images.length) {
      setPictures({ files: validFiles, images, errors: validationErrors, generation: operationGenerationRef.current });
      return;
    }
    await prepareFiles(validFiles, validationErrors, paste);
  }, [capability, limit, prepareFiles, unavailable, pdfReview]);

  const handleFileInput = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    void uploadFiles(files);
  };

  // Native events can arrive after the DOM commit but before a passive
  // effect. The handler must have the same file list and availability the
  // user sees, including the first drop after an upload finishes.
  useLayoutEffect(() => {
    const region = triggerRef.current;
    const composer = compact ? region?.closest<HTMLElement>('.wf-composer-shell') : region;
    if (!composer) return undefined;

    // The browser handles dragged text itself.
    const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files');
    const onDragEnter = (event: DragEvent) => {
      if (compact && !hasFiles(event)) return;
      event.preventDefault();
      if (unavailable) return;
      dragDepthRef.current += 1;
      setDragActive(true);
    };
    const onDragOver = (event: DragEvent) => {
      if (compact && !hasFiles(event)) return;
      event.preventDefault();
      if (!unavailable && event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    };
    const onDragLeave = (event: DragEvent) => {
      if (compact && !hasFiles(event)) return;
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

    const controller = new AbortController();
    const { signal } = controller;
    composer.addEventListener('dragenter', onDragEnter, { signal });
    composer.addEventListener('dragover', onDragOver, { signal });
    composer.addEventListener('dragleave', onDragLeave, { signal });
    composer.addEventListener('drop', onDrop, { signal });
    composer.addEventListener('paste', onPaste, { signal });
    return () => controller.abort();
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
    ...selectedReviewFiles.filter(row => !row.pdf || row.pages).map(({ file, text }) => ({
      name: file.name,
      size: text === undefined ? file.size : utf8Size(text),
      mime: text === undefined ? 'image/*' : 'text/plain',
    })),
  ], { ...capability, maxAttachments: limit }) : [];
  if (review && !selectedReviewFiles.length) reviewErrors.push('Select at least one file to upload.');
  for (const { pdf, pages, text } of selectedReviewFiles) {
    if (!pdf || !pages || text === undefined) continue;
    const labels = text.match(/^--- Page \d+ ---$/gm) ?? [];
    if (!text.startsWith('--- Page 1 ---\n') || labels.length !== pages
      || labels.some((label, i) => label !== `--- Page ${i + 1} ---`)) {
      reviewErrors.push('Keep the numbered page labels in order when editing a PDF.');
    } else if (!text.replace(/^--- Page \d+ ---$/gm, '').trim()) reviewErrors.push('Include some text or exclude the PDF.');
  }
  const awaitingPdf = preparing || selectedReviewFiles.some(row => row.pdf && !row.pages);

  const cancelReview = () => {
    abortRef.current?.abort();
    setPreparing(false);
    setReview(null);
    operationRef.current = false;
    onBusyChangeRef.current?.(false);
  };

  const approveReview = () => {
    if (!review || awaitingPdf || reviewErrors.length || !capability || disabled || review.conversationId !== conversationId) return;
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

  const changeReview = (index: number, edit: Partial<ReviewFile>) => {
    setReview(current => current && ({
      ...current, files: current.files.map((item, i) => i === index ? { ...item, ...edit } : item),
    }));
  };

  const extractPdf = async (file: File, index: number) => {
    if (preparing || disabled || abortRef.current) return;
    const controller = abortRef.current = new AbortController();
    setPreparing(true);
    changeReview(index, { problem: undefined });
    try {
      const { pages } = await ChatAPI.extractChatPdf(file, controller.signal);
      if (!Array.isArray(pages) || !pages.length || pages.length > 40 || pages.some(page => typeof page !== 'string')) {
        throw new Error('No readable PDF pages were returned.');
      }
      const text = pages.map((page, i) =>
        `--- Page ${i + 1} ---\n${page.replace(/^--- Page \d+ ---$/gm, '> $&')}`).join('\n\n');
      if (!controller.signal.aborted) changeReview(index, { pages: pages.length, text });
    } catch (error) {
      if (!controller.signal.aborted) changeReview(index, { problem: uploadErrorMessage(error, file.name) });
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setPreparing(false);
      }
    }
  };

  const rowStyle = compact ? { order: 1, flex: '1 0 100%' } : undefined;
  const cancelPictures = () => {
    // Invalidate an encoder callback even if it finishes before React unmounts the dialog.
    operationGenerationRef.current += 1;
    setPictures(undefined);
    operationRef.current = false;
    onBusyChangeRef.current?.(false);
    reportClientEvent('comparison', { outcome: 'image_cancelled' });
  };
  const reviewDialog = pictures ? (
    <Suspense fallback={<button className="wf-btn" type="button" onClick={cancelPictures}>Cancel image review</button>}>
      <ImageReview files={pictures.images} disabled={disabled}
        mixed={!!capability && pictures.images.length < pictures.files.length}
        otherFiles={pictures.files.filter(file => !pictures.images.includes(file)).map(file => file.name)}
        limit={diagnosticCapability?.maxImageBytes ?? ATTACHMENT_MAX_IMAGE_BYTES}
        remaining={(diagnosticCapability?.maxTotalImageBytes ?? 10485760)
          - attachments.reduce((sum, a) => sum + (a.mime.startsWith('image/') ? a.size : 0), 0)}
        cancel={cancelPictures}
        approve={output => {
          if (!mountedRef.current || disabled || pictures.generation !== operationGenerationRef.current) return;
          let index = 0;
          const files = pictures.files.map(file => pictures.images.includes(file) ? output[index++] : file);
          setPictures(undefined);
          reportClientEvent('comparison', { outcome: 'image_approved', value: output.length });
          void prepareFiles(files, pictures.errors);
        }} />
    </Suspense>
  ) : !dialogs ? review && (
    // Keep the notice off the textarea row. Shrinking the autosizing input
    // during review can retrigger resize observers in the same frame.
    <BannerAlert
      severity="info"
      role="status"
      style={rowStyle}
      action={<button type="button" className="wf-btn wf-btn-inherit wf-btn-sm" onClick={cancelReview}>Cancel review</button>}
    >
      Loading diagnostic review…
    </BannerAlert>
  ) : (
    <dialogs.Dialog open={review !== null && signedIn} onClose={cancelReview} fullWidth maxWidth="md" aria-labelledby={`${inputId}-review-title`}>
      <dialogs.DialogTitle id={`${inputId}-review-title`}>{review?.files.some(row => row.pdf) ? 'Review documents' : 'Review diagnostic files'}</dialogs.DialogTitle>
      <dialogs.DialogContent dividers>
        <div className="wf-stack">
          <BannerAlert severity="info" role="note">
            {review?.files.some(row => row.pdf)
              ? 'Only approved text from a PDF is attached. Page labels refer to the original. Check the order and spacing after extraction.'
              : 'Originals stay on your device during review. Approve only the files and edited UTF-8 text you want to upload.'}
            {' '}
            Line numbers refer to the uploaded text. Check for private details the suggested redactions may miss.
          </BannerAlert>
          {review?.omissions.map((omission, index) => <BannerAlert severity="warning" key={index}>{omission}</BannerAlert>)}
          {review?.files.map(({ file, text, included, pdf, pages, problem }, index) => {
            const suggestion = text === undefined ? null : suggestDiagnosticRedactions(text);
            return (
              <div key={index} className="wf-card">
                <dialogs.Checkbox
                  checked={included}
                  onChange={event => changeReview(index, { included: event.target.checked })}
                  label={`Include ${file.name}`}
                />
                {!included && <p role="status" className="wf-note">{file.name} will be excluded.</p>}
                {pdf && !pages ? (
                  <div className="wf-stack-sm">
                    <p className="wf-note">Extract text sends this PDF to WindowsForum for temporary server processing.
                      The original is discarded after extraction. You can edit the text before attaching it.
                      Up to 40 pages and 128 KiB of text. Scans and password-protected PDFs are unsupported.</p>
                    <button type="button" className="wf-btn wf-btn-outlined" disabled={disabled || preparing || !included}
                      onClick={() => { void extractPdf(file, index); }}>Extract text</button>
                    {preparing && <span role="status">Reading PDF…</span>}
                    {problem && <BannerAlert severity="error" role="alert">{problem}</BannerAlert>}
                  </div>
                ) : text !== undefined ? (
                  <div className="wf-stack-sm" style={{ marginTop: 8 }}>
                    <span className="wf-detail">
                      Uploaded name: {file.name}.reviewed.txt · {utf8Size(text).toLocaleString()} UTF-8 bytes · {text.split('\n').length} lines
                    </span>
                    <dialogs.TextField
                      label={`Reviewed text for ${file.name}`}
                      value={text}
                      onChange={event => changeReview(index, { text: event.target.value })}
                      multiline
                      minRows={4}
                      disabled={!included}
                      spellCheck={false}
                      monospace
                      helperText={pages ? `${pages} pages. Edit or redact text between the numbered page labels.`
                        : 'Edit or remove private and irrelevant text. Nothing is automatically truncated.'}
                    />
                    {suggestion !== null && suggestion.count > 0 && (
                      <button
                        type="button"
                        className="wf-btn wf-btn-outlined wf-btn-sm"
                        style={{ alignSelf: 'flex-start' }}
                        disabled={!included}
                        onClick={() => changeReview(index, { text: suggestion.text })}
                      >
                        Apply {suggestion.count} suggested redactions to {file.name}
                      </button>
                    )}
                    <details>
                      <summary className="wf-note" style={{ cursor: 'pointer' }}>
                        Preview numbered uploaded lines for {file.name}
                      </summary>
                      <pre aria-label={`Numbered uploaded lines for ${file.name}`} className="wf-pre-box">
                        {text.split('\n').map((line, lineIndex) => `${lineIndex + 1}  ${line}`).join('\n')}
                      </pre>
                    </details>
                  </div>
                ) : <p className="wf-note">Image · {formatAttachmentSize(file.size)}</p>}
              </div>
            );
          })}
          <p role="status" className="wf-note">
            {selectedReviewFiles.length} {selectedReviewFiles.length === 1 ? 'file' : 'files'} selected · {review ? review.files.length - selectedReviewFiles.length : 0} excluded.
            {' '}Existing attachments also count toward message limits.
          </p>
          {reviewErrors.map((reviewError, index) => <BannerAlert key={index} severity="warning" role="alert">{reviewError}</BannerAlert>)}
        </div>
      </dialogs.DialogContent>
      <dialogs.DialogActions>
        <button type="button" className="wf-btn" onClick={cancelReview}>Cancel review</button>
        <button type="button" className="wf-btn wf-btn-contained" onClick={approveReview} disabled={awaitingPdf || reviewErrors.length > 0 || disabled || !capability}>
          Upload reviewed selection
        </button>
      </dialogs.DialogActions>
    </dialogs.Dialog>
  );

  const percent = progress ? Math.round(100 * progress.completed / progress.total) : 0;
  const uploadProgress = busy && progress && (
    <div aria-live="polite" style={rowStyle}>
      <div className="wf-detail wf-upload">
        <span>
          Uploading {Math.min(progress.completed + 1, progress.total)} of {progress.total}: {progress.fileName}
        </span>
        {!compact && <span>{percent}%</span>}
      </div>
      <progress
        max={100}
        value={percent}
        aria-valuenow={percent}
        aria-label="Attachment upload progress"
        className="wf-upload-progress"
      />
    </div>
  );

  const chips = attachments.length > 0 && (
    <div
      aria-label="Attached files"
      className={compact ? 'wf-staged-files' : 'wf-row'}
    >
      {attachments.map(attachment => (
        <NativeChip
          key={attachment.id}
          icon={<Icon name="file" size={15} />}
          label={`${attachment.name} · ${formatAttachmentSize(attachment.size)}`}
          disabled={disabled}
          onDelete={busy ? undefined : () => void removeAttachment(attachment)}
          deleteLabel={`Remove ${attachment.name}`}
          className={compact ? 'wf-attach-chip-compact' : undefined}
        />
      ))}
    </div>
  );
  const fileInput = (
    <input ref={inputRef} id={inputId} type="file" accept={accept} multiple hidden onChange={handleFileInput} />
  );
  const notices = (
    <>
      {uploadProgress}
      {preparing && <span role="status" style={rowStyle}>Preparing local diagnostic preview…</span>}

      {compact && pastedDraft && capability && !busy && (
        <BannerAlert
          severity="info"
          style={rowStyle}
          onClose={() => setPastedDraft(null)}
          action={(
            <button type="button" className="wf-btn wf-btn-inherit wf-btn-sm" onClick={reviewPastedText} disabled={unavailable || remaining === 0}>
              Review pasted text
            </button>
          )}
        >
          This draft exceeds the message limit. Review the pasted text as a file.
        </BannerAlert>
      )}

      {compact && uploadedPaste && capability && !busy && (
        <BannerAlert
          severity="success"
          role="status"
          style={rowStyle}
          onClose={() => setUploadedPaste(null)}
          action={(
            <button type="button" className="wf-btn wf-btn-inherit wf-btn-sm" onClick={selectUploadedPaste}>
              Select pasted text
            </button>
          )}
        >
          Diagnostic attached. The original text remains in your draft. Remove it to avoid sending it twice.
        </BannerAlert>
      )}

      {error && (
        <BannerAlert
          severity="error"
          role="alert"
          style={rowStyle}
          onClose={() => setError(null)}
        >
          {error}
        </BannerAlert>
      )}
    </>
  );
  return {
    inputId, triggerRef, dragActive, unavailable, busy, capability, limit, remaining,
    reviewDialog, chips, notices, fileInput, pickFile: () => inputRef.current?.click(),
  };
}

type ActiveTrayProps = Omit<AttachmentTrayProps, 'compact'>;

/** The application uses only the compact picker. Keep the standalone drop zone out of its download. */
export const ComposerAttachmentTray = (props: ActiveTrayProps) => {
  const { inputId, triggerRef, dragActive, unavailable, busy, remaining, reviewDialog, chips, notices, fileInput, pickFile }
    = useAttachments({ ...props, compact: true });
  const { attachments } = props;
  return (
    <div style={{ display: 'contents' }} aria-busy={busy}>
      {reviewDialog}
      <div
        ref={triggerRef}
        id={`${inputId}-compact-trigger`}
        role="region"
        aria-label="File attachment drop zone"
        aria-describedby={`${inputId}-guidance`}
        className={dragActive ? 'wf-attach is-dragging' : 'wf-attach'}
      >
        <Tooltip title={remaining === 0 ? 'Attachment limit reached' : props.pdfReview ? 'Attach screenshots, text or PDF' : 'Attach screenshots or files'}>
          <span>
            <button
              type="button"
              className="wf-icon-btn"
              disabled={unavailable || remaining === 0}
              aria-label="Attach screenshots or files"
              style={{ color: 'var(--wf-muted)', padding: 6 }}
              onClick={pickFile}
            >
              <Icon name="paperclip" size={18} />
            </button>
            {fileInput}
          </span>
        </Tooltip>
        <span
          id={`${inputId}-guidance`}
          className="wf-sr-only"
          style={attachments.length ? { display: 'none' } : undefined}
        >
          Add a screenshot, log, text file{props.pdfReview ? ' or PDF' : ''} · {remaining} slots available
        </span>
      </div>

      {chips}
      {notices}
    </div>
  );
};

export const AttachmentTray = ({ compact, ...props }: AttachmentTrayProps) => {
  if (!props.signedIn) return (
    <BannerAlert severity="info" variant="outlined">
      Sign in to attach screenshots, logs, or text files to this chat.
    </BannerAlert>
  );
  return compact ? <ComposerAttachmentTray {...props} /> : <DropZone {...props} />;
};

function DropZone(props: ActiveTrayProps) {
  const { inputId, triggerRef, dragActive, unavailable, busy, capability, limit, remaining,
    reviewDialog, chips, notices, fileInput, pickFile } = useAttachments(props);
  return (
    <div className="wf-stack-sm" aria-busy={busy}>
      {reviewDialog}
      <div
        ref={triggerRef}
        role="region"
        tabIndex={unavailable ? -1 : 0}
        aria-label="File attachment drop zone"
        aria-describedby={`${inputId}-guidance`}
        style={{
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 10,
          minHeight: 64,
          padding: '9px 12px',
          border: `1px dashed ${dragActive ? 'var(--wf-primary)' : 'var(--wf-border)'}`,
          borderRadius: 12,
          color: 'var(--wf-muted)',
          background: dragActive ? 'var(--wf-hover)' : 'transparent',
          transition: 'border-color 120ms ease, background-color 120ms ease',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 }}>
          <Icon name="cloudUp" size={22} style={{ color: dragActive ? 'var(--wf-primary)' : 'inherit' }} />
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
          onClick={pickFile}
        >
          <Icon name="paperclip" size={16} />
          Add files
        </button>
        {fileInput}
      </div>
      {notices}
      {chips}
    </div>
  );
}
