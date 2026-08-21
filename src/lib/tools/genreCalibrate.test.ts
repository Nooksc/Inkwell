import { describe, it, expect } from 'vitest';
import { genreCalibrate } from './genreCalibrate';
import { ToolError } from './errors';

describe('genreCalibrate', () => {
  it('echoes the request and includes subversion framing', () => {
    const result = genreCalibrate({ genre: 'cozy mystery', format: 'novel', request: 'pacing_check' });
    expect(result.genre).toBe('cozy mystery');
    expect(result.format).toBe('novel');
    expect(result.framing).toMatch(/subvert/i);
  });

  it('throws when a required field is missing', () => {
    expect(() => genreCalibrate({ genre: '', format: 'novel', request: 'pacing_check' })).toThrow(ToolError);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(() => genreCalibrate({ genre: 'litRPG', format: undefined as any, request: 'pacing_check' })).toThrow(ToolError);
  });
});
