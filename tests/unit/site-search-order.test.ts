import { describe, expect, it } from 'vitest';
import { titleFirst } from '@/lib/search-order';

const order = (titles: string[], query: string) => titleFirst(titles, query, (title) => title);

describe('titleFirst', () => {
  it('puts pages whose title holds the word first and keeps the engine order otherwise', () => {
    const engine = ['toasterAgent', 'Color picker', 'Onboarding', 'Types', 'createAgent', 'Agents', 'Controller'];
    expect(order(engine, 'agent')).toEqual(['toasterAgent', 'createAgent', 'Agents', 'Color picker', 'Onboarding', 'Types', 'Controller']);
  });

  it('needs every word of the query in the title and ignores case and extra spaces', () => {
    expect(order(['Accessibility', 'Labels & announcements', 'Live region'], '  LIVE   region ')).toEqual(['Live region', 'Accessibility', 'Labels & announcements']);
    expect(order(['Accessibility', 'Live updates'], 'live region')).toEqual(['Accessibility', 'Live updates']);
  });

  it('leaves the order for an empty query', () => {
    expect(order(['B', 'A'], '  ')).toEqual(['B', 'A']);
  });
});
