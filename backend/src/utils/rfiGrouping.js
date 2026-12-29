/**
 * Orders RFI / CDRFI items so items sharing the same non-empty CALDIM SK# / CDRFI#
 * are adjacent (preserving first-seen SK# order) and returns cell merge spans
 * for the CALDIM SK / CALDIM CDRFI column only.
 */
function orderBySkGroups(items, getSk) {
    if (!Array.isArray(items) || items.length === 0) {
        return { orderedItems: [], spans: [] };
    }

    const groups = [];
    const keyToGroup = new Map();

    items.forEach((item, idx) => {
        const rawSk = String(getSk(item) || '').trim();
        const normKey = rawSk ? rawSk.toUpperCase() : `__EMPTY_${idx}`;
        if (!keyToGroup.has(normKey)) {
            const grp = { items: [item] };
            keyToGroup.set(normKey, grp);
            groups.push(grp);
        } else {
            keyToGroup.get(normKey).items.push(item);
        }
    });

    const orderedItems = [];
    const spans = [];
    let cursor = 0;
    for (const grp of groups) {
        spans.push({ startIdx: cursor, count: grp.items.length });
        orderedItems.push(...grp.items);
        cursor += grp.items.length;
    }

    return { orderedItems, spans };
}

module.exports = { orderBySkGroups };
