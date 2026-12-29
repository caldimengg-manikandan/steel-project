const ExcelJS = require('exceljs');
const fs = require('fs');
const path = require('path');
const storageGateway = require('../utils/storageGateway');
const { orderBySkGroups } = require('../utils/rfiGrouping');

const LOGO_DEFAULT = path.join(__dirname, '../../../frontend/src/assets/excel_im/excel_img.png');

/**
 * extractSkFromFilename
 * Extracts SK# exclusively from the PDF filename.
 * Matches: SK1, SK-01, SK_02, SK#3, SK 04  →  SK#1, SK#2, SK#3
 * Returns "SK# - Unknown" if no match found.
 */
function extractSkFromFilename(filename) {
    if (!filename) return 'SK# - Unknown';
    const m = filename.match(/SK[\s#\-_]*(\d+)/i);
    if (m) {
        const num = parseInt(m[1], 10); // strip leading zeros
        return `SK#${num}`;
    }
    return 'SK# - Unknown';
}

/**
 * formatDescription
 * Reformats a raw description string for clear Excel display:
 * - Splits on sentence boundaries (. / ? / ! followed by space or newline)
 * - Marks each sentence with a bullet point (•)
 * - Separates observation sentences from question sentences with a double newline
 * - Trims extra whitespace
 */
function formatDescription(raw) {
    if (!raw || !raw.trim()) return '';

    // Normalize: collapse multiple whitespace (but keep intentional newlines as sentence breaks)
    const normalized = raw.replace(/[ \t]+/g, ' ').trim();

    // Split on sentence-ending punctuation followed by whitespace or newline
    const parts = normalized
        .split(/(?<=[.?!])\s+/)
        .map(s => s.trim())
        .filter(s => s.length > 0);

    if (parts.length <= 1) {
        // Single sentence — return as-is
        return parts[0] || normalized;
    }

    // Separate observations (non-questions) from questions (ending with ?)
    const observations = [];
    const questions = [];
    parts.forEach(s => {
        if (s.endsWith('?')) {
            questions.push(s);
        } else {
            observations.push(s);
        }
    });

    const obsBlock = observations.join('\n');
    const qBlock = questions.join('\n');

    if (obsBlock && qBlock) {
        return `${obsBlock}\n\n${qBlock}`;
    }
    return (obsBlock || qBlock);
}


/**
 * generateRfiLogExcel
 * Generates an RFI Log Excel in the style shown in the reference image:
 *   - Logo row: Caldim logo image (merged across all columns)
 *   - Row 2: Merged banner → CUSTOMER | PROJECT NAME | PROJECT NO | Updated on
 *   - Row 3: Column headers → S.NO | Sent On | SK # | Ref. Drawing | Description | Response
 *   - Data rows with alternating white/light-grey backgrounds
 *   - "CONFIRMED" responses highlighted in yellow with red bold text
 */
exports.generateRfiLogExcel = async (rfiExtractions, projectDetails, baseUrl, isExternal = false, token = '', filterStatus = null, apiRoot = '') => {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'System';
    workbook.created = new Date();

    const sheet = workbook.addWorksheet('RFI Log');

    // ── Project meta ─────────────────────────────────────────
    const projectName = (typeof projectDetails === 'object' ? projectDetails.projectName : projectDetails) || 'PROJECT NAME';
    const clientName = (typeof projectDetails === 'object' ? projectDetails.clientName : '') || 'CUSTOMER';
    const projectNo = (typeof projectDetails === 'object' ? projectDetails.projectNo : '') || '';

    const today = new Date();
    const updatedOn = `${String(today.getMonth() + 1).padStart(2, '0')}/${String(today.getDate()).padStart(2, '0')}/${today.getFullYear()}`;

    let storageRoot = '';
    if (storageGateway.isEnabled()) {
        try {
            const rootInfo = await storageGateway.validateRoot();
            if (rootInfo.ok && rootInfo.storageRoot) {
                storageRoot = rootInfo.storageRoot;
            }
        } catch (e) {
            console.error('[RfiExcel] Failed to get storage root', e);
        }
    }

    // ── Flatten all RFIs ───────────────────────────────────────
    let allRfis = [];
    rfiExtractions.forEach(doc => {
        const docSkNumber = extractSkFromFilename(doc.originalFileName);
        const seqStr = Array.isArray(doc.sequences) ? doc.sequences.join(', ') : '';
        (doc.rfis || []).forEach((rfi, idx) => {
            const compStatus = (rfi.status || 'OPEN').toUpperCase();
            if (filterStatus && compStatus !== filterStatus.toUpperCase()) return;

            const computedSk = (rfi.skNumber && rfi.skNumber.trim()) ? rfi.skNumber : docSkNumber;
            allRfis.push({
                ...rfi,
                refDrawing: rfi.refDrawing || doc.originalFileName,
                skNumber: computedSk,
                sentOn: rfi.sentOn || doc.sentOn || doc.createdAt || '',
                seqArea: rfi.seqArea || seqStr,
                fileUrl: doc.fileUrl,
                storageGatewayPath: doc.storageGatewayPath,
                projectId: doc.projectId,
                extractionId: doc._id,
                rfiIndex: idx
            });
        });
    });

    const COL_HEADERS = [
        'CALDIM SK',
        'CLIENT RFI',
        'STATUS',
        'PRIORITY',
        'SENT DATE',
        'SEQ/AREA',
        'DESCRIPTION',
        'RESPONSE',
        'RECEIVED DATE',
        'REMARKS',
    ];
    const TOTAL_COLS = COL_HEADERS.length;

    // ── Column widths ─────────────────────────────────────────
    const colWidths = [14, 16, 12, 12, 14, 18, 48, 36, 15, 28];
    colWidths.forEach((w, idx) => {
        sheet.getColumn(idx + 1).width = w;
    });

    const commonBorder = {
        top: { style: 'thin', color: { argb: 'FF000000' } },
        bottom: { style: 'thin', color: { argb: 'FF000000' } },
        left: { style: 'thin', color: { argb: 'FF000000' } },
        right: { style: 'thin', color: { argb: 'FF000000' } },
    };

    // ════════════════════════════════════════════════════════
    // ROW 1 — Logo (white background, centered across all columns)
    // ════════════════════════════════════════════════════════
    const logoRow = sheet.getRow(1);
    logoRow.height = 55;

    for (let c = 1; c <= TOTAL_COLS; c++) {
        const cell = logoRow.getCell(c);
        cell.style = {
            fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } },
        };
    }
    sheet.mergeCells(1, 1, 1, TOTAL_COLS);

    try {
        const rawLogo = projectDetails?.logoPath || '';
        const customLogo = rawLogo ? path.join(__dirname, '../../', rawLogo.replace(/^\//, '')) : '';
        const logoToUse = (customLogo && fs.existsSync(customLogo)) ? customLogo : LOGO_DEFAULT;
        if (fs.existsSync(logoToUse)) {
            const logoBuffer = fs.readFileSync(logoToUse);
            const ext = path.extname(logoToUse).toLowerCase().replace('.', '') === 'jpg' ? 'jpeg' : 'png';
            const logoImageId = workbook.addImage({
                buffer: logoBuffer,
                extension: ext === 'jpeg' ? 'jpeg' : 'png',
            });
            sheet.addImage(logoImageId, {
                tl: { col: 3.1, row: 0.1 },
                ext: { width: 320, height: 48 }
            });
        }
    } catch (e) { console.error('[RfiExcel] Logo error:', e.message); }

    // ════════════════════════════════════════════════════════
    // ROW 2 — Column headers (dark navy #1F4E78, white bold text)
    // ════════════════════════════════════════════════════════
    const colHeaderStyle = {
        font: { bold: true, size: 10, color: { argb: 'FFFFFFFF' } },
        fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E78' } },
        alignment: { vertical: 'middle', horizontal: 'center', wrapText: true },
        border: commonBorder,
    };

    const headerRow = sheet.getRow(2);
    headerRow.height = 24;
    COL_HEADERS.forEach((h, idx) => {
        const cell = headerRow.getCell(idx + 1);
        cell.value = h;
        cell.style = colHeaderStyle;
    });

    // Freeze top 2 rows (logo + column headers)
    sheet.views = [{ state: 'frozen', ySplit: 2, activeCell: 'A3' }];

    const formatDateCell = (val) => {
        if (!val) return '';
        if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}/.test(val.trim())) {
            const [y, m, d] = val.trim().split('T')[0].split('-');
            return `${m}-${d}-${y}`;
        }
        const d = new Date(val);
        if (isNaN(d)) return String(val);
        return `${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}-${d.getUTCFullYear()}`;
    };

    // ── Row rendering ─────────────────────────────────────────
    const { orderedItems: groupedRfis, spans: skSpans } = orderBySkGroups(allRfis, (item) => item.skNumber || '');
    groupedRfis.forEach((item, index) => {
        const excelRowNum = index + 3;
        const isEvenGroup = index % 2 === 1;
        const rowFill = isEvenGroup ? { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F2F2' } } : { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };

        const sentOnStr = formatDateCell(item.sentOn);
        const closedOnStr = formatDateCell(item.closedOn);
        const skNum = item.skNumber || '';
        const dataRow = sheet.getRow(excelRowNum);
        dataRow.height = 60;

        const resolvedBase = (baseUrl || '').toString().replace(/\/$/, '');
        let href = '';
        if (item.extractionId && item.projectId) {
            href = `${resolvedBase}/rfis/${item.projectId}/${item.extractionId}/view.pdf?token=${token}`;
        }

        // 1. CALDIM SK
        const skCell = dataRow.getCell(1);
        if (href) {
            skCell.value = { text: skNum, hyperlink: href };
            skCell.style = { font: { size: 10, color: { argb: 'FF2563EB' }, underline: true }, fill: rowFill, alignment: { vertical: 'middle', horizontal: 'center' }, border: commonBorder };
        } else {
            skCell.value = skNum;
            skCell.style = { font: { size: 10 }, fill: rowFill, alignment: { vertical: 'middle', horizontal: 'center' }, border: commonBorder };
        }

        // 2. CLIENT RFI
        dataRow.getCell(2).value = item.clientRfiNumber || '';
        dataRow.getCell(2).style = { font: { size: 10 }, fill: rowFill, alignment: { vertical: 'middle', horizontal: 'center', wrapText: true }, border: commonBorder };

        // 3. STATUS
        const statusVal = (item.status || 'OPEN').toUpperCase();
        const statusCell = dataRow.getCell(3);
        const isClosed = statusVal === 'CLOSED' || statusVal === 'CLOSE';
        const isOpen = statusVal === 'OPEN';
        const statusFill = isClosed
            ? { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF16A34A' } }
            : (isOpen ? { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDC2626' } } : rowFill);
        statusCell.value = isClosed ? 'CLOSED' : (isOpen ? 'OPEN' : statusVal);
        statusCell.style = { font: { bold: true, size: 10, color: { argb: (isClosed || isOpen) ? 'FFFFFFFF' : 'FF000000' } }, fill: statusFill, alignment: { vertical: 'middle', horizontal: 'center' }, border: commonBorder };

        // 4. PRIORITY
        dataRow.getCell(4).value = item.priority || '';
        dataRow.getCell(4).style = { font: { size: 10 }, fill: rowFill, alignment: { vertical: 'middle', horizontal: 'center' }, border: commonBorder };

        // 5. SENT DATE
        dataRow.getCell(5).value = sentOnStr;
        dataRow.getCell(5).style = { font: { size: 10 }, fill: rowFill, alignment: { vertical: 'middle', horizontal: 'center' }, border: commonBorder };

        // 6. SEQ/AREA
        dataRow.getCell(6).value = item.seqArea || '';
        dataRow.getCell(6).style = { font: { size: 10 }, fill: rowFill, alignment: { vertical: 'middle', horizontal: 'center', wrapText: true }, border: commonBorder };

        // 7. DESCRIPTION
        dataRow.getCell(7).value = formatDescription(item.description || '');
        dataRow.getCell(7).style = { font: { size: 10 }, fill: rowFill, alignment: { vertical: 'top', horizontal: 'left', wrapText: true }, border: commonBorder };

        // 8. RESPONSE
        const respCell = dataRow.getCell(8);
        const responseVal = item.response || '';
        const isConfirmed = responseVal && responseVal.trim().toUpperCase() === 'CONFIRMED';
        let responseHref = '';
        if (item.responseAttachmentUrl && item.extractionId && item.projectId && item.rfiIndex !== undefined) {
            responseHref = `${resolvedBase}/rfis/${item.projectId}/${item.extractionId}/attachment/${item.rfiIndex}?token=${token}`;
        } else if (item.responseAttachmentUrl) {
            const root = apiRoot || resolvedBase;
            responseHref = item.responseAttachmentUrl.startsWith('http')
                ? item.responseAttachmentUrl
                : `${root}${item.responseAttachmentUrl.startsWith('/') ? '' : '/'}${item.responseAttachmentUrl}`;
        }

        if (isConfirmed) {
            respCell.value = 'CONFIRMED';
            respCell.style = { font: { bold: true, size: 10, color: { argb: 'FFFF0000' } }, fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF00' } }, alignment: { vertical: 'middle', horizontal: 'center', wrapText: true }, border: commonBorder };
        } else if (responseHref) {
            const safeText = (responseVal || 'View Attachment').replace(/\r?\n/g, ' - ');
            respCell.value = { text: safeText, hyperlink: responseHref };
            respCell.style = { font: { size: 10, color: { argb: 'FF2563EB' }, underline: true }, fill: rowFill, alignment: { vertical: 'middle', horizontal: 'left', wrapText: true }, border: commonBorder };
        } else {
            respCell.value = responseVal;
            respCell.style = { font: { size: 10 }, fill: rowFill, alignment: { vertical: 'middle', horizontal: 'left', wrapText: true }, border: commonBorder };
        }

        // 9. RECEIVED DATE
        dataRow.getCell(9).value = closedOnStr;
        dataRow.getCell(9).style = { font: { size: 10 }, fill: rowFill, alignment: { vertical: 'middle', horizontal: 'center' }, border: commonBorder };

        // 10. REMARKS
        dataRow.getCell(10).value = item.remarks || '';
        dataRow.getCell(10).style = { font: { size: 10 }, fill: rowFill, alignment: { vertical: 'middle', horizontal: 'left', wrapText: true }, border: commonBorder };
    });

    // Merge only CALDIM SK column (col 1) for grouped rows
    for (const span of skSpans) {
        if (span.count > 1) {
            sheet.mergeCells(span.startIdx + 3, 1, span.startIdx + span.count + 2, 1);
        }
    }

    const buffer = await workbook.xlsx.writeBuffer();
    return { buffer, filename: 'RFI_Log.xlsx' };
};


