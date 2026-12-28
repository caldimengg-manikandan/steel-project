export interface DelayedTaskItem {
    projectId: string;
    projectName: string;
    seqName: string;
    sowName: string;
    dueDate: string;
    daysOverdue: number;
    reasons: string[];
    reasonText: string;
}

function getLocalTodayStr(): string {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function toIsoDateStr(val: any): string {
    if (!val) return '';
    const s = String(val).trim();
    if (!s) return '';
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    const parsed = new Date(s);
    if (isNaN(parsed.getTime())) return '';
    return parsed.toISOString().split('T')[0];
}

function formatDisplayDate(isoStr: string): string {
    if (!isoStr || isoStr.length < 10) return isoStr;
    const [y, m, d] = isoStr.split('-');
    return `${m}/${d}/${y}`;
}

function diffDays(fromIso: string, toIso: string): number {
    const a = new Date(`${fromIso}T00:00:00Z`).getTime();
    const b = new Date(`${toIso}T00:00:00Z`).getTime();
    if (isNaN(a) || isNaN(b)) return 0;
    return Math.max(1, Math.round((b - a) / (1000 * 60 * 60 * 24)));
}

export function normSeqKey(v: string): string {
    return String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

export interface RowDelayResult {
    isDelayed: boolean;
    reasons: string[];
    reasonText: string;
    earliestDueDate: string;
    maxDaysOverdue: number;
}

/**
 * Evaluates whether a single sequence/SOW row is delayed based on manual Approval Date
 * and Fabrication/BFA Date. Up to and including the due date (today <= dueDate) is NOT delayed.
 * Only when today > dueDate and drawings are not uploaded for that purpose is it marked delayed.
 */
export function evaluateRowDelay(
    row: {
        name?: string;
        status?: string;
        approvalDate?: any;
        fabricationDate?: any;
        bfaDate?: any;
        approvalCount?: number;
        fabricationCount?: number;
    },
    extractions?: any[],
    extraKeys: string[] = []
): RowDelayResult {
    const statusLower = String(row.status || '').toLowerCase().trim();
    if (
        statusLower === 'completed' ||
        statusLower === 'done' ||
        statusLower === 'hold' ||
        statusLower === 'on hold'
    ) {
        return { isDelayed: false, reasons: [], reasonText: '', earliestDueDate: '', maxDaysOverdue: 0 };
    }

    const todayStr = getLocalTodayStr();
    const appDateStr = toIsoDateStr(row.approvalDate);
    const fabDateStr = toIsoDateStr(row.fabricationDate || row.bfaDate);

    const rowKeys = [row.name || '', ...extraKeys].map(normSeqKey).filter(Boolean);

    let hasAppDrawings = (row.approvalCount || 0) > 0;
    let hasFabDrawings = (row.fabricationCount || 0) > 0;

    if (Array.isArray(extractions) && extractions.length > 0 && rowKeys.length > 0) {
        for (const ex of extractions) {
            const exSeqs = Array.isArray(ex?.sequences) ? ex.sequences : [];
            const matchesRow = exSeqs.some((es: string) => rowKeys.includes(normSeqKey(es)));
            if (!matchesRow) continue;

            const purpose = String(ex?.uploadPurpose || ex?.purpose || '').toLowerCase();
            if (purpose.includes('fab') || purpose.includes('bfa') || purpose.includes('ff')) {
                hasFabDrawings = true;
            } else if (purpose.includes('app') || purpose.includes('ifa')) {
                hasAppDrawings = true;
            } else {
                // Legacy upload without explicit purpose counts as uploaded
                hasAppDrawings = true;
                hasFabDrawings = true;
            }
        }
    }

    const reasons: string[] = [];
    let earliestDueDate = '';
    let maxDaysOverdue = 0;

    if (appDateStr && appDateStr < todayStr && !hasAppDrawings) {
        const days = diffDays(appDateStr, todayStr);
        reasons.push(`Approval overdue by ${days} day${days !== 1 ? 's' : ''} (Due ${formatDisplayDate(appDateStr)} — Approval drawings not uploaded)`);
        earliestDueDate = appDateStr;
        maxDaysOverdue = Math.max(maxDaysOverdue, days);
    }

    if (fabDateStr && fabDateStr < todayStr && !hasFabDrawings) {
        const days = diffDays(fabDateStr, todayStr);
        reasons.push(`Fabrication overdue by ${days} day${days !== 1 ? 's' : ''} (Due ${formatDisplayDate(fabDateStr)} — Fabrication drawings not uploaded)`);
        if (!earliestDueDate || fabDateStr < earliestDueDate) earliestDueDate = fabDateStr;
        maxDaysOverdue = Math.max(maxDaysOverdue, days);
    }

    return {
        isDelayed: reasons.length > 0,
        reasons,
        reasonText: reasons.join(' | '),
        earliestDueDate,
        maxDaysOverdue,
    };
}

/**
 * Collects all delayed tasks for a project across its sequences / SOW rows.
 */
export function getProjectDelayedTasks(project: any, extractions?: any[]): DelayedTaskItem[] {
    if (!project) return [];
    const effectiveExtractions = extractions ?? project.extractions;
    const projectId = String(project._id || project.id || '');
    const projectName = project.name || 'Project';
    const items: DelayedTaskItem[] = [];
    const seen = new Set<string>();

    const checkRow = (row: any, seqName: string, sowName: string) => {
        const key = `${normSeqKey(seqName)}_${normSeqKey(sowName)}`;
        if (seen.has(key)) return;
        const res = evaluateRowDelay(row, effectiveExtractions, [seqName, sowName]);
        if (res.isDelayed) {
            seen.add(key);
            items.push({
                projectId,
                projectName,
                seqName: seqName || '—',
                sowName: sowName || '—',
                dueDate: formatDisplayDate(res.earliestDueDate),
                daysOverdue: res.maxDaysOverdue,
                reasons: res.reasons,
                reasonText: res.reasonText,
            });
        }
    };

    const mode = project.trackingMode;
    if (mode === 'sow' && Array.isArray(project.scopeOfWork)) {
        for (const sow of project.scopeOfWork) {
            const sowName = sow?.name || sow?.description || 'SOW';
            if (Array.isArray(sow?.sequences) && sow.sequences.length > 0) {
                for (const seq of sow.sequences) {
                    checkRow(seq, seq?.name || '', sowName);
                }
            } else {
                checkRow(sow, '—', sowName);
            }
        }
    } else if (Array.isArray(project.sequences) && project.sequences.length > 0) {
        for (const seq of project.sequences) {
            checkRow(seq, seq?.name || '', '—');
        }
    } else if (Array.isArray(project.scopeOfWork)) {
        for (const sow of project.scopeOfWork) {
            const sowName = sow?.name || sow?.description || 'SOW';
            checkRow(sow, '—', sowName);
        }
    }

    return items;
}
