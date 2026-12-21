import React, { useMemo, useRef, useState } from 'react';

interface SequenceSelectorBoxProps {
    sequences: Array<string | { name: string; label?: string }>;
    selectedSequences: string[];
    onChange: (next: string[]) => void;
    title?: string;
    maxHeight?: number;
}

/**
 * Scrollable Target Sequence selector box supporting individual toggle,
 * Shift+Click range selection, Ctrl+Click, search filtering, and Select All / Clear.
 */
export default function SequenceSelectorBox({
    sequences,
    selectedSequences,
    onChange,
    title = 'Target Sequences',
    maxHeight = 180,
}: SequenceSelectorBoxProps) {
    const [search, setSearch] = useState('');
    const lastClickedIndexRef = useRef<number | null>(null);

    const sequenceItems = useMemo(
        () =>
            (sequences || [])
                .map((s) =>
                    typeof s === 'string'
                        ? { name: s, label: s }
                        : { name: s?.name || '', label: s?.label || s?.name || '' }
                )
                .filter((item) => Boolean(item.name)),
        [sequences]
    );

    const filteredItems = useMemo(() => {
        const q = search.trim().toLowerCase();
        if (!q) return sequenceItems;
        return sequenceItems.filter(
            (item) =>
                item.name.toLowerCase().includes(q) ||
                item.label.toLowerCase().includes(q)
        );
    }, [sequenceItems, search]);

    if (sequenceItems.length === 0) return null;

    const allFilteredSelected =
        filteredItems.length > 0 &&
        filteredItems.every((item) => selectedSequences.includes(item.name));

    const handleItemClick = (
        e: React.MouseEvent<HTMLElement>,
        seqName: string,
        idx: number
    ) => {
        e.preventDefault();
        const isCurrentlySelected = selectedSequences.includes(seqName);

        if (e.shiftKey && lastClickedIndexRef.current !== null) {
            const start = Math.min(lastClickedIndexRef.current, idx);
            const end = Math.max(lastClickedIndexRef.current, idx);
            const rangeItems = filteredItems.slice(start, end + 1).map((i) => i.name);
            const shouldSelect = !isCurrentlySelected;

            const nextSet = new Set(selectedSequences);
            rangeItems.forEach((item) => {
                if (shouldSelect) nextSet.add(item);
                else nextSet.delete(item);
            });
            onChange(Array.from(nextSet));
        } else {
            const next = isCurrentlySelected
                ? selectedSequences.filter((s) => s !== seqName)
                : [...selectedSequences, seqName];
            onChange(next);
        }

        lastClickedIndexRef.current = idx;
    };

    const handleToggleAllFiltered = () => {
        if (allFilteredSelected) {
            const filteredSet = new Set(filteredItems.map((i) => i.name));
            onChange(selectedSequences.filter((s) => !filteredSet.has(s)));
        } else {
            onChange(
                Array.from(new Set([...selectedSequences, ...filteredItems.map((i) => i.name)]))
            );
        }
    };

    return (
        <div
            style={{
                padding: '12px 14px',
                background: 'var(--color-background, #f8fafc)',
                borderRadius: 10,
                border: '1px solid var(--color-border-light, #e2e8f0)',
            }}
        >
            <div
                style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    marginBottom: 8,
                }}
            >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span
                        style={{
                            fontSize: 11.5,
                            fontWeight: 700,
                            color: '#64748b',
                            textTransform: 'uppercase',
                            letterSpacing: 0.6,
                        }}
                    >
                        {title}
                    </span>
                    {selectedSequences.length > 0 && (
                        <span
                            style={{
                                fontSize: 11,
                                fontWeight: 600,
                                padding: '1px 8px',
                                borderRadius: 12,
                                backgroundColor: '#dbeafe',
                                color: '#1d4ed8',
                            }}
                        >
                            {selectedSequences.length} selected
                        </span>
                    )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {sequenceItems.length > 8 && (
                        <input
                            type="text"
                            className="form-control"
                            placeholder="Filter sequences..."
                            value={search}
                            onChange={(e) => {
                                setSearch(e.target.value);
                                lastClickedIndexRef.current = null;
                            }}
                            style={{
                                width: 150,
                                height: 28,
                                fontSize: 12,
                                padding: '2px 8px',
                                borderRadius: 6,
                            }}
                        />
                    )}
                    <button
                        type="button"
                        onClick={handleToggleAllFiltered}
                        style={{
                            background: '#ffffff',
                            border: '1px solid #cbd5e1',
                            borderRadius: 6,
                            padding: '3px 9px',
                            fontSize: 11.5,
                            fontWeight: 600,
                            color: '#2563eb',
                            cursor: 'pointer',
                        }}
                    >
                        {allFilteredSelected
                            ? 'Deselect All'
                            : `Select All (${filteredItems.length})`}
                    </button>
                    {selectedSequences.length > 0 && (
                        <button
                            type="button"
                            onClick={() => onChange([])}
                            style={{
                                background: '#ffffff',
                                border: '1px solid #cbd5e1',
                                borderRadius: 6,
                                padding: '3px 9px',
                                fontSize: 11.5,
                                fontWeight: 500,
                                color: '#64748b',
                                cursor: 'pointer',
                            }}
                        >
                            Clear
                        </button>
                    )}
                </div>
            </div>

            <div
                style={{
                    maxHeight,
                    overflowY: 'auto',
                    backgroundColor: '#ffffff',
                    border: '1px solid var(--color-border-light, #e2e8f0)',
                    borderRadius: 8,
                    padding: 10,
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: 8,
                }}
            >
                {filteredItems.length === 0 ? (
                    <div
                        style={{
                            width: '100%',
                            textAlign: 'center',
                            padding: '12px 0',
                            fontSize: 12,
                            color: 'var(--color-text-muted)',
                        }}
                    >
                        No sequences match &ldquo;{search}&rdquo;
                    </div>
                ) : (
                    filteredItems.map((item, idx) => {
                        const isChecked = selectedSequences.includes(item.name);
                        return (
                            <label
                                key={item.name}
                                onClick={(e) => handleItemClick(e, item.name, idx)}
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 7,
                                    padding: '5px 10px',
                                    borderRadius: 7,
                                    border: isChecked
                                        ? '1.5px solid #2563eb'
                                        : '1px solid #e2e8f0',
                                    backgroundColor: isChecked ? '#eff6ff' : '#ffffff',
                                    color: isChecked
                                        ? '#1d4ed8'
                                        : 'var(--color-text-primary, #1e293b)',
                                    fontSize: 12.5,
                                    fontWeight: isChecked ? 600 : 500,
                                    cursor: 'pointer',
                                    userSelect: 'none',
                                    margin: 0,
                                    transition: 'all 0.12s ease',
                                }}
                            >
                                <input
                                    type="checkbox"
                                    checked={isChecked}
                                    readOnly
                                    style={{
                                        width: 15,
                                        height: 15,
                                        cursor: 'pointer',
                                        accentColor: '#2563eb',
                                        pointerEvents: 'none',
                                    }}
                                />
                                <span>{item.label}</span>
                            </label>
                        );
                    })
                )}
            </div>

            <div
                style={{
                    marginTop: 6,
                    fontSize: 11,
                    color: 'var(--color-text-muted, #64748b)',
                }}
            >
                Tip: Click or Ctrl+Click to toggle, or hold <strong>Shift + Click</strong> to select a range.
            </div>
        </div>
    );
}
