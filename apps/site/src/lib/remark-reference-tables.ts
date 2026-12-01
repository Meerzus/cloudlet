interface MdNode {
  type: string;
  value?: string;
  depth?: number;
  children?: MdNode[];
  data?: { hProperties?: Record<string, string> };
}

interface MdFile {
  path?: string;
  history?: string[];
}

/** Reference pages live in an `api/` folder (`content/docs/<lang>/components/toaster/api/`). */
const REFERENCE_PAGE = /[\\/]api[\\/][^\\/]+\.mdx$/u;
/**
 * Single-page components whose reference is the `## API Reference` section of their own page: the
 * tables of that section are marked the same way, the rest of the page is left alone.
 */
const REFERENCE_SECTION_PAGE = /[\\/]components[\\/]notification-center\.mdx$/u;

const text = (node: MdNode): string => node.value ?? (node.children ?? []).map(text).join('');

function setProperty(node: MdNode, name: string, value: string) {
  node.data = { ...node.data, hProperties: { ...node.data?.hProperties, [name]: value } };
}

function visitTables(node: MdNode, visit: (table: MdNode) => void) {
  if (node.type === 'table') visit(node);
  else for (const child of node.children ?? []) visitTables(child, visit);
}

/** The top-level nodes of the page's `## API Reference` section, up to the next second-level heading. */
function referenceSection(tree: MdNode): MdNode[] {
  const nodes = tree.children ?? [];
  const start = nodes.findIndex((node) => node.type === 'heading' && node.depth === 2 && text(node).trim() === 'API Reference');
  if (start < 0) return [];
  const end = nodes.findIndex((node, index) => index > start && node.type === 'heading' && (node.depth ?? 0) <= 2);
  return nodes.slice(start + 1, end < 0 ? undefined : end);
}

/**
 * Marks the tables of the Reference pages so that they fit the article: every table gets
 * `data-reference`, a table of three or more columns also `data-grid` (its column count), and
 * every body cell gets its column name as `data-label` (and `data-empty` when it is just "—").
 * `docs.css` lays a grid row out as its first columns on one aligned line (Prop · Type · Default)
 * with the last column, the description, under it; below 40rem every row becomes a
 * card that labels its middle columns and leaves out empty ones. No table scrolls sideways.
 * On a page of `REFERENCE_SECTION_PAGE`, only the tables of its API Reference section.
 */
export function remarkReferenceTables() {
  return (tree: MdNode, file: MdFile) => {
    const path = file.path ?? file.history?.at(-1) ?? '';
    const roots = REFERENCE_PAGE.test(path) ? [tree] : REFERENCE_SECTION_PAGE.test(path) ? referenceSection(tree) : [];
    for (const root of roots) visitTables(root, (table) => {
      const [head, ...rows] = table.children ?? [];
      const labels = (head?.children ?? []).map((cell) => text(cell).trim());
      setProperty(table, 'data-reference', '');
      if (labels.length >= 3) setProperty(table, 'data-grid', String(labels.length));
      for (const row of rows) {
        (row.children ?? []).forEach((cell, index) => {
          setProperty(cell, 'data-label', labels[index] ?? '');
          if (text(cell).trim() === '—') setProperty(cell, 'data-empty', '');
        });
      }
    });
  };
}
