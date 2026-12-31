export type DataRow = Record<string, unknown>;

/** Reads a CSV, Excel or JSON data file in the browser, one row per iteration. */
export async function parseDatasetFile(file: File): Promise<DataRow[]> {
  const ext = file.name.split('.').pop()?.toLowerCase();
  let rows: unknown;
  if (ext === 'csv') {
    const Papa = (await import('papaparse')).default;
    rows = Papa.parse((await file.text()).replace(/^\uFEFF/, ''), { header: true, skipEmptyLines: true }).data;
  } else if (ext === 'xlsx' || ext === 'xls') {
    const XLSX = await import('xlsx');
    const book = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    rows = XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]]);
  } else if (ext === 'json') rows = JSON.parse(await file.text());
  else throw new Error('Use a .csv, .xlsx, .xls or .json file.');
  if (!Array.isArray(rows) || rows.some((r) => !r || typeof r !== 'object' || Array.isArray(r))) throw new Error('The file must contain a list of rows with named columns.');
  if (rows.length === 0) throw new Error('The file contains no rows.');
  return rows as DataRow[];
}
