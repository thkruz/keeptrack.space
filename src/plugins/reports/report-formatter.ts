/**
 * /////////////////////////////////////////////////////////////////////////////
 *
 * report-formatter.ts turns a {@link ReportData} table into the text the report
 * window shows and the file the user downloads. It is pure (no DOM): the plugin
 * owns the popup/Blob/clipboard side-effects, this module only produces strings.
 *
 * Three output formats are supported: a fixed-width aligned text table (the
 * on-screen preview and .txt download), comma-separated values, and JSON.
 *
 * https://keeptrack.space
 *
 * @Copyright (C) 2025 Kruczek Labs LLC
 *
 * KeepTrack is free software: you can redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later version.
 *
 * KeepTrack is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY;
 * without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License along with
 * KeepTrack. If not, see <http://www.gnu.org/licenses/>.
 *
 * /////////////////////////////////////////////////////////////////////////////
 */

import { appendCsvBrandFooter, appendTextBrandFooter } from '@app/engine/utils/branding';
import { ReportData, ReportTable } from './reports-core';

export type ReportFormat = 'text' | 'csv' | 'json';

export interface DownloadPayload {
  content: string;
  /** File extension without the dot. */
  ext: string;
  /** MIME type for the Blob. */
  mime: string;
}

/** Gap rendered between columns in the fixed-width layout. */
const COLUMN_GAP = '   ';
/** Indent of the wrapped last column in a narrow preview. */
const WRAP_INDENT = '    ';

/**
 * Resolves the table to render. Built-in reports supply a structured
 * {@link ReportData.table}; externally registered reports built on the legacy
 * string `body` are parsed into one so both paths share the same formatters.
 */
export const resolveReportTable = (data: ReportData): ReportTable => {
  if (data.table) {
    return data.table;
  }

  const cells = (data.body ?? '').split('\n').map((line) => line.split(',').map((cell) => cell.trim()));

  // Legacy reports defaulted isHeaders to true; a false flag means no header row.
  if (data.isHeaders === false) {
    return { headers: [], rows: cells };
  }

  const [headers, ...rows] = cells;

  return { headers: headers ?? [], rows };
};

/** Widest cell per column across the given rows. */
const columnWidths = (rows: string[][], colCount: number): number[] => {
  const widths = new Array<number>(colCount).fill(0);

  for (const row of rows) {
    row.forEach((cell, i) => {
      widths[i] = Math.max(widths[i], (cell ?? '').length);
    });
  }

  return widths;
};

const renderPaddedRow = (row: string[], widths: number[]): string =>
  row
    .map((cell, i) => (cell ?? '').padEnd(widths[i]))
    .join(COLUMN_GAP)
    .trimEnd();

/** A row whose last column (free text) moves to an indented line under it; the line is dropped when the note is blank. */
const renderWrappedRow = (row: string[], colCount: number, widths: number[]): string[] => {
  const head = renderPaddedRow(row.slice(0, colCount - 1), widths);
  const last = (row[colCount - 1] ?? '').trim();

  return last ? [head, `${WRAP_INDENT}${last}`] : [head];
};

/**
 * Renders a fixed-width, column-aligned text table. Column widths are the max cell
 * length across the header AND every data row, so wide values (negative
 * coordinates, large ECI vectors) never break the alignment.
 */
export const formatFixedWidth = (table: ReportTable, emptyMessage?: string, maxChars?: number): string => {
  // The text preview prefers the UI-language overrides; CSV and JSON never read them.
  const headers = table.display?.headers ?? table.headers;
  const dataRows = table.display?.rows ?? table.rows;
  const colCount = Math.max(headers.length, ...dataRows.map((r) => r.length), 0);
  const widths = columnWidths([headers, ...dataRows], colCount);
  const renderRow = (row: string[]): string => renderPaddedRow(row, widths);

  // Narrow preview window: when a row is wider than the window, the last column (a free-text note) moves to an
  // indented line under its row instead of running off the right edge (#502). Downloads never pass maxChars.
  const wrapLast = typeof maxChars === 'number' && colCount > 1 && Math.max(...[headers, ...dataRows].map((r) => renderRow(r).length)) > maxChars;
  const render = (row: string[]): string[] => (wrapLast ? renderWrappedRow(row, colCount, widths) : [renderRow(row)]);

  return [...headerLinesOf(headers, render), ...bodyLinesOf(dataRows, render, emptyMessage)].join('\n');
};

/** The header line(s) plus a dash rule as wide as the longest of them; nothing for an empty header. */
const headerLinesOf = (headers: string[], render: (row: string[]) => string[]): string[] => {
  if (headers.length === 0) {
    return [];
  }
  const headerLines = render(headers);

  return [...headerLines, '-'.repeat(Math.max(...headerLines.map((l) => l.length)))];
};

/** The data lines, or just the empty message when there are no rows and a message was given. */
const bodyLinesOf = (dataRows: string[][], render: (row: string[]) => string[], emptyMessage?: string): string[] =>
  dataRows.length === 0 && emptyMessage ? [emptyMessage] : dataRows.flatMap((row) => render(row));

/** Escapes a single CSV cell per RFC 4180 (quote if it holds a comma, quote, or newline). */
export const csvCell = (cell: string): string => (/[",\r\n]/u.test(cell) ? `"${cell.replace(/"/gu, '""')}"` : cell);

/** Serializes the table as comma-separated values (data only, no metadata header). */
export const tableToCsv = (table: ReportTable): string => [table.headers, ...table.rows].map((row) => row.map(csvCell).join(',')).join('\n');

/**
 * The metadata header as leading `#` comment rows for a CSV preamble (blank lines dropped).
 * Spreadsheet and pandas (`comment='#'`) readers skip them; the table follows unchanged.
 */
export const headerToCsvComments = (header: string): string =>
  header
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0)
    .map((line) => `# ${line}`)
    .join('\n');

/** Serializes the data rows as an array of header-keyed JSON objects. */
export const tableToJson = (table: ReportTable): string => {
  const records = table.rows.map((row) => {
    const record: Record<string, string> = {};

    table.headers.forEach((header, i) => {
      record[header] = row[i] ?? '';
    });

    return record;
  });

  return JSON.stringify(records, null, 2);
};

/** Renders a section title with an underline of the same length. */
const sectionTitle = (title: string): string => `${title}
${'='.repeat(title.length)}
`;

/**
 * The human-readable preview shown in the report window: metadata block, any
 * titled sections, then the aligned main table.
 */
export const buildPreviewText = (data: ReportData, maxChars?: number): string => {
  const sections = (data.sections ?? [])
    .map(
      (section) => `${sectionTitle(section.title)}${formatFixedWidth(section.table, undefined, maxChars)}

`
    )
    .join('');
  const mainTitle = data.tableTitle ? sectionTitle(data.tableTitle) : '';

  return `${data.header}${sections}${mainTitle}${formatFixedWidth(resolveReportTable(data), data.emptyMessage, maxChars)}`;
};

/**
 * Builds the download payload for the chosen format. Text keeps the metadata header;
 * CSV is the main table only (plus a `#` comment preamble of the header when the report sets
 * {@link ReportData.csvIncludeHeader}); JSON is {@link ReportData.json} when set, else the rows.
 */
export const buildDownloadPayload = (data: ReportData, format: ReportFormat): DownloadPayload => {
  const table = resolveReportTable(data);

  switch (format) {
    case 'csv': {
      // CSV stays English: prefer the English header copy when the generator supplies one.
      const preamble = data.csvIncludeHeader ? headerToCsvComments(data.csvHeader ?? data.header) : '';
      const content = preamble ? `${preamble}\n${tableToCsv(table)}` : tableToCsv(table);

      return { content: appendCsvBrandFooter(content), ext: 'csv', mime: 'text/csv;charset=utf-8' };
    }
    case 'json':
      return {
        content: data.json === undefined ? tableToJson(table) : JSON.stringify(data.json, null, 2),
        ext: 'json',
        mime: 'application/json;charset=utf-8',
      };
    default:
      return { content: appendTextBrandFooter(buildPreviewText(data)), ext: 'txt', mime: 'text/plain;charset=utf-8' };
  }
};
