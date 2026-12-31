import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

export interface ReportData {
  title: string;
  subtitle?: string;
  type: string;
  generatedAt: string;
  baselineName?: string;
  targetName?: string;
  environmentName?: string;
  meta?: {
    legacyHost?: string;
    newGateway?: string;
    hostHeader?: string;
    bearerToken?: string;
    authKey?: string;
    [key: string]: any;
  };
  summary: {
    total: number;
    passedOrMatched: number;
    failedOrChanged: number;
    skippedOrOneSide?: number;
    rate: number;
    avgLatencyMs?: number;
    totalDurationMs?: number;
    exactMatches?: number;
    semanticMatches?: number;
    errorParity?: number;
    divergences?: number;
    [key: string]: any;
  };
  items: Array<{
    id?: string;
    index?: number;
    name: string;
    folder?: string;
    method: string;
    url: string;
    baselineUrl?: string;
    status: 'PASSED' | 'FAILED' | 'MATCHED' | 'CHANGED' | 'SKIPPED' | string;
    verdict?: string;
    verdictClass?: string;
    findingAudit?: string;
    baselineStatus?: number | string;
    newStatus?: number | string;
    statusCode?: number;
    responseTime?: number;
    baselineResponseTime?: number;
    targetCurl?: string;
    baselineCurl?: string;
    targetRequestHeaders?: Record<string, string>;
    targetRequestBody?: any;
    baselineRequestHeaders?: Record<string, string>;
    baselineRequestBody?: any;
    headerDiffCount?: number;
    bodyDiffCount?: number;
    requestData?: {
      url?: string;
      method?: string;
      headers?: Record<string, string>;
      body?: any;
      folder?: string;
    };
    responseData?: {
      statusCode?: number;
      responseTime?: number;
      headers?: Record<string, string>;
      body?: any;
      capturedVariables?: Record<string, any>;
      logs?: string[];
    };
    baselineResponse?: any;
    targetResponse?: any;
    baselineBody?: any;
    targetBody?: any;
    headerDifferences?: Array<{ key: string; baseline: string; target: string; status: string }>;
    bodyDifferences?: Array<{ path: string; baseline: any; target: any; type: string; severity?: string; message?: string }>;
    assertions?: Array<{ name?: string; message?: string; passed: boolean; expected?: any; actual?: any }>;
    capturedVariables?: Record<string, any>;
    error?: string | null;
    timestamp?: string;
  }>;
}

export function maskSensitiveText(input: string, shouldMask = false): string {
  if (!shouldMask || !input) return input;
  return input
    .replace(/(Authorization:\s*Bearer\s+)[^\s'"]+/gi, '$1[REDACTED_TOKEN]')
    .replace(/(Authorization:\s*Basic\s+)[^\s'"]+/gi, '$1[REDACTED_BASIC]')
    .replace(/((?:x-api-key|api-key|apikey|x-auth-token|x-access-token):\s*)[^\s'"]+/gi, '$1[REDACTED_KEY]');
}

export function downloadFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportAsJSON(filename: string, data: any, maskSecrets = false) {
  const raw = JSON.stringify(data, null, 2);
  const finalStr = maskSecrets ? maskSensitiveText(raw, true) : raw;
  downloadFile(`${filename}.json`, finalStr, 'application/json');
}

export function exportAsJUnitXML(filename: string, reportName: string, items: any[]) {
  const testcases = items
    .map((item) => {
      const isPassed = item.status === 'PASSED' || item.status === 'MATCHED';
      const durationSec = ((item.responseTime || 0) / 1000).toFixed(3);
      const failureContent = !isPassed
        ? `<failure message="${escapeXml(item.error || item.findingAudit || 'Differences or Assertions failed')}"><![CDATA[${JSON.stringify(
            {
              headerDiffs: item.headerDifferences || [],
              bodyDiffs: item.bodyDifferences || [],
              assertions: item.assertions || [],
            },
            null,
            2
          )}]]></failure>`
        : '';
      return `    <testcase name="${escapeXml(item.name || item.url)}" classname="${escapeXml(item.folder || 'APIForge')}" time="${durationSec}">
${failureContent}
    </testcase>`;
    })
    .join('\n');

  const failureCount = items.filter((i) => i.status !== 'PASSED' && i.status !== 'MATCHED').length;
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<testsuite name="${escapeXml(reportName)}" tests="${items.length}" failures="${failureCount}" timestamp="${new Date().toISOString()}">
${testcases}
</testsuite>`;

  downloadFile(`${filename}.xml`, xml, 'application/xml');
}

function escapeXml(unsafe: string = ''): string {
  return String(unsafe).replace(/[<>&'"]/g, (c) => {
    switch (c) {
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '&': return '&amp;';
      case "'": return '&apos;';
      case '"': return '&quot;';
      default: return c;
    }
  });
}

function escapeHtml(unsafe: any = ''): string {
  if (unsafe === null || unsafe === undefined) return '';
  return String(unsafe).replace(/[&<>"']/g, (m) => {
    switch (m) {
      case '&': return '&amp;';
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '"': return '&quot;';
      case "'": return '&#x27;';
      default: return m;
    }
  });
}

export function exportAsCSV(filename: string, report: ReportData) {
  const lines: string[] = [];

  lines.push(`"APIForge Test & Comparison Executive Report"`);
  lines.push(`"Report Title","${(report.title || '').replace(/"/g, '""')}"`);
  lines.push(`"Generated At","${report.generatedAt}"`);
  lines.push(`"Total APIs / Scenarios","${report.summary.total}"`);
  lines.push(`"Matched / Passed","${report.summary.passedOrMatched}"`);
  lines.push(`"Changed / Failed","${report.summary.failedOrChanged}"`);
  lines.push(`"Success / Match Rate","${report.summary.rate}%"`);
  lines.push('');

  lines.push(`"Master API Results Matrix"`);
  lines.push(`"#","Method","Endpoint Name","Folder","URL","Status","Verdict","HTTP Status (Baseline)","HTTP Status (Target)","Header Diffs","Body Diffs","Latency (ms)","Finding Audit"`);

  report.items.forEach((item, idx) => {
    const num = idx + 1;
    const method = item.method || 'GET';
    const name = (item.name || '').replace(/"/g, '""');
    const folder = (item.folder || 'Ungrouped').replace(/"/g, '""');
    const url = (item.url || '').replace(/"/g, '""');
    const status = item.status;
    const verdict = (item.verdict || '').replace(/"/g, '""');
    const baseHttp = item.baselineStatus ?? item.statusCode ?? '-';
    const newHttp = item.newStatus ?? item.statusCode ?? '-';
    const headerDiffs = item.headerDifferences ? item.headerDifferences.length : (item.headerDiffCount ?? 0);
    const bodyDiffs = item.bodyDifferences ? item.bodyDifferences.length : (item.bodyDiffCount ?? 0);
    const latency = item.responseTime ?? '-';
    const audit = (item.findingAudit || item.error || '').replace(/"/g, '""');

    lines.push(`"${num}","${method}","${name}","${folder}","${url}","${status}","${verdict}","${baseHttp}","${newHttp}","${headerDiffs}","${bodyDiffs}","${latency}","${audit}"`);
  });

  const csvContent = lines.join('\n');
  downloadFile(`${filename}.csv`, csvContent, 'text/csv;charset=utf-8;');
}

/**
 * Export multi-sheet native Excel (.xlsx) workbook using SheetJS (`xlsx`).
 */
export function exportAsExcelXLSX(filename: string, report: ReportData, maskSecrets = false) {
  const wb = XLSX.utils.book_new();

  // Sheet 1: Executive Summary
  const summaryRows = [
    ['APIForge Executive QA & Parity Audit Report'],
    [],
    ['Report Title', report.title || 'API Audit Report'],
    ['Report Type', report.type || 'COMPARISON'],
    ['Generated At', report.generatedAt || new Date().toLocaleString()],
    ['Baseline Collection', report.baselineName || '-'],
    ['Target Collection', report.targetName || '-'],
    ['Environment', report.environmentName || '-'],
    [],
    ['KPI Metric', 'Value'],
    ['Total Endpoints / Scenarios', report.summary.total ?? report.items.length],
    ['Passed / Matched', report.summary.passedOrMatched ?? 0],
    ['Failed / Diverged', report.summary.failedOrChanged ?? 0],
    ['Skipped / One-Sided', report.summary.skippedOrOneSide ?? 0],
    ['Pass / Compatibility Rate', `${report.summary.rate ?? 0}%`],
    ['Average Latency (ms)', report.summary.avgLatencyMs ?? '-'],
    ['Total Duration (ms)', report.summary.totalDurationMs ?? '-'],
  ];

  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  wsSummary['!cols'] = [{ wch: 30 }, { wch: 55 }];
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Executive Summary');

  // Sheet 2: Master Endpoint Matrix
  const matrixHeaders = [
    '#',
    'Folder',
    'Method',
    'Endpoint Name',
    'Target / Request URL',
    'Baseline URL',
    'Status',
    'Verdict',
    'Baseline HTTP',
    'Target HTTP',
    'Latency (ms)',
    'Body Diffs',
    'Finding Audit',
    'Target cURL',
  ];

  const matrixData = report.items.map((item, idx) => [
    idx + 1,
    item.folder || 'General',
    item.method || 'GET',
    item.name || item.url,
    item.url || '',
    item.baselineUrl || '-',
    item.status || '-',
    item.verdict || item.status || '-',
    item.baselineStatus ?? item.statusCode ?? '-',
    item.newStatus ?? item.statusCode ?? '-',
    item.responseTime ?? '-',
    item.bodyDifferences ? item.bodyDifferences.length : (item.bodyDiffCount ?? 0),
    item.findingAudit || item.error || 'OK',
    maskSensitiveText(item.targetCurl || '', maskSecrets),
  ]);

  const wsMatrix = XLSX.utils.aoa_to_sheet([matrixHeaders, ...matrixData]);
  wsMatrix['!cols'] = [
    { wch: 5 },
    { wch: 18 },
    { wch: 9 },
    { wch: 30 },
    { wch: 45 },
    { wch: 40 },
    { wch: 12 },
    { wch: 18 },
    { wch: 14 },
    { wch: 14 },
    { wch: 13 },
    { wch: 12 },
    { wch: 45 },
    { wch: 60 },
  ];
  XLSX.utils.book_append_sheet(wb, wsMatrix, 'Endpoint Matrix');

  // Sheet 3: Detailed Field Diffs & Assertions
  const detailHeaders = [
    'Endpoint #',
    'Endpoint Name',
    'Category',
    'Field Path / Rule',
    'Type / Severity',
    'Baseline / Expected',
    'Target / Actual',
    'Details',
  ];
  const detailRows: any[][] = [];

  report.items.forEach((item, idx) => {
    (item.bodyDifferences || []).forEach((diff) => {
      detailRows.push([
        idx + 1,
        item.name,
        'BODY_DIFF',
        diff.path,
        `${diff.type}${diff.severity ? ` (${diff.severity})` : ''}`,
        typeof diff.baseline === 'object' ? JSON.stringify(diff.baseline) : String(diff.baseline ?? ''),
        typeof diff.target === 'object' ? JSON.stringify(diff.target) : String(diff.target ?? ''),
        diff.message || '',
      ]);
    });

    (item.assertions || []).forEach((assertion) => {
      detailRows.push([
        idx + 1,
        item.name,
        'ASSERTION',
        assertion.name || assertion.message || 'Rule',
        assertion.passed ? 'PASSED' : 'FAILED',
        String(assertion.expected ?? ''),
        String(assertion.actual ?? ''),
        assertion.message || '',
      ]);
    });
  });

  if (detailRows.length === 0) {
    detailRows.push(['-', 'No field discrepancies or failed assertions recorded', '-', '-', '-', '-', '-', '-']);
  }

  const wsDetails = XLSX.utils.aoa_to_sheet([detailHeaders, ...detailRows]);
  wsDetails['!cols'] = [
    { wch: 11 },
    { wch: 28 },
    { wch: 14 },
    { wch: 32 },
    { wch: 20 },
    { wch: 30 },
    { wch: 30 },
    { wch: 48 },
  ];
  XLSX.utils.book_append_sheet(wb, wsDetails, 'Diffs & Assertions');

  XLSX.writeFile(wb, `${filename}.xlsx`);
}

/**
 * Direct vector PDF export using jsPDF + jspdf-autotable (no browser print dialog required).
 */
export function exportAsPDF(filename: string, report: ReportData, maskSecrets = false) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  // Header Banner
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 78, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.text(report.title || 'APIForge QA & Parity Executive Report', 36, 34);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(148, 163, 184);
  const subText =
    report.subtitle ||
    `${report.baselineName ? `Baseline: ${report.baselineName}  •  ` : ''}${
      report.targetName ? `Target: ${report.targetName}  •  ` : ''
    }Generated: ${report.generatedAt}`;
  doc.text(maskSensitiveText(subText, maskSecrets).slice(0, 145), 36, 54);

  // KPI Summary Table
  autoTable(doc, {
    startY: 94,
    margin: { left: 36, right: 36 },
    head: [['Total Endpoints', 'Passed / Matched', 'Failed / Diverged', 'Compatibility / Pass Rate', 'Avg Latency']],
    body: [
      [
        String(report.summary.total ?? report.items.length),
        String(report.summary.passedOrMatched ?? 0),
        String(report.summary.failedOrChanged ?? 0),
        `${report.summary.rate ?? 0}%`,
        report.summary.avgLatencyMs ? `${report.summary.avgLatencyMs} ms` : '-',
      ],
    ],
    theme: 'grid',
    headStyles: { fillColor: [30, 41, 59], textColor: [248, 250, 252], fontSize: 9.5, halign: 'center' },
    bodyStyles: { fontSize: 11, fontStyle: 'bold', halign: 'center', textColor: [15, 23, 42] },
  });

  const afterSummaryY = (doc as any).lastAutoTable?.finalY ? (doc as any).lastAutoTable.finalY + 18 : 160;

  // Master Results Matrix
  autoTable(doc, {
    startY: afterSummaryY,
    margin: { left: 36, right: 36 },
    head: [['#', 'Method', 'Endpoint Name', 'Folder', 'Status / Verdict', 'HTTP (Base -> Target)', 'Latency', 'Audit Finding']],
    body: report.items.map((item, idx) => {
      const baseHttp = item.baselineStatus ?? item.statusCode ?? '-';
      const tgtHttp = item.newStatus ?? item.statusCode ?? '-';
      const httpLabel = item.baselineStatus !== undefined ? `${baseHttp} -> ${tgtHttp}` : `${tgtHttp}`;
      return [
        String(idx + 1),
        (item.method || 'GET').toUpperCase(),
        (item.name || item.url || '').slice(0, 46),
        (item.folder || 'General').slice(0, 22),
        item.verdict || item.status || '-',
        httpLabel,
        item.responseTime !== undefined ? `${item.responseTime}ms` : '-',
        maskSensitiveText(item.findingAudit || item.error || 'Verified OK', maskSecrets).slice(0, 90),
      ];
    }),
    theme: 'striped',
    headStyles: { fillColor: [2, 132, 199], textColor: [255, 255, 255], fontSize: 8.5 },
    bodyStyles: { fontSize: 8, textColor: [30, 41, 59], cellPadding: 5 },
    columnStyles: {
      0: { cellWidth: 26, halign: 'center' },
      1: { cellWidth: 46, halign: 'center', fontStyle: 'bold' },
      2: { cellWidth: 145 },
      3: { cellWidth: 80 },
      4: { cellWidth: 95, fontStyle: 'bold' },
      5: { cellWidth: 85, halign: 'center' },
      6: { cellWidth: 55, halign: 'right' },
      7: { cellWidth: 'auto' },
    },
    didParseCell: (hookData) => {
      if (hookData.section === 'body' && hookData.column.index === 4) {
        const val = String(hookData.cell.raw || '').toUpperCase();
        if (val.includes('EXACT') || val === 'PASSED' || val === 'MATCHED') {
          hookData.cell.styles.textColor = [5, 150, 105];
        } else if (val.includes('SEMANTIC')) {
          hookData.cell.styles.textColor = [2, 132, 199];
        } else if (val.includes('ERROR') || val.includes('DRIFT')) {
          hookData.cell.styles.textColor = [217, 119, 6];
        } else {
          hookData.cell.styles.textColor = [220, 38, 38];
        }
      }
    },
  });

  doc.save(`${filename}.pdf`);
}

/**
 * Generate Interactive Parity & QA Audit HTML Report (100% client-agnostic labels).
 */
export function generateParityReportHTML(
  report: ReportData,
  autoPrint: boolean = false,
  maskSecrets: boolean = false
): string {
  const items = report.items || [];
  const total = items.length;

  let exactCount = 0;
  let semanticCount = 0;
  let errorCount = 0;
  let mismatchCount = 0;

  items.forEach((item) => {
    const v = (item.verdict || item.status || '').toUpperCase();
    if (v.includes('EXACT') || v === 'PASSED' || v === 'MATCHED') exactCount++;
    else if (v.includes('SEMANTIC') || v.includes('PARAM') || v.includes('DTO')) semanticCount++;
    else if (v.includes('ERROR') || v.includes('DRIFT')) errorCount++;
    else mismatchCount++;
  });

  // Drift is a difference, so the match rate follows each item's own status.
  const matchedCount = items.filter((item) => ['MATCHED', 'PASSED'].includes(String(item.status || '').toUpperCase())).length;
  const exactRate = total > 0 ? Math.round((matchedCount / total) * 100) : 0;

  const targetSideLabel = report.targetName || 'Target API';
  const baselineSideLabel = report.baselineName || 'Baseline API';

  // Format metadata pills
  const meta = report.meta || {};
  const metaPills: string[] = [];

  if (report.baselineName) {
    metaPills.push(`<div class='meta-pill'><strong>Baseline Collection:</strong> ${escapeHtml(report.baselineName)}</div>`);
  }
  if (report.targetName) {
    metaPills.push(`<div class='meta-pill'><strong>Target Collection:</strong> ${escapeHtml(report.targetName)}</div>`);
  }
  if (report.environmentName) {
    metaPills.push(`<div class='meta-pill'><strong>Environment:</strong> ${escapeHtml(report.environmentName)}</div>`);
  }
  if (meta.legacyHost) {
    metaPills.push(`<div class='meta-pill'><strong>Baseline Host:</strong> ${escapeHtml(meta.legacyHost)}</div>`);
  }
  if (meta.newGateway) {
    metaPills.push(`<div class='meta-pill'><strong>Target Gateway:</strong> ${escapeHtml(meta.newGateway)}</div>`);
  }
  if (meta.hostHeader) {
    metaPills.push(`<div class='meta-pill'><strong>Host Header:</strong> ${escapeHtml(meta.hostHeader)}</div>`);
  }
  if (meta.bearerToken && !maskSecrets) {
    const tokenPreview = meta.bearerToken.length > 24 ? `${meta.bearerToken.slice(0, 10)}...${meta.bearerToken.slice(-6)}` : meta.bearerToken;
    metaPills.push(`<div class='meta-pill'><strong>Bearer Token:</strong> ${escapeHtml(tokenPreview)}</div>`);
  }
  metaPills.push(`<div class='meta-pill'><strong>Generated:</strong> ${escapeHtml(report.generatedAt || new Date().toLocaleString())}</div>`);

  // Build Endpoint Cards
  const cardsHtml = items
    .map((item, idx) => {
      const num = idx + 1;
      const numStr = num < 10 ? `#0${num}` : `#${num}`;
      const method = (item.method || 'GET').toUpperCase();
      const methodClass = `m-${method.toLowerCase()}`;
      const verdict = (item.verdict || (item.status === 'MATCHED' || item.status === 'PASSED' ? 'EXACT MATCH' : item.status || 'STATUS MISMATCH')).toUpperCase();

      let verdictBadgeClass = 'v-semantic';
      if (verdict.includes('EXACT') || verdict === 'PASSED') verdictBadgeClass = 'v-exact';
      else if (verdict.includes('ERROR') || verdict.includes('DRIFT')) verdictBadgeClass = 'v-parity';
      else if (verdict.includes('MISMATCH') || verdict.includes('STATUS') || verdict === 'FAILED' || verdict.includes('MISSING')) verdictBadgeClass = 'v-mismatch';

      const baseStatus = item.baselineStatus ?? item.statusCode ?? 200;
      const newStatus = item.newStatus ?? item.statusCode ?? 200;

      const baseStatusClass =
        Number(baseStatus) >= 200 && Number(baseStatus) < 300
          ? 'status-200'
          : Number(baseStatus) >= 400 && Number(baseStatus) < 500
          ? 'status-422'
          : 'status-500';
      const newStatusClass =
        Number(newStatus) >= 200 && Number(newStatus) < 300
          ? 'status-200'
          : Number(newStatus) >= 400 && Number(newStatus) < 500
          ? 'status-422'
          : 'status-500';

      const targetUrl = item.url || '';
      const baselineUrl = item.baselineUrl || item.url || '';

      const rawNewCurl =
        item.targetCurl ||
        `curl --location --request ${method} '${targetUrl}' \\\n  --header 'Accept: application/json'`;
      const rawExtCurl =
        item.baselineCurl ||
        `curl --location --request ${method} '${baselineUrl}' \\\n  --header 'Accept: application/json'`;

      const newCurl = maskSensitiveText(rawNewCurl, maskSecrets);
      const extCurl = maskSensitiveText(rawExtCurl, maskSecrets);

      const tgtPayload =
        item.targetResponse !== undefined && item.targetResponse !== null
          ? item.targetResponse
          : item.targetBody ?? item.responseData?.body;
      const basePayload =
        item.baselineResponse !== undefined && item.baselineResponse !== null
          ? item.baselineResponse
          : item.baselineBody;

      const newPayloadStr =
        typeof tgtPayload === 'object' && tgtPayload !== null
          ? JSON.stringify(tgtPayload, null, 2)
          : tgtPayload !== undefined && tgtPayload !== null && tgtPayload !== ''
          ? String(tgtPayload)
          : Number(newStatus) === 0
          ? 'Connection Failed / Network Error'
          : 'No payload returned';

      const extPayloadStr =
        typeof basePayload === 'object' && basePayload !== null
          ? JSON.stringify(basePayload, null, 2)
          : basePayload !== undefined && basePayload !== null && basePayload !== ''
          ? String(basePayload)
          : Number(baseStatus) === 0
          ? 'Connection Failed / Network Error'
          : 'No baseline payload';

      const findingAudit =
        item.findingAudit ||
        item.error ||
        (verdict.includes('EXACT')
          ? `Status ${newStatus}, identical response payload`
          : `Status or schema difference detected (Baseline=${baseStatus}, Target=${newStatus})`);

      return `<div class='endpoint-card' data-verdict='${escapeHtml(verdict)}'>
  <div class='endpoint-header'>
    <div class='endpoint-left'>
      <span class='sl-badge'>${numStr}</span>
      <span class='method-badge ${methodClass}'>${escapeHtml(method)}</span>
      <span>${escapeHtml(item.name || targetUrl)}</span>
    </div>
    <div>
      <span class='verdict-badge ${verdictBadgeClass}'>${escapeHtml(verdict)}</span>
    </div>
  </div>
  <div class='endpoint-body'>
    <div class='finding-box'><strong>Audit Finding:</strong> ${escapeHtml(findingAudit)}</div>
    <div class='grid-cols-2'>
      <div class='side-box new'>
        <div class='side-header'>
          <span class='side-title'>🚀 ${escapeHtml(targetSideLabel)}</span>
          <span class='status-pill ${newStatusClass}'>HTTP ${escapeHtml(newStatus)}</span>
        </div>
        <div style='font-size:11px; color:#94a3b8; word-break:break-all; margin-bottom:6px;'><code>${escapeHtml(targetUrl)}</code></div>
        <div class='code-container'>
          <div class='code-header'>
            <span class='code-lbl'>Postman-Ready cURL</span>
            <button class='copy-btn' onclick="copyCurl(this, 'new_curl_${num}')">📋 Copy cURL</button>
          </div>
          <pre class='code-block' id='new_curl_${num}'>${escapeHtml(newCurl)}</pre>
        </div>
        <div class='code-header'><span class='code-lbl'>Response Payload</span></div>
        <pre class='code-block' style='max-height:140px;'>${escapeHtml(newPayloadStr)}</pre>
      </div>
      <div class='side-box ext'>
        <div class='side-header'>
          <span class='side-title'>🏛️ ${escapeHtml(baselineSideLabel)}</span>
          <span class='status-pill ${baseStatusClass}'>HTTP ${escapeHtml(baseStatus)}</span>
        </div>
        <div style='font-size:11px; color:#94a3b8; word-break:break-all; margin-bottom:6px;'><code>${escapeHtml(baselineUrl)}</code></div>
        <div class='code-container'>
          <div class='code-header'>
            <span class='code-lbl'>Postman-Ready cURL</span>
            <button class='copy-btn' onclick="copyCurl(this, 'ext_curl_${num}')">📋 Copy cURL</button>
          </div>
          <pre class='code-block' id='ext_curl_${num}'>${escapeHtml(extCurl)}</pre>
        </div>
        <div class='code-header'><span class='code-lbl'>Response Payload</span></div>
        <pre class='code-block' style='max-height:140px;'>${escapeHtml(extPayloadStr)}</pre>
      </div>
    </div>
  </div>
</div>`;
    })
    .join('\n');

  const headerTitleHtml =
    report.baselineName && report.targetName
      ? `${escapeHtml(report.baselineName)} vs ${escapeHtml(report.targetName)} — <span>Parity Audit &amp; Testing Report</span>`
      : `${escapeHtml(report.title || 'APIForge QA Report')} — <span>Executive Audit</span>`;

  return `<!DOCTYPE html><html lang='en'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width, initial-scale=1.0'><title>${escapeHtml(report.title || 'API Parity Report')}</title><style>
:root {
  --primary: #0284c7;
  --primary-dark: #0369a1;
  --bg: #0f172a;
  --card-bg: #1e293b;
  --border: #334155;
  --text: #f8fafc;
  --text-muted: #94a3b8;
  --success: #10b981;
  --warning: #f59e0b;
  --danger: #ef4444;
}
* { box-sizing: border-box; margin: 0; padding: 0; }
body {
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
  background-color: #0b1120;
  color: #e2e8f0;
  line-height: 1.5;
  font-size: 13px;
  padding: 24px 32px;
}
.header {
  background: linear-gradient(135deg, #0f172a 0%, #1e293b 100%);
  border: 1px solid #334155;
  border-radius: 12px;
  padding: 24px 30px;
  margin-bottom: 24px;
  box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.3);
}
.header-title-row { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 16px; }
.title { font-size: 24px; font-weight: 800; color: #ffffff; letter-spacing: -0.5px; }
.title span { color: #38bdf8; }
.badge-version { background: #0284c7; color: #ffffff; padding: 4px 10px; border-radius: 999px; font-size: 11px; font-weight: 700; text-transform: uppercase; }
.subtitle { color: #94a3b8; font-size: 13px; margin-top: 6px; }
.meta-pills { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 18px; }
.meta-pill { background: #1e293b; border: 1px solid #334155; padding: 6px 12px; border-radius: 6px; font-size: 11.5px; color: #cbd5e1; }
.meta-pill strong { color: #38bdf8; }
.stats-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 14px; margin-bottom: 24px; }
.stat-card { background: #1e293b; border: 1px solid #334155; border-radius: 10px; padding: 16px; text-align: center; }
.stat-val { font-size: 26px; font-weight: 800; margin-bottom: 4px; }
.stat-lbl { font-size: 11px; font-weight: 700; text-transform: uppercase; color: #94a3b8; letter-spacing: 0.5px; }
.text-green { color: #34d399; }
.text-blue { color: #38bdf8; }
.text-amber { color: #fbbf24; }
.text-rose { color: #f87171; }
.toolbar { background: #1e293b; border: 1px solid #334155; border-radius: 10px; padding: 14px 20px; margin-bottom: 24px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 14px; }
.search-box { flex: 1; min-width: 260px; position: relative; }
.search-input { width: 100%; background: #0f172a; border: 1px solid #475569; border-radius: 6px; padding: 8px 14px 8px 36px; color: #fff; font-size: 12.5px; outline: none; }
.search-icon { position: absolute; left: 12px; top: 9px; color: #64748b; }
.filter-tabs { display: flex; gap: 8px; flex-wrap: wrap; }
.filter-btn { background: #0f172a; border: 1px solid #475569; color: #94a3b8; padding: 6px 12px; border-radius: 6px; font-size: 11.5px; font-weight: 600; cursor: pointer; }
.filter-btn:hover, .filter-btn.active { background: #0284c7; color: #fff; border-color: #0284c7; }
.endpoint-card { background: #1e293b; border: 1px solid #334155; border-radius: 10px; margin-bottom: 18px; overflow: hidden; }
.endpoint-header { background: #182234; border-bottom: 1px solid #334155; padding: 12px 18px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; }
.endpoint-left { display: flex; align-items: center; gap: 10px; font-size: 13.5px; font-weight: 700; }
.sl-badge { color: #64748b; font-weight: 800; font-size: 12px; }
.method-badge { padding: 3px 8px; border-radius: 4px; font-size: 10.5px; font-weight: 800; text-transform: uppercase; }
.m-get { background: #0369a1; color: #e0f2fe; }
.m-post { background: #5b21b6; color: #ede9fe; }
.m-put { background: #92400e; color: #fef3c7; }
.m-patch { background: #9a3412; color: #ffedd5; }
.m-delete { background: #9f1239; color: #ffe4e6; }
.verdict-badge { padding: 4px 10px; border-radius: 6px; font-size: 11px; font-weight: 700; text-transform: uppercase; }
.v-exact { background: rgba(16, 185, 129, 0.2); color: #34d399; border: 1px solid rgba(16, 185, 129, 0.4); }
.v-semantic { background: rgba(56, 189, 248, 0.2); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.4); }
.v-parity { background: rgba(245, 158, 11, 0.2); color: #fbbf24; border: 1px solid rgba(245, 158, 11, 0.4); }
.v-mismatch { background: rgba(239, 68, 68, 0.2); color: #f87171; border: 1px solid rgba(239, 68, 68, 0.4); }
.endpoint-body { padding: 16px 18px; }
.finding-box { background: rgba(2, 132, 199, 0.1); border-left: 3px solid #0284c7; padding: 8px 14px; border-radius: 0 6px 6px 0; margin-bottom: 14px; font-size: 12px; color: #bae6fd; }
.grid-cols-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
@media (max-width: 900px) { .grid-cols-2 { grid-template-columns: 1fr; } }
.side-box { background: #0f172a; border: 1px solid #334155; border-radius: 8px; padding: 12px 14px; }
.side-box.new { border-top: 3px solid #38bdf8; }
.side-box.ext { border-top: 3px solid #94a3b8; }
.side-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; }
.side-title { font-weight: 700; font-size: 12px; color: #f1f5f9; }
.status-pill { font-size: 11px; font-weight: 700; padding: 2px 7px; border-radius: 4px; }
.status-200 { background: #065f46; color: #a7f3d0; }
.status-422 { background: #78350f; color: #fde68a; }
.status-500 { background: #881337; color: #fecdd3; }
.code-container { margin-top: 6px; margin-bottom: 8px; }
.code-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px; }
.code-lbl { font-size: 10.5px; font-weight: 600; color: #94a3b8; text-transform: uppercase; }
.copy-btn { background: #0284c7; color: #ffffff; border: none; border-radius: 4px; padding: 4px 10px; font-size: 11px; font-weight: 700; cursor: pointer; }
.copy-btn.copied { background: #10b981; }
pre.code-block { background: #020617; border: 1px solid #1e293b; border-radius: 6px; padding: 10px 12px; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 11px; color: #e2e8f0; overflow-x: auto; white-space: pre-wrap; word-break: break-all; max-height: 180px; }
#toast { visibility: hidden; min-width: 280px; background-color: #0284c7; color: #fff; text-align: center; border-radius: 8px; padding: 12px 18px; position: fixed; z-index: 9999; right: 30px; bottom: 30px; font-size: 13px; font-weight: 600; opacity: 0; transition: opacity 0.3s; }
#toast.show { visibility: visible; opacity: 1; }
@media print {
  body { background: #fff !important; color: #000 !important; padding: 0 !important; }
  .toolbar, .copy-btn, #toast { display: none !important; }
  .header, .stat-card, .endpoint-card, .side-box { background: #fff !important; color: #000 !important; border: 1px solid #ccc !important; box-shadow: none !important; }
  .title, .side-title { color: #000 !important; }
  pre.code-block { background: #f8fafc !important; color: #000 !important; border: 1px solid #ddd !important; }
}
</style></head><body>
<div class='header'>
  <div class='header-title-row'>
    <div>
      <div class='title'>${headerTitleHtml}</div>
      <div class='subtitle'>${escapeHtml(report.subtitle || 'Baseline vs. Target Architecture • Interactive Parity & QA Audit')}</div>
    </div>
    <div>
      <span class='badge-version'>APIForge Studio &bull; Verified</span>
    </div>
  </div>
  <div class='meta-pills'>
    ${metaPills.join('\n    ')}
  </div>
</div>

<div class='stats-grid'>
  <div class='stat-card'>
    <div class='stat-val text-green'>${exactCount}</div>
    <div class='stat-lbl'>Exact / Passed</div>
  </div>
  <div class='stat-card'>
    <div class='stat-val text-blue'>${semanticCount}</div>
    <div class='stat-lbl'>Semantic Compliant</div>
  </div>
  <div class='stat-card'>
    <div class='stat-val text-amber'>${errorCount}</div>
    <div class='stat-lbl'>Schema / Error Parity</div>
  </div>
  <div class='stat-card'>
    <div class='stat-val text-rose'>${mismatchCount}</div>
    <div class='stat-lbl'>Divergences (${mismatchCount})</div>
  </div>
  <div class='stat-card'>
    <div class='stat-val text-blue'>${exactRate}%</div>
    <div class='stat-lbl'>Compatibility Rate</div>
  </div>
</div>

<div class='toolbar'>
  <div class='search-box'>
    <span class='search-icon'>🔍</span>
    <input type='text' id='searchInput' class='search-input' placeholder='Search endpoints, paths, or methods...' onkeyup='searchCards()'>
  </div>
  <div class='filter-tabs'>
    <button class='filter-btn active' onclick="filterEndpoints('all', this)">All (${total})</button>
    <button class='filter-btn' onclick="filterEndpoints('exact', this)">Exact (${exactCount})</button>
    <button class='filter-btn' onclick="filterEndpoints('semantic', this)">Semantic (${semanticCount})</button>
    <button class='filter-btn' onclick="filterEndpoints('error', this)">Error/Schema (${errorCount})</button>
    <button class='filter-btn' onclick="filterEndpoints('mismatch', this)">Divergences (${mismatchCount})</button>
  </div>
</div>

<div class='endpoints-list'>
  ${cardsHtml}
</div>

<div id='toast'></div>

<script>
function copyCurl(btn, elementId) {
  var codeEl = document.getElementById(elementId);
  if (!codeEl) return;
  var text = codeEl.innerText || codeEl.textContent;
  navigator.clipboard.writeText(text).then(function() {
    var origText = btn.innerHTML;
    btn.innerHTML = '✔ Copied!';
    btn.classList.add('copied');
    showToast('cURL copied to clipboard!');
    setTimeout(function() {
      btn.innerHTML = origText;
      btn.classList.remove('copied');
    }, 2000);
  });
}
function showToast(msg) {
  var t = document.getElementById('toast');
  if (!t) return;
  t.innerText = msg;
  t.className = 'show';
  setTimeout(function() { t.className = t.className.replace('show', ''); }, 2500);
}
function filterEndpoints(filter, btn) {
  var cards = document.querySelectorAll('.endpoint-card');
  var btns = document.querySelectorAll('.filter-btn');
  btns.forEach(function(b) { b.classList.remove('active'); });
  btn.classList.add('active');
  cards.forEach(function(card) {
    var v = (card.getAttribute('data-verdict') || '').toUpperCase();
    if (filter === 'all') card.style.display = '';
    else if (filter === 'exact' && (v.indexOf('EXACT') !== -1 || v === 'PASSED')) card.style.display = '';
    else if (filter === 'semantic' && (v.indexOf('SEMANTIC') !== -1 || v.indexOf('PARAM') !== -1 || v.indexOf('DTO') !== -1)) card.style.display = '';
    else if (filter === 'error' && (v.indexOf('ERROR') !== -1 || v.indexOf('SCHEMA') !== -1)) card.style.display = '';
    else if (filter === 'mismatch' && (v.indexOf('MISMATCH') !== -1 || v === 'FAILED' || v.indexOf('MISSING') !== -1 || v.indexOf('ADDED') !== -1)) card.style.display = '';
    else card.style.display = 'none';
  });
}
function searchCards() {
  var input = (document.getElementById('searchInput').value || '').toLowerCase();
  var cards = document.querySelectorAll('.endpoint-card');
  cards.forEach(function(card) {
    var text = (card.innerText || '').toLowerCase();
    card.style.display = text.indexOf(input) !== -1 ? '' : 'none';
  });
}
${autoPrint ? `\nwindow.addEventListener('load', function() { setTimeout(function() { window.print(); }, 500); });` : ''}
</script></body></html>`;
}

export function exportAsHTML(filename: string, report: ReportData, maskSecrets = false) {
  const htmlContent = generateParityReportHTML(report, false, maskSecrets);
  downloadFile(`${filename}.html`, htmlContent, 'text/html;charset=utf-8');
}

export function openInteractiveParityReport(report: ReportData, maskSecrets = false) {
  const html = generateParityReportHTML(report, false, maskSecrets);
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const win = window.open(url, '_blank');
  if (!win) {
    downloadFile(`parity_report_${Date.now()}.html`, html, 'text/html;charset=utf-8');
  }
}

export function openAndPrintParityReport(report: ReportData, maskSecrets = false) {
  const html = generateParityReportHTML(report, true, maskSecrets);
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const win = window.open(url, '_blank');
  if (!win) {
    downloadFile(`parity_report_${Date.now()}.html`, html, 'text/html;charset=utf-8');
  }
}
