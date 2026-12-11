import React, { useRef, useState, useEffect } from 'react';

interface DateInputProps {
    value?: string | null;
    onChange: (isoDate: string) => void;
    disabled?: boolean;
    className?: string;
    style?: React.CSSProperties;
    title?: string;
    required?: boolean;
    placeholder?: string;
}

/**
 * Normalizes any ISO / YYYY-MM-DD / MM-DD-YYYY / MM/DD/YYYY string to YYYY-MM-DD.
 */
function toIsoDate(val?: string | null): string {
    if (!val) return '';
    const s = String(val).trim();
    if (!s) return '';

    const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;

    const usMatch = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
    if (usMatch) {
        const mm = usMatch[1].padStart(2, '0');
        const dd = usMatch[2].padStart(2, '0');
        return `${usMatch[3]}-${mm}-${dd}`;
    }

    const parsed = new Date(s);
    if (!isNaN(parsed.getTime())) {
        return parsed.toISOString().split('T')[0];
    }
    return '';
}

/**
 * Formats YYYY-MM-DD to MM/DD/YYYY for display.
 */
function toMmDdYyyy(iso: string): string {
    const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return '';
    return `${match[2]}/${match[3]}/${match[1]}`;
}

export const DateInput: React.FC<DateInputProps> = ({
    value,
    onChange,
    disabled = false,
    className = 'form-control',
    style,
    title,
    required,
    placeholder = 'mm/dd/yyyy',
}) => {
    const pickerRef = useRef<HTMLInputElement>(null);
    const isoVal = toIsoDate(value);
    const [textVal, setTextVal] = useState<string>(toMmDdYyyy(isoVal));

    useEffect(() => {
        setTextVal(toMmDdYyyy(isoVal));
    }, [isoVal]);

    const openPicker = () => {
        if (disabled || !pickerRef.current) return;
        try {
            if (typeof (pickerRef.current as any).showPicker === 'function') {
                (pickerRef.current as any).showPicker();
            } else {
                pickerRef.current.click();
            }
        } catch {
            pickerRef.current.click();
        }
    };

    const handleTextChange = (raw: string) => {
        setTextVal(raw);
        const trimmed = raw.trim();
        if (!trimmed) {
            onChange('');
            return;
        }
        const m = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
        if (m) {
            const month = Number(m[1]);
            const day = Number(m[2]);
            const year = Number(m[3]);
            if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 1900 && year <= 2100) {
                const nextIso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
                onChange(nextIso);
            }
        }
    };

    const handleBlur = () => {
        const trimmed = textVal.trim();
        if (!trimmed) {
            if (isoVal) onChange('');
            setTextVal('');
            return;
        }
        const parsedIso = toIsoDate(trimmed);
        if (parsedIso) {
            if (parsedIso !== isoVal) onChange(parsedIso);
            setTextVal(toMmDdYyyy(parsedIso));
        } else {
            setTextVal(toMmDdYyyy(isoVal));
        }
    };

    return (
        <div
            style={{
                position: 'relative',
                display: 'inline-flex',
                alignItems: 'center',
                width: style?.width ?? '100%',
                minWidth: style?.minWidth,
                margin: style?.margin,
            }}
            title={title}
        >
            <input
                type="text"
                className={className}
                value={textVal}
                placeholder={placeholder}
                disabled={disabled}
                required={required}
                onChange={(e) => handleTextChange(e.target.value)}
                onBlur={handleBlur}
                style={{
                    ...style,
                    width: '100%',
                    margin: 0,
                    paddingRight: disabled ? 26 : isoVal ? 42 : 26,
                }}
            />

            {!disabled && isoVal && (
                <button
                    type="button"
                    onClick={() => {
                        setTextVal('');
                        onChange('');
                    }}
                    title="Clear date"
                    tabIndex={-1}
                    style={{
                        position: 'absolute',
                        right: 22,
                        background: 'transparent',
                        border: 'none',
                        cursor: 'pointer',
                        color: '#94a3b8',
                        fontSize: 13,
                        lineHeight: 1,
                        padding: '2px 3px',
                    }}
                >
                    ×
                </button>
            )}

            <button
                type="button"
                onClick={openPicker}
                disabled={disabled}
                title="Pick date"
                tabIndex={-1}
                style={{
                    position: 'absolute',
                    right: 4,
                    background: 'transparent',
                    border: 'none',
                    cursor: disabled ? 'not-allowed' : 'pointer',
                    color: '#64748b',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: 2,
                    opacity: disabled ? 0.5 : 1,
                }}
            >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                    <line x1="16" y1="2" x2="16" y2="6" />
                    <line x1="8" y1="2" x2="8" y2="6" />
                    <line x1="3" y1="10" x2="21" y2="10" />
                </svg>
            </button>

            <input
                ref={pickerRef}
                type="date"
                value={isoVal}
                disabled={disabled}
                tabIndex={-1}
                aria-hidden="true"
                onChange={(e) => {
                    const nextIso = e.target.value;
                    setTextVal(toMmDdYyyy(nextIso));
                    onChange(nextIso);
                }}
                style={{
                    position: 'absolute',
                    opacity: 0,
                    pointerEvents: 'none',
                    width: 0,
                    height: 0,
                    right: 0,
                    bottom: 0,
                }}
            />
        </div>
    );
};

export default DateInput;
