import { describe, expect, it } from 'vitest';
import {
  decodeDiagnosticBytes,
  diagnosticBudgetErrors,
  readDiagnosticFile,
  reviewedDiagnosticFile,
  suggestDiagnosticRedactions,
  utf8Size,
} from '../services/diagnosticFiles';
import type { DiagnosticAttachmentCapability } from '../services/diagnosticFiles';

const capability: DiagnosticAttachmentCapability = {
  enabled: true,
  maxAttachments: 4,
  maxImageBytes: 8 * 1024 * 1024,
  maxTextFileBytes: 1024 * 1024,
  maxTotalTextBytes: 128 * 1024,
  maxTotalImageBytes: 16 * 1024 * 1024,
};

const utf16 = (source: string, littleEndian: boolean): Uint8Array => {
  const bytes = new Uint8Array(2 + source.length * 2);
  bytes.set(littleEndian ? [0xff, 0xfe] : [0xfe, 0xff]);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < source.length; i += 1) view.setUint16(2 + i * 2, source.charCodeAt(i), littleEndian);
  return bytes;
};

describe('reviewed Windows diagnostic files', () => {
  it.each([true, false])('decodes BOM UTF-16 (little endian: %s) without losing Unicode or lines', littleEndian => {
    expect(decodeDiagnosticBytes(utf16('Windows\r\nTempérature: 42°C 😀\rNext', littleEndian)))
      .toBe('Windows\nTempérature: 42°C 😀\nNext');
  });

  it('keeps XML inert, including external entities and markup', () => {
    const xml = '<!DOCTYPE report [<!ENTITY source SYSTEM "file:///etc/passwd">]>\n<report>&source;</report>';
    expect(decodeDiagnosticBytes(new TextEncoder().encode(xml))).toBe(xml);
  });

  it.each([
    new Uint8Array([0x4d, 0x5a, 0, 0, 0]),
    new Uint8Array([0xc3, 0x28]),
    new Uint8Array([0xff, 0xfe, 0x00, 0x00, 0x41, 0, 0, 0]),
    new Uint8Array([0x41, 0, 0x42, 0]),
    new Uint8Array([0xff, 0xfe, 0x00, 0xd8]),
  ])('rejects binary, malformed UTF-8/UTF-16 and UTF-32', bytes => {
    expect(() => decodeDiagnosticBytes(bytes)).toThrow(/binary|valid UTF|UTF-32/i);
  });

  it('suggests explicit, idempotent redactions while preserving diagnostic lines', () => {
    const source = 'password="private value"\nauthorization: Bearer private-token\nEmail: person@example.com\nC:\\Users\\Alice\\Desktop\\dxdiag.log\nBuild=26100';
    const suggestion = suggestDiagnosticRedactions(source);
    expect(suggestion.count).toBe(4);
    expect(suggestion.text).not.toContain('private');
    expect(suggestion.text).not.toContain('person@example.com');
    expect(suggestion.text).not.toContain('Alice');
    expect(suggestion.text.split('\n')).toHaveLength(source.split('\n').length);
    expect(suggestion.text).toContain('Build=26100');
    expect(suggestDiagnosticRedactions(suggestion.text)).toEqual({ text: suggestion.text, count: 0 });
    expect(source).toContain('person@example.com');
  });

  it('builds a UTF-8 derivative and leaves original diagnostic bytes untouched', async () => {
    const bytes = utf16('First\r\nSecond', true);
    const original = new File([new Uint8Array(bytes)], 'DxDiag.log', { type: 'application/octet-stream' });
    const text = await readDiagnosticFile(original, capability.maxTextFileBytes);
    const derivative = reviewedDiagnosticFile(original.name, `${text}\nReviewed`);
    expect(derivative.name).toBe('DxDiag.log.reviewed.txt');
    expect(derivative.type).toBe('text/plain');
    expect(await readDiagnosticFile(derivative, capability.maxTextFileBytes)).toBe('First\nSecond\nReviewed');
    expect(original.size).toBe(bytes.byteLength);
    expect(utf8Size('é😀')).toBe(6);
  });

  it('redacts user directory names containing spaces and labeled tokens', () => {
    const suggestion = suggestDiagnosticRedactions('C:\\Users\\A Synthetic Person\\Desktop\\report.log\ntoken=synthetic-secret');
    expect(suggestion.count).toBe(2);
    expect(suggestion.text).toBe('C:\\Users\\[REDACTED]\\Desktop\\report.log\ntoken=[REDACTED]');
  });

  it.each([
    ['Authorization: Basic dXNlcjpwYXNz', 'Authorization: [REDACTED]'],
    ['Proxy-Authorization: NTLM TlRMTVNTUAAB', 'Proxy-Authorization: [REDACTED]'],
    ['authorization: Token 0123abcd', 'authorization: [REDACTED]'],
    ['Authorization: Digest username="alice", realm="x", response="6629fae"', 'Authorization: [REDACTED]'],
    ['token: Basic\nBuild=26100', 'token: [REDACTED]\nBuild=26100'],
  ])('redacts the credential after its scheme: %s', (source, expected) => {
    expect(suggestDiagnosticRedactions(source)).toEqual({ text: expected, count: 1 });
    expect(suggestDiagnosticRedactions(expected).count).toBe(0);
  });

  it.each([
    '{"password": "hunter2"}', '{"password":"hun\\"ter2"}', "{'api_key': 'hunter2'}",
    'password="hun ter2\\"', 'client_secret=hunter2', 'refresh_token: hunter2', 'DB_PASSWORD=hunter2', 'Key Content            : hunter2',
    '<password>hunter2</password>', '<AdministratorPassword>\n  <Value>hunter2</Value>', '<keyMaterial>hunter2 with spaces</keyMaterial>',
    '<wifi:clientSecret type="x">hunter2</wifi:clientSecret>',
  ])('finds the secret in %s', source => {
    const suggestion = suggestDiagnosticRedactions(source);
    expect(suggestion.count).toBe(1);
    expect(suggestion.text).not.toMatch(/hun|ter2/);
    expect(suggestDiagnosticRedactions(suggestion.text).count).toBe(0);
  });

  it('keeps the error that follows a user folder and ordinary values', () => {
    expect(suggestDiagnosticRedactions('Cannot open C:\\Users\\john: access denied, error 0x80070005').text)
      .toBe('Cannot open C:\\Users\\[REDACTED]: access denied, error 0x80070005');
    // A folder name may hold punctuation, so take all of it when a path goes on.
    for (const name of ["Sean O'Brien", 'Doe, John', 'John (Work)', 'j;d']) {
      expect(suggestDiagnosticRedactions(`Missing C:\\Users\\${name}\\AppData\\x.dll`).text).toBe('Missing C:\\Users\\[REDACTED]\\AppData\\x.dll');
    }
    expect(suggestDiagnosticRedactions(String.raw`{"path":"C:\\Users\\Pat O'Brien\\x.log"}`).text).toBe(String.raw`{"path":"C:\\Users\\[REDACTED]\\x.log"}`);
    expect(suggestDiagnosticRedactions('dbPassword=hunter2 CLIENT-SECRET: abc').text).toBe('dbPassword=[REDACTED] CLIENT-SECRET: [REDACTED]');
    expect(suggestDiagnosticRedactions('<add key="DbPassword" value="hunter2" />').text).toBe('<add key="DbPassword" value=[REDACTED] />');
    expect(suggestDiagnosticRedactions('mail first.last+tag@mail.example.com now').text).toBe('mail [REDACTED EMAIL] now');
    const assembly = 'System.Xml, Version=4.0.0.0, PublicKeyToken=b77a5c561934e089';
    expect(suggestDiagnosticRedactions(assembly).text).toBe(assembly);
    expect(suggestDiagnosticRedactions("Folder 'C:\\Users\\Sean O'Brien' is missing").text).toBe("Folder 'C:\\Users\\[REDACTED]' is missing");
    for (const source of ['PublicKeyToken=31bf3856ad364e35', '<Version>10.0.26100</Version>', 'PasswordLastSet: 2026-01-02']) {
      expect(suggestDiagnosticRedactions(source)).toEqual({ text: source, count: 0 });
    }
  });

  it('rejects an oversized original before reading it', async () => {
    await expect(readDiagnosticFile(new File(['12345'], 'large.log'), 4)).rejects.toThrow(/original file exceeds/);
  });

  it('checks combined text and image budgets against existing and new files', () => {
    const text = (name: string, size: number) => ({ name, mime: 'text/plain', size });
    expect(diagnosticBudgetErrors([text('existing.txt', 65536), text('reviewed.txt', 65536)], capability)).toEqual([]);
    expect(diagnosticBudgetErrors([text('existing.txt', 65536), text('reviewed.txt', 65537)], capability))
      .toEqual([expect.stringMatching(/131,073 bytes.*131,072.*no text will be truncated/)]);
    expect(diagnosticBudgetErrors(Array.from({ length: 5 }, (_, i) => text(`${i}.txt`, 1)), capability))
      .toContain('Choose no more than 4 files for this message.');
    expect(diagnosticBudgetErrors([
      { name: 'one.png', mime: 'image/png', size: 8 * 1024 * 1024 },
      { name: 'two.png', mime: 'image/png', size: 8 * 1024 * 1024 },
      { name: 'three.png', mime: 'image/png', size: 1 },
    ], capability)).toEqual([expect.stringMatching(/Selected images total/)]);
  });
});
