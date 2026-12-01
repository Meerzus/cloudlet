import { describe, expect, it } from 'vitest';
import { remarkReferenceTables } from '../../apps/site/src/lib/remark-reference-tables';

/**
 * The Reference tables' phone layout: every table of an `api/` page, and on a single-page component
 * whose reference is a section of its own page, only the tables of that `## API Reference` section.
 */
type Node = { type: string; value?: string; depth?: number; children?: Node[]; data?: { hProperties?: Record<string, string> } };

const cell = (value: string): Node => ({ type: 'tableCell', children: [{ type: 'text', value }] });
const table = (...rows: string[][]): Node => ({ type: 'table', children: rows.map((row) => ({ type: 'tableRow', children: row.map(cell) })) });
const heading = (depth: number, value: string): Node => ({ type: 'heading', depth, children: [{ type: 'text', value }] });
const marked = (node: Node) => node.data?.hProperties?.['data-reference'] !== undefined;

function run(path: string, children: Node[]) {
  remarkReferenceTables()({ type: 'root', children }, { path });
}

describe('remarkReferenceTables', () => {
  it('marks every table of a Reference page, with column labels and empty cells', () => {
    const props = table(['Prop', 'Type', 'Default', 'Description'], ['side', "'left'", '—', 'The edge.']);
    run('content/docs/en/components/toaster/api/toaster.mdx', [heading(2, 'Props'), props]);
    expect(props.data?.hProperties).toEqual({ 'data-reference': '', 'data-grid': '4' });
    const [, row] = props.children ?? [];
    expect(row?.children?.map((item) => item.data?.hProperties)).toEqual([
      { 'data-label': 'Prop' }, { 'data-label': 'Type' }, { 'data-label': 'Default', 'data-empty': '' }, { 'data-label': 'Description' },
    ]);
  });

  it('marks only the API Reference section of the notification center page', () => {
    const usage = table(['Option', 'Description'], ['a', 'b']);
    const exports = table(['Export', 'What it is'], ['a', 'b']);
    const props = table(['Prop', 'Type', 'Default', 'Description'], ['a', 'b', 'c', 'd']);
    run('/site/content/docs/en/components/notification-center.mdx', [
      heading(2, 'Usage'), usage, heading(2, 'API Reference'), exports, heading(3, 'NotificationCenter props'), props,
    ]);
    expect(marked(usage)).toBe(false);
    expect(exports.data?.hProperties).toEqual({ 'data-reference': '' });
    expect(props.data?.hProperties).toEqual({ 'data-reference': '', 'data-grid': '4' });
  });

  it('stops at the next second-level heading and leaves other component pages alone', () => {
    const inside = table(['Prop', 'Type', 'Default', 'Description'], ['a', 'b', 'c', 'd']);
    const after = table(['Key', 'Description'], ['a', 'b']);
    run('content/docs/en/components/notification-center.mdx', [heading(2, 'API Reference'), inside, heading(2, 'Later'), after]);
    expect(marked(inside)).toBe(true);
    expect(marked(after)).toBe(false);
    const onboarding = table(['Prop', 'Type', 'Default', 'Description'], ['a', 'b', 'c', 'd']);
    run('content/docs/en/components/onboarding.mdx', [heading(2, 'API Reference'), onboarding]);
    expect(marked(onboarding)).toBe(false);
  });
});
