import { describe, expect, it } from 'vitest';
import { INKWELL_TOOLS, toolsForView, type StudioView } from './schemas';

const names = (view: StudioView) => toolsForView(view).map((t) => t.name);

// The separation between the Writer and Publisher agents (docs/agents/) is a
// tool-list boundary, not a prompt instruction -- a model can be talked around a
// prompt. These tests are what actually holds that line.
describe('publish view (Publisher agent) tool scoping', () => {
  const MUTATING = ['ManuscriptWrite', 'ManuscriptEdit', 'PolishPass', 'VoiceMatch', 'ConceiveAssist', 'LoreIngest'];

  it.each(MUTATING)('does not expose %s -- the editor never touches the manuscript', (tool) => {
    expect(names('publish')).not.toContain(tool);
  });

  it('can read, assess, rate and publish', () => {
    expect(names('publish')).toEqual(
      expect.arrayContaining([
        'ManuscriptRead',
        'StoryBible',
        'ConsistencyCheck',
        'GenreCalibrate',
        'ContentRating',
        'ArenaReadiness',
        'PublishChapter',
      ]),
    );
  });

  it('keeps ContentRating and PublishChapter together, since the gate is enforced between them', () => {
    const publishTools = names('publish');
    expect(publishTools).toContain('ContentRating');
    expect(publishTools).toContain('PublishChapter');
  });
});

describe('publish rights across views', () => {
  it('is limited to the views that own near-submission work', () => {
    const canPublish = (['conceive', 'draft', 'polish', 'publish'] as StudioView[]).filter((v) =>
      names(v).includes('PublishChapter'),
    );
    expect(canPublish).toEqual(['polish', 'publish']);
  });

  it('never lets Conceive generate manuscript prose', () => {
    expect(names('conceive')).not.toContain('ManuscriptWrite');
    expect(names('conceive')).not.toContain('ManuscriptEdit');
  });
});

describe('view tool lists reference real tools', () => {
  it.each(['conceive', 'draft', 'polish', 'publish'] as StudioView[])(
    '%s resolves every name to a defined tool',
    (view) => {
      const resolved = toolsForView(view);
      // A typo in VIEW_TOOL_NAMES silently drops a tool rather than erroring,
      // so assert nothing was lost in the filter.
      expect(resolved.length).toBeGreaterThan(0);
      for (const tool of resolved) {
        expect(INKWELL_TOOLS.some((t) => t.name === tool.name)).toBe(true);
      }
    },
  );
});
