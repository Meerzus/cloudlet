/**
 * The order of the docs search's pages: the engine ranks pages by how many of their sections match,
 * so a page that is about the word ("Agents" for "agent") can sink under pages that only mention it
 * often. Pages whose title holds every word of the query come first; otherwise the engine's order
 * stays.
 */
export function titleFirst<Group>(groups: readonly Group[], query: string, title: (group: Group) => string): Group[] {
  const words = query.toLowerCase().split(/\s+/u).filter(Boolean);
  if (words.length === 0) return [...groups];
  const named = (group: Group) => {
    const text = title(group).toLowerCase();
    return words.every((word) => text.includes(word));
  };
  return [...groups.filter(named), ...groups.filter((group) => !named(group))];
}

/** Matching sections the search keeps per page, so one page that mentions the word often does not crowd the others out of the results. */
export const SEARCH_SECTIONS_PER_PAGE = 5;
