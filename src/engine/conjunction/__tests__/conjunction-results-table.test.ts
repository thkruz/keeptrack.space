import { renderConjunctionTable } from '@app/engine/conjunction/conjunction-results-table';

interface Row {
  a: string;
  b: number;
}

const rows: Row[] = [
  { a: 'x', b: 1 },
  { a: 'y', b: 2 },
];

describe('conjunction-results-table', () => {
  it('renders a header row plus one body row per item, with hooks', () => {
    const tbl = document.createElement('table');

    renderConjunctionTable(
      tbl,
      rows,
      [
        { header: 'A', cell: (r) => r.a },
        { header: 'B', cell: (r) => r.b.toFixed(1), className: 'b-cell' },
      ],
      { rowClass: 'evt link', rowData: (r) => ({ scc: r.a }) }
    );

    expect(tbl.querySelectorAll('thead th')).toHaveLength(2);
    expect(tbl.querySelectorAll('tbody tr')).toHaveLength(2);

    const firstRow = tbl.querySelector('tbody tr') as HTMLTableRowElement;

    expect(firstRow.className).toBe('evt link');
    expect(firstRow.dataset.row).toBe('0');
    expect(firstRow.dataset.scc).toBe('x');
    expect(firstRow.querySelector('.b-cell')!.textContent).toBe('1.0');
  });

  it('clears existing content before rendering', () => {
    const tbl = document.createElement('table');

    tbl.innerHTML = '<tbody><tr><td>old</td></tr></tbody>';
    renderConjunctionTable(tbl, [], [{ header: 'A', cell: () => '' }], { rowClass: 'r' });

    expect(tbl.querySelectorAll('tbody tr')).toHaveLength(0);
    expect(tbl.querySelectorAll('thead th')).toHaveLength(1);
  });

  it('marks sortable headers and the active sort column with an arrow', () => {
    const tbl = document.createElement('table');
    const columns = [
      { header: 'A', cell: (r: Row) => r.a, sortKey: 'a' },
      { header: 'B', cell: (r: Row) => String(r.b), sortKey: 'b' },
      { header: 'C', cell: () => '' },
    ];

    renderConjunctionTable(tbl, rows, columns, { rowClass: 'r', sort: { key: 'b', asc: false } });

    const ths = tbl.querySelectorAll('thead th');

    expect(ths[0].classList.contains('kt-sortable')).toBe(true);
    expect((ths[0] as HTMLElement).dataset.sortKey).toBe('a');
    expect(ths[0].classList.contains('kt-sort-active')).toBe(false);
    expect(ths[0].textContent).toBe('A');
    expect(ths[1].classList.contains('kt-sort-active')).toBe(true);
    expect(ths[1].textContent).toBe('B ▼');
    expect(ths[2].classList.contains('kt-sortable')).toBe(false);

    renderConjunctionTable(tbl, rows, columns, { rowClass: 'r', sort: { key: 'b', asc: true } });
    expect(tbl.querySelectorAll('thead th')[1].textContent).toBe('B ▲');
  });
});
