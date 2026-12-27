import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ComponentProps } from 'react';
import { Message } from '../components/Message';
import { TurnInProgress } from '../components/turnState';

const renderMessage = (overrides: Partial<ComponentProps<typeof Message>> = {}) => {
  const props: ComponentProps<typeof Message> = {
    msg: {
      id: 'ai-action-1',
      role: 'ai',
      rawContent: 'Completed answer',
      timestamp: 1_700_000_000_000,
      status: 'complete',
      responseId: 'response-1',
      turnId: 'turn-1',
    },
    userAvatar: '/avatar.webp',
    userName: 'Member',
    onEdit: vi.fn(),
    onRegenerate: vi.fn(),
    onRetry: vi.fn(),
    isLastMessage: true,
    isStreaming: false,
    onSpeak: vi.fn(),
    onFeedback: vi.fn(),
    ...overrides,
  };

  return render(
    <div id="wf-chat-window"><Message {...props} /></div>,
  );
};

describe('turn controls', () => {
  it('blocks historical regeneration during a turn and restores the original action', () => {
    const onRegenerate = vi.fn();
    const message = <Message msg={{ id: 'prior', role: 'ai', rawContent: 'Earlier', timestamp: 1 }}
      userName="Member" userAvatar="" isStreaming={false} isLastMessage={false} canBranch
      onRetry={vi.fn()} onEdit={vi.fn()} onRegenerate={onRegenerate} />;
    const view = (busy: boolean) => <TurnInProgress value={busy}>{message}</TurnInProgress>;
    const { rerender } = render(view(false));
    const copy = screen.getByLabelText('Copy message content');
    expect(screen.getByLabelText('Regenerate response')).toBeVisible();
    rerender(view(true));
    expect(screen.queryByLabelText('Regenerate response')).toBeNull();
    expect(screen.getByLabelText('Copy message content')).toBe(copy);
    rerender(view(false));
    fireEvent.click(screen.getByLabelText('Regenerate response'));
    expect(onRegenerate).toHaveBeenCalledExactlyOnceWith('prior');
  });

  it('blocks retry and edit in an already-open menu without blocking a permalink', async () => {
    const message = <Message msg={{ id: 'failed', role: 'user', rawContent: 'Question', timestamp: 1, status: 'failed' }}
      userName="Member" userAvatar="" isStreaming={false} isLastMessage={false} canBranch
      onRetry={vi.fn()} onEdit={vi.fn()} onRegenerate={vi.fn()} onCopyPermalink={vi.fn()} />;
    const view = (busy: boolean) => (
      <div id="wf-chat-window"><TurnInProgress value={busy}>{message}</TurnInProgress></div>
    );
    const { rerender } = render(view(false));
    expect(screen.getByLabelText('Retry message')).toBeVisible();
    fireEvent.click(screen.getByLabelText('Message actions'));
    expect(await screen.findByText('Edit message')).toBeVisible();
    rerender(view(true));
    expect(screen.queryByLabelText('Retry message')).toBeNull();
    expect(screen.queryByText('Edit message')).toBeNull();
    expect(screen.getByText('Copy link to this message')).toBeVisible();
    rerender(view(false));
    expect(screen.getByText('Edit message')).toBeVisible();
  });
});

const channel = (value: number): number => {
  const normalized = value / 255;
  return normalized <= 0.04045
    ? normalized / 12.92
    : ((normalized + 0.055) / 1.055) ** 2.4;
};

const luminance = (hex: string): number => {
  const value = hex.replace('#', '');
  return 0.2126 * channel(Number.parseInt(value.slice(0, 2), 16))
    + 0.7152 * channel(Number.parseInt(value.slice(2, 4), 16))
    + 0.0722 * channel(Number.parseInt(value.slice(4, 6), 16));
};

const contrast = (first: string, second: string): number => {
  const [lighter, darker] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
};

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  cleanup();
});

describe('message action menu', () => {
  it('identifies the selected answer when regenerating an earlier approach', () => {
    const onRegenerate = vi.fn();
    renderMessage({ isLastMessage: false, canBranch: true, onRegenerate });
    fireEvent.click(screen.getByRole('button', { name: 'Regenerate response' }));
    expect(onRegenerate).toHaveBeenCalledExactlyOnceWith('ai-action-1');
  });

  it('keeps primary actions visible and places secondary actions in one accessible menu', async () => {
    renderMessage();

    expect(screen.getByRole('button', { name: 'Copy message content' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Regenerate response' })).toBeVisible();
    expect(screen.queryByRole('menuitem', { name: 'Read aloud' })).not.toBeInTheDocument();

    const trigger = screen.getByRole('button', { name: 'Message actions' });
    trigger.focus();
    expect(trigger).toHaveFocus();
    fireEvent.click(trigger);

    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByRole('menu', { name: 'Message actions' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Read aloud' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Helpful' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Not helpful' })).toHaveAttribute('aria-pressed', 'false');

    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });

  it('copies a stable message permalink through the host callback', async () => {
    const onCopyPermalink = vi.fn().mockResolvedValue(undefined);
    const { container } = renderMessage({ onCopyPermalink });

    expect(container.querySelector('#wf-message-ai-action-1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Message actions' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Copy link to this message' }));

    await waitFor(() => expect(onCopyPermalink).toHaveBeenCalledWith('ai-action-1'));
    expect(screen.getByRole('status')).toHaveTextContent('Link to message copied.');
  });
});

describe('code snippet download', () => {
  it('defers object URL revocation by 10 seconds like the export helpers', () => {
    const createObjectURL = vi.fn().mockReturnValue('blob:snippet');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderMessage({
      msg: {
        id: 'ai-code-1',
        role: 'ai',
        rawContent: '```js\nconsole.log("hi");\n```',
        timestamp: 1_700_000_000_000,
        status: 'complete',
      },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Download code' }));

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(9_999);
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:snippet');
  });
});

describe('chat theme contrast', () => {
  it('uses the lighter brand blue in dark mode with readable control text', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/App.css'), 'utf8');
    const darkBlock = css.slice(css.indexOf('[data-color-scheme="dark"]'));
    const primary = /--wf-primary:\s*(#[0-9a-fA-F]{6})/.exec(darkBlock)?.[1] ?? '#75b6e7';
    const surface = /--wf-surface:\s*(#[0-9a-fA-F]{6})/.exec(darkBlock)?.[1] ?? '#292929';
    const onPrimary = /--wf-on-primary:\s*(#[0-9a-fA-F]{6})/.exec(darkBlock)?.[1] ?? '#0e1726';

    expect(primary.toLowerCase()).toBe('#75b6e7');
    expect(contrast(primary, surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(primary, onPrimary)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('copied and printed answers', () => {
  const cite = '\uE200cite\uE202https://learn.microsoft.com/x\uE201';
  const copy = async (role: 'ai' | 'user') => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    renderMessage({ msg: { id: 'copy-1', role, rawContent: 'Turn it off.' + cite, timestamp: 1, status: 'complete' } });
    fireEvent.click(screen.getByLabelText('Copy message content'));
    await waitFor(() => expect(writeText).toHaveBeenCalledOnce());
    return writeText.mock.calls[0][0] as string;
  };

  it('copies citations from an answer as Markdown links', async () => {
    expect(await copy('ai')).toBe('Turn it off. [learn.microsoft.com](https://learn.microsoft.com/x)');
  });

  it('copies a question exactly as written', async () => {
    expect(await copy('user')).toBe('Turn it off.' + cite);
  });

  it('copies a command without the line break that would run it', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    renderMessage({ msg: { id: 'code-1', role: 'ai', rawContent: '```cmd\necho one\nnet user Old /delete\n```', timestamp: 1, status: 'complete' } });
    fireEvent.click(screen.getByRole('button', { name: 'Copy code' }));
    expect(writeText).toHaveBeenCalledExactlyOnceWith('echo one\nnet user Old /delete');
  });

  it('lets the text decide its own direction', () => {
    const { container } = renderMessage();
    expect(container.querySelector('.message-content')).toHaveAttribute('dir', 'auto');
  });

  it('lets the print rule for sources win over the screen rule', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/App.css'), 'utf8');
    const hidden = css.lastIndexOf('.wf-print-sources { display: none; }');
    expect(hidden).toBeGreaterThan(-1);
    expect(hidden).toBeLessThan(css.indexOf('@media print'));
  });
});

describe('file and source boundaries', () => {
  afterEach(cleanup);
  it('shows evidence-only files without fake links, repeating names, handles or internal excerpts', () => {
    const id = 'att_' + '1'.repeat(32);
    const { container } = renderMessage({
      msg: {
        id: 'files', role: 'ai', rawContent: 'Read the log.', timestamp: 1, status: 'complete',
        details: { evidence: [
          { id: 'diag', attachment_id: id, kind: 'diagnostic', title: 'reviewed.log', line_start: 1, line_end: 247,
            excerpt: 'private log excerpt', url: 'https://example.com/secret' },
          { id: 'diag2', kind: 'diagnostic', title: 'v2_recent_activity.md' },
          { id: 'ms', kind: 'microsoft', title: 'Retrieved only', url: 'https://example.com/not-cited' },
        ] },
      },
      answerContext: { recovery: 'limited', supplied: [
        { id, name: 'reviewed.log', size: 1000, mime: 'text/plain' },
        { id: 'untitled', name: 'Settings.png', size: 123, mime: 'image/png' },
      ] },
    });
    expect(screen.getByText('Files supplied')).toBeVisible();
    expect(screen.getByText('reviewed.log · lines 1–247')).toBeVisible();
    expect(screen.getByText('Settings.png')).toBeVisible();
    expect(screen.getByRole('note')).toHaveTextContent('Only part');
    expect(screen.queryByText('Cited links')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    expect(container.textContent?.match(/reviewed\.log/g)).toHaveLength(1);
    expect(container.innerHTML).not.toMatch(/att_1111|private log excerpt|v2_recent_activity|Retrieved only|example\.com/);
  });

  it('separates supplied files from numbered citations and never uses an opaque ID as a label', () => {
    const { container } = renderMessage({
      msg: { id: 'sources', role: 'ai', rawContent: 'See [example.com](https://example.com/doc).',
        timestamp: 1, status: 'complete', annotations: [
          { type: 'url_citation', url: 'https://example.com/doc', title: 'Documentation' },
          { type: 'container_file_citation', containerId: 'private_container_id', fileId: 'private_file_id',
            filename: 'private_container_id' },
          { type: 'file_path', fileId: 'private_file_id' },
        ],
        details: { evidence: [{ id: 'uploaded', kind: 'diagnostic', title: 'setup.log' }] } },
    });
    expect(screen.getAllByRole('link', { name: 'Documentation' })).toHaveLength(1);
    expect(screen.getByRole('listitem', { name: 'Source 1: Documentation' })).toBeVisible();
    expect(screen.getByText('setup.log')).toBeVisible();
    expect(container.innerHTML).not.toMatch(/private_(container|file)_id/);
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('keeps code and paragraph boundaries in the keyboard picker without control labels or markup', () => {
    renderMessage({
      msg: { id: 'keyboard', role: 'ai', status: 'complete', timestamp: 1,
        rawContent: 'See **Settings**.\n\n```powershell\nGet-Date\n\nGet-Help\n```\n\nSee [example.com](https://example.com/doc).' },
      onQuote: vi.fn(), onCopyPermalink: vi.fn(),
    });
    fireEvent.click(screen.getByLabelText('Message actions'));
    fireEvent.click(screen.getByText('Ask about selection'));
    const field = screen.getByLabelText<HTMLTextAreaElement>('Select text from the answer');
    expect(field.value).toContain('See Settings.\n');
    expect(field.value).toContain('Get-Date\n\nGet-Help');
    expect(field.value).not.toMatch(/Wrap|Copy|Download|https:|\*\*|```/);
  });

  it.each(['interrupted', 'stopped', 'sending', 'failed'] as const)('excludes %s rows from quoting and voting', status => {
    const { container } = renderMessage({
      msg: { id: 'unfinished', role: 'ai', rawContent: 'Partial', status, timestamp: 1 },
      isStreaming: status === 'sending', onQuote: vi.fn(), onAnswerAction: vi.fn(),
    });
    expect(container.querySelector('[data-wf-answer]')).toBeNull();
    expect(screen.queryByText('Still unresolved')).toBeNull();
    if (status !== 'sending') fireEvent.click(screen.getByLabelText('Message actions'));
    expect(screen.queryByText('Ask about selection')).toBeNull();
  });
});
