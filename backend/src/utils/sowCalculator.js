/**
 * Scope of Work (SOW) Progress Calculator
 */

/**
 * Re-balances % of Total Work among SOW items.
 * If any SOW is on Hold, its percentage is set to 0 and the 100% total
 * is divided equally among the remaining active (non-hold) SOWs.
 */
function rebalanceSowPercentages(sows) {
    if (!Array.isArray(sows) || sows.length === 0) return sows;

    const isHold = (status) => {
        const s = String(status || '').toLowerCase().trim();
        return s === 'hold' || s === 'on hold' || s === 'on_hold';
    };

    const hasHold = sows.some(sow => isHold(sow.status));
    if (!hasHold) {
        const currentSum = sows.reduce((acc, curr) => acc + (Number(curr.percentage) || 0), 0);
        const hasZero = sows.some(s => Number(s.percentage) === 0);
        if (Math.round(currentSum * 10) / 10 === 100 && !hasZero) {
            return sows;
        }
    }

    const activeIndices = [];
    sows.forEach((sow, idx) => {
        if (!isHold(sow.status)) {
            activeIndices.push(idx);
        }
    });

    if (activeIndices.length === 0) {
        return sows.map(sow => ({ ...sow, percentage: 0 }));
    }

    const totalAmount = 100;
    const activeCount = activeIndices.length;
    const defaultPct = Math.round((totalAmount / activeCount) * 100) / 100;

    let sumOthers = 0;
    return sows.map((sow, idx) => {
        if (isHold(sow.status)) {
            return { ...sow, percentage: 0 };
        }
        if (idx === activeIndices[activeCount - 1]) {
            const remainder = Math.round((totalAmount - sumOthers) * 100) / 100;
            return { ...sow, percentage: remainder };
        } else {
            sumOthers += defaultPct;
            return { ...sow, percentage: defaultPct };
        }
    });
}

/**
 * Scope of Work (SOW) Progress Calculator
 */
function calculateSowProgress(scopeOfWork) {
    if (!Array.isArray(scopeOfWork) || scopeOfWork.length === 0) {
        return {
            approvalPercentage: 0,
            fabricationPercentage: 0,
            sowContributions: []
        };
    }

    const isHold = (status) => {
        const s = String(status || '').toLowerCase().trim();
        return s === 'hold' || s === 'on hold' || s === 'on_hold';
    };

    // Ensure scopeOfWork used for progress calculation has rebalanced weights
    const effectiveSows = rebalanceSowPercentages(scopeOfWork);

    let totalApprovalRaw = 0;
    let totalFabricationRaw = 0;
    const sowCount = effectiveSows.length;

    const sowContributions = effectiveSows.map(item => {
        if (isHold(item.status)) {
            return {
                name: item.name || '',
                sowPercentage: 0,
                appPercentage: 0,
                fabPercentage: 0,
                status: item.status || 'Hold',
                approvalContribution: 0,
                fabricationContribution: 0,
                overallContribution: 0
            };
        }

        const appPct = Number(item.approval) || 0;
        const fabPct = Number(item.fabrication) || 0;

        totalApprovalRaw += appPct;
        totalFabricationRaw += fabPct;

        return {
            name: item.name || '',
            sowPercentage: item.percentage || 0,
            appPercentage: appPct,
            fabPercentage: fabPct,
            status: item.status || 'Yet to Start',
            approvalContribution: 0,
            fabricationContribution: 0,
            overallContribution: 0
        };
    });

    let roundedApproval = 0;
    let roundedFabrication = 0;
    
    let approvalCalc = 0;
    let fabricationCalc = 0;

    if (sowCount > 0) {
        effectiveSows.forEach(item => {
            if (isHold(item.status)) return; // Hold SOWs are not considered
            const sowWeight = Number(item.percentage) || 0;
            const appPct = Number(item.approval) || 0;
            const fabPct = Number(item.fabrication) || 0;
            
            approvalCalc += (appPct * (sowWeight / 100));
            fabricationCalc += (fabPct * (sowWeight / 100));
        });

        roundedApproval = Math.round(approvalCalc * 10) / 10;
        roundedFabrication = Math.round(fabricationCalc * 10) / 10;
    }

    console.log('SOW COUNT:', sowCount);
    console.log('SOW DATA:', effectiveSows);
    console.log('APPROVAL RESULT:', approvalCalc);
    console.log('FABRICATION RESULT:', fabricationCalc);

    return {
        approvalPercentage: roundedApproval,
        fabricationPercentage: roundedFabrication,
        sowContributions
    };
}

/**
 * Derives the effective list of sequences from scopeOfWork, additionalScopeOfWork,
 * and project.sequences so dashboard stats and project.sequences stay in sync.
 */
function extractEffectiveSequences(project) {
    if (!project) return [];
    const defaultAppDate = project.creationDate || project.createdAt || new Date();
    const allSows = [
        ...(Array.isArray(project.scopeOfWork) ? project.scopeOfWork : []),
        ...(Array.isArray(project.additionalScopeOfWork) ? project.additionalScopeOfWork : [])
    ].filter(Boolean);

    const sowSubSeqs = [];
    allSows.forEach((sow) => {
        const sowName = String(sow.name || '').trim();
        const isSowHold = ['hold', 'on hold', 'on_hold'].includes(String(sow.status || '').toLowerCase().trim());
        if (Array.isArray(sow.sequences) && sow.sequences.length > 0) {
            sow.sequences.forEach((seq, seqIdx) => {
                const seqName = String(seq?.name || `SEQ ${String(seqIdx + 1).padStart(2, '0')}`).trim();
                sowSubSeqs.push({
                    name: sowName ? `${seqName} (${sowName})` : seqName,
                    status: seq?.status === 'Completed' ? 'Completed' : 'Not Completed',
                    parentStatus: isSowHold ? 'Hold' : (sow.status || 'Yet to Start'),
                    deadline: seq?.deadline || null,
                    approvalDate: seq?.approvalDate || null,
                    fabricationDate: seq?.fabricationDate || null,
                    bfaDate: seq?.bfaDate || null,
                    remarks: seq?.remarks || ''
                });
            });
        }
    });

    if (sowSubSeqs.length > 0) {
        allSows.forEach((sow) => {
            const sowName = String(sow.name || '').trim();
            const isSowHold = ['hold', 'on hold', 'on_hold'].includes(String(sow.status || '').toLowerCase().trim());
            if ((!Array.isArray(sow.sequences) || sow.sequences.length === 0) && sowName) {
                sowSubSeqs.push({
                    name: sowName,
                    status: sow.status === 'Completed' ? 'Completed' : 'Not Completed',
                    parentStatus: isSowHold ? 'Hold' : (sow.status || 'Yet to Start'),
                    deadline: sow.deadline || null,
                    approvalDate: sow.approvalDate || null,
                    fabricationDate: sow.fabricationDate || null,
                    bfaDate: sow.bfaDate || null,
                    remarks: sow.remarks || ''
                });
            }
        });
        return sowSubSeqs;
    }

    if (Array.isArray(project.sequences) && project.sequences.length > 0) {
        return project.sequences;
    }

    return allSows
        .filter(sow => String(sow.name || '').trim())
        .map(sow => {
            const isSowHold = ['hold', 'on hold', 'on_hold'].includes(String(sow.status || '').toLowerCase().trim());
            return {
                name: String(sow.name || '').trim(),
                status: sow.status === 'Completed' ? 'Completed' : 'Not Completed',
                parentStatus: isSowHold ? 'Hold' : (sow.status || 'Yet to Start'),
                deadline: sow.deadline || null,
                approvalDate: sow.approvalDate || null,
                fabricationDate: sow.fabricationDate || null,
                bfaDate: sow.bfaDate || null,
                remarks: sow.remarks || ''
            };
        });
}

/**
 * Updates approvalDate or fabricationDate on matching SOWs / Sequences of a Project
 * to the latest upload date when drawings are uploaded for those sequences.
 */
async function syncSequenceUploadDates(project, sequences, uploadPurpose) {
    if (!project || !Array.isArray(sequences) || sequences.length === 0) return false;

    const uploadDate = new Date();
    const dateField = uploadPurpose === 'Approval' ? 'approvalDate' : 'fabricationDate';
    const norm = (str) => String(str || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const selectedRaw = sequences.map(s => String(s || '').trim().toLowerCase()).filter(Boolean);
    const selectedNorm = sequences.map(norm).filter(Boolean);

    const matchesSelected = (candidate, parentName = '') => {
        if (!candidate && !parentName) return false;
        const combined = parentName ? `${candidate} (${parentName})` : candidate;
        const cLow = String(candidate || '').trim().toLowerCase();
        const combLow = combined.trim().toLowerCase();
        if (selectedRaw.includes(cLow) || selectedRaw.includes(combLow)) return true;
        const cNorm = norm(candidate);
        const combNorm = norm(combined);
        return selectedNorm.includes(cNorm) || selectedNorm.includes(combNorm);
    };

    let modified = false;

    const updateSowArray = (arr) => {
        if (!Array.isArray(arr)) return;
        arr.forEach(sow => {
            const sowName = String(sow.name || '').trim();
            if (Array.isArray(sow.sequences) && sow.sequences.length > 0) {
                sow.sequences.forEach(seq => {
                    if (matchesSelected(seq.name, sowName) || matchesSelected(sowName)) {
                        seq[dateField] = uploadDate;
                        modified = true;
                    }
                });
            }
            if (matchesSelected(sowName)) {
                sow[dateField] = uploadDate;
                modified = true;
            }
        });
    };

    updateSowArray(project.scopeOfWork);
    updateSowArray(project.additionalScopeOfWork);

    if (Array.isArray(project.sequences)) {
        project.sequences.forEach(seq => {
            if (matchesSelected(seq.name)) {
                seq[dateField] = uploadDate;
                modified = true;
            }
        });
    }

    if (modified) {
        project.markModified('scopeOfWork');
        project.markModified('additionalScopeOfWork');
        project.markModified('sequences');
        await project.save({ validateModifiedOnly: true });
    }
    return modified;
}

module.exports = { calculateSowProgress, rebalanceSowPercentages, extractEffectiveSequences, syncSequenceUploadDates };
