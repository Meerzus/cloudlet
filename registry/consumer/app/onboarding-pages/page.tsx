export const metadata = { title: 'Cloudlet registry tour across pages', robots: { index: false, follow: false } };

export default function Page() {
  return <main>
    <h1>Reports</h1>
    <p data-tour="pages-report" style={{ display: 'inline-block', padding: 12, border: '1px solid' }}>Q3 report</p>
    <button type="button" data-tour="pages-export" style={{ marginInlineStart: 48 }}>Export</button>
  </main>;
}
