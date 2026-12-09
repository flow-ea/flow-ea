import { describe, expect, it } from 'vitest';
import { linkLabel, safeUrl } from './links';

describe('4.1: links in a catalogue', () => {
  it('names a LeanIX fact sheet LeanIX once the template is applied, and any other address by its site', () => {
    const sheet = 'https://acme.leanix.net/acmeprod/factsheet/Application/0b5f1c3e-1d2a-4c55-9a77-123456789abc';
    expect(linkLabel(sheet, true)).toBe('LeanIX');
    expect(linkLabel(sheet)).toBe('acme.leanix.net');
    expect(linkLabel('https://www.example.com/a/very/long/path', true)).toBe('example.com');
    expect(linkLabel('https://notleanix.net/x', true)).toBe('notleanix.net');
  });
  it('follows only web addresses', () => {
    expect(safeUrl('https://example.com')).toBe('https://example.com');
    expect(safeUrl('javascript:alert(1)')).toBeNull();
    expect(safeUrl('not a url')).toBeNull();
  });
});
