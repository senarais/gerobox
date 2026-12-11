import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const { parseVisionVerdict } = await import('@/server/vision/verifyScreenshot');

describe('parseVisionVerdict', () => {
  it('parses a plain JSON verdict', () => {
    expect(parseVisionVerdict('{"verdict":"PASS","reason":"ad visible"}')).toEqual({ verdict: 'PASS', reason: 'ad visible' });
  });

  it('parses FAIL', () => {
    expect(parseVisionVerdict('{"verdict":"FAIL","reason":"black screen"}')).toEqual({ verdict: 'FAIL', reason: 'black screen' });
  });

  it('tolerates markdown code fences and surrounding text', () => {
    expect(parseVisionVerdict('Here you go:\n```json\n{"verdict":"PASS","reason":"ok"}\n```')).toEqual({
      verdict: 'PASS',
      reason: 'ok',
    });
  });

  it('falls back to UNSURE on invalid JSON', () => {
    const r = parseVisionVerdict('not json at all');
    expect(r.verdict).toBe('UNSURE');
    expect(r.reason.length).toBeGreaterThan(0);
  });

  it('rejects an unknown verdict value', () => {
    expect(parseVisionVerdict('{"verdict":"MAYBE","reason":"hmm"}').verdict).toBe('UNSURE');
  });

  it('truncates an over-long reason', () => {
    const r = parseVisionVerdict(`{"verdict":"FAIL","reason":"${'x'.repeat(500)}"}`);
    expect(r.reason.length).toBe(200);
  });
});
