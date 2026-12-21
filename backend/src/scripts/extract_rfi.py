import sys
import json
import re
import fitz  # type: ignore

def extract_sk_number(original_filename):
    """
    Extract SK# exclusively from the PDF filename/title.
    Matches patterns like: SK1, SK-01, SK_02, SK#3, SK 04
    Normalizes to: SK#1, SK#2, SK#3 (no leading zeros).
    Returns 'SK# - Unknown' if no match is found.
    """
    sk_pattern = re.compile(r'SK[\s#\-_]*(\d+)', re.IGNORECASE)
    m = sk_pattern.search(original_filename)
    if m:
        num = int(m.group(1))  # strip leading zeros by converting to int
        return f"SK#{num}"
    return 'SK# - Unknown'


def get_q_num(text):
    """Extract the first Q-number found in a text string, e.g. 'Q1' -> '1', 'Q1)' -> '1', '(Q1)' -> '1'."""
    m = re.search(
        r'(?:^|[^\w])(?:RFI[\s\-_]*(?:Q)?|QUESTION[\s\-_]*|Q)[\.\-\:\#\s]*(\d+[a-zA-Z]?)(?:[)\]\.\:\-\/\>\s\*]|$)',
        text,
        re.IGNORECASE
    )
    if m:
        raw_num = m.group(1).upper()
        return re.sub(r'^0+(?=\d)', '', raw_num)
    return None


def is_drawing_note(text):
    """Detect if a text block is likely a drawing legend, revision block, background title block, or general notes block rather than an RFI description."""
    text_upper = text.upper()
    
    # 1. Explicit Headers & Structural Notes
    if any(h in text_upper for h in ["GENERAL NOTES", "STRUCTURAL NOTES", "TYPICAL NOTES", "REVISIONS", "REVISION LOG", "INFORMATION NOTED"]):
        return True

    # 2. Revision block headers, title block fields & standard drawing stamps
    if any(rh in text_upper for rh in ["REV#", "DWN BY", "ISSUED FOR APPROVAL", "THIS DRAWING IS THE", "DWN", "CHKD", "REV #", "DWG NO"]):
        return True

    # 3. References to sheet background notes (e.g. "SEE NOTE 8 ON S133", "VERIFIED IN FIELD")
    if re.search(r'\bSEE\s+NOTE\s+\d+\b', text_upper) or "VERIFIED IN FIELD" in text_upper:
        return True
        
    # 4. Legends (Denotes/Indicates)
    if text_upper.count("DENOTES") + text_upper.count("INDICATES") >= 2:
        return True
        
    # 5. Heavy CAD Abbreviations
    if text_upper.count("U.N.O") >= 2 or text_upper.count("UNO") >= 3:
        return True
        
    # 6. Long Numbered Lists (4+ items) - RFIs rarely have 4+ numbered items in a single bubble
    list_matches = re.findall(r'\b\d+\s*\.\s*[A-Z\-]', text_upper)
    if len(list_matches) >= 4:
        return True
        
    # 7. Title block elements, file paths, and Revit/CAD template stamps
    if any(k in text_upper for k in ["DRAWING TITLE", "SHEET TITLE", "TEMPLATE:", ".RVT", ".DWG", "C:\\USERS\\", "C:/USERS/"]):
        return True
        
    return False


def clean_duplicate_sentences(desc):
    """
    Preserve PDF description text as extracted without stripping duplicate sentences.
    """
    if not desc:
        return ''
    return re.sub(r'[ \t]+', ' ', desc).strip()


def is_blue_color(color, allow_cyan=False):
    """Check if RGB color tuple or stroke is pure blue or callout markup color."""
    if not color or not isinstance(color, (list, tuple)) or len(color) < 3:
        return False
    r, g, b = float(color[0]), float(color[1]), float(color[2])
    if r > 1 or g > 1 or b > 1:
        r, g, b = r / 255.0, g / 255.0, b / 255.0
    # Pure blue
    if b > 0.4 and r < 0.3 and (b > g + 0.15):
        return True
    # Cyan / light blue (for markup annotations like text boxes and callout fills)
    if allow_cyan and b > 0.4 and g > 0.3 and r < 0.6:
        return True
    return False


def get_blue_boxes(page):
    """Find blue or cyan markup annotation/vector drawing rectangles on the page."""
    blue_rects = []
    try:
        annots = page.annots()
        if annots:
            for a in annots:
                colors = getattr(a, 'colors', {})
                stroke = colors.get("stroke") if isinstance(colors, dict) else None
                fill = colors.get("fill") if isinstance(colors, dict) else None
                if is_blue_color(stroke, allow_cyan=True) or is_blue_color(fill, allow_cyan=True):
                    blue_rects.append(a.rect)
    except Exception:
        pass

    try:
        drawings = page.get_drawings()
        for d in drawings:
            col = d.get("color")
            fill = d.get("fill")
            if is_blue_color(col) or is_blue_color(fill):
                r = d.get("rect")
                if r and (r.x1 - r.x0) > 20 and (r.y1 - r.y0) > 10:
                    blue_rects.append(r)
    except Exception:
        pass

    return blue_rects



def extract_rfi(pdf_path, original_filename):
    rfis = []

    try:
        doc = fitz.open(pdf_path)

        # Extract SK# from the filename only
        sk_number = extract_sk_number(original_filename)

        for page in doc:
            valid_annots = []
            blue_boxes = get_blue_boxes(page)

            # ---------------------------------------------------------------
            # PASS 1: PDF annotation objects (comments, text boxes, markups)
            # ---------------------------------------------------------------
            page_annots = page.annots()  # type: ignore
            if page_annots:
                for annot in page_annots:
                    info = annot.info
                    content = info.get('content', '')
                    if content and content.strip():
                        colors = getattr(annot, 'colors', {}) or {}
                        stroke = colors.get('stroke') if isinstance(colors, dict) else None
                        fill = colors.get('fill') if isinstance(colors, dict) else None
                        is_blue_annot = is_blue_color(stroke, allow_cyan=True) or is_blue_color(fill, allow_cyan=True)
                        valid_annots.append({
                            'text': content.strip(),
                            'x0': annot.rect.x0,
                            'y0': annot.rect.y0,
                            'x1': annot.rect.x1,
                            'y1': annot.rect.y1,
                            'rect': annot.rect,
                            'is_annot': True,
                            'is_blue': is_blue_annot
                        })

            # ---------------------------------------------------------------
            # PASS 2: text layer, grouped by LINE (not by merged span) so that
            # two separate Q-labels/lines that PyMuPDF's span extraction would
            # otherwise glue together (e.g. "Q11\nQ12") stay distinct. This
            # also intentionally has no color filter - all colors are matched.
            # ---------------------------------------------------------------
            try:
                words = page.get_text("words")  # (x0,y0,x1,y1,word,block_no,line_no,word_no)

                # Group into LINES first (preserves natural reading order and
                # avoids PyMuPDF's span-level cross-line merging), then group
                # those lines into BLOCKS (a whole callout/text box is one
                # block_no). Grouping the final candidate by block - not by
                # individual line - is what lets a multi-line description
                # ("At the both magenta clouded opening / locations, the
                # opening extends...") survive as ONE entry instead of being
                # truncated to just its first line.
                line_map = {}
                for w in words:
                    x0, y0, x1, y1, word, block_no, line_no, word_no = w
                    lkey = (block_no, line_no)
                    if lkey not in line_map:
                        line_map[lkey] = {'words': [], 'x0': x0, 'y0': y0, 'x1': x1, 'y1': y1}
                    entry = line_map[lkey]
                    entry['words'].append((word_no, word))
                    entry['x0'] = min(entry['x0'], x0)
                    entry['y0'] = min(entry['y0'], y0)
                    entry['x1'] = max(entry['x1'], x1)
                    entry['y1'] = max(entry['y1'], y1)

                blocks = {}
                for (block_no, line_no), entry in line_map.items():
                    entry['words'].sort(key=lambda t: t[0])
                    line_text = ' '.join(w[1] for w in entry['words']).strip()
                    if not line_text:
                        continue
                    if block_no not in blocks:
                        blocks[block_no] = {'lines': [], 'x0': entry['x0'], 'y0': entry['y0'], 'x1': entry['x1'], 'y1': entry['y1']}
                    b = blocks[block_no]
                    b['lines'].append((line_no, line_text))
                    b['x0'] = min(b['x0'], entry['x0'])
                    b['y0'] = min(b['y0'], entry['y0'])
                    b['x1'] = max(b['x1'], entry['x1'])
                    b['y1'] = max(b['y1'], entry['y1'])

                for block_no, b in blocks.items():
                    b['lines'].sort(key=lambda t: t[0])
                    block_text = ' '.join(t[1] for t in b['lines']).strip()
                    # Include EVERY text block here, not just ones containing "Qn".
                    # Description text (any color) needs to be a candidate sibling
                    # for pairing too - restricting to Q-only text was silently
                    # dropping non-Q description boxes that aren't PDF annotation
                    # objects (i.e. plain drawn text on the page).
                    if block_text:
                        valid_annots.append({
                            'text': block_text,
                            'x0': b['x0'],
                            'y0': b['y0'],
                            'x1': b['x1'],
                            'y1': b['y1'],
                            'rect': fitz.Rect(b['x0'], b['y0'], b['x1'], b['y1']),
                            'is_annot': False
                        })
            except Exception as e:
                print(f"[RfiScript] Warning: Failed to extract text-layer lines: {e}")

            # ---------------------------------------------------------------
            # Deduplicate: group by Q-number (when present) with a wider
            # position tolerance, since an annotation .rect and a text-line
            # bbox for the SAME label commonly differ by more than 5pt.
            # Entries with no Q-number fall back to the original exact-text
            # + tight-position check.
            # ---------------------------------------------------------------
            unique_annots = []
            for a in valid_annots:
                qnum = get_q_num(a['text'])
                is_dup = False
                for ua in unique_annots:
                    ua_qnum = get_q_num(ua['text'])
                    if qnum and ua_qnum == qnum:
                        ua_exp = fitz.Rect(ua['rect']) + (-15, -15, 15, 15)
                        a_rect = fitz.Rect(a['rect'])
                        if ua_exp.intersects(a_rect) or (abs(ua['x0'] - a['x0']) < 30 and abs(ua['y0'] - a['y0']) < 30):
                            is_dup = True
                            if a.get('is_annot') and not ua.get('is_annot'):
                                ua.update(a)
                            elif len(a['text']) > len(ua['text']) and ua.get('is_annot') == a.get('is_annot'):
                                ua.update(a)
                            break
                    elif not qnum and ua['text'] == a['text'] and abs(ua['x0'] - a['x0']) < 5 and abs(ua['y0'] - a['y0']) < 5:
                        is_dup = True
                        break
                if not is_dup:
                    unique_annots.append(a)
            valid_annots = unique_annots

            # 2. Pair Q markers with their description boxes
            def is_item_blue(item):
                if item.get('is_blue'):
                    return True
                r = item.get('rect')
                if not r:
                    return False
                for b in blue_boxes:
                    if (b + (-15, -15, 15, 15)).intersects(r):
                        return True
                return False

            has_blue_q = any(
                get_q_num(item['text']) and is_item_blue(item)
                for item in valid_annots
            )

            page_rfis = []
            used_annot_descs = set()

            for a in valid_annots:
                text = a['text']
                if has_blue_q and get_q_num(text) and not is_item_blue(a):
                    continue

                # Check if it's a STANDALONE Q marker (e.g. exactly "Q1", "Q1.", "Q1)", "(Q1)")
                standalone_match = re.match(
                    r'^[*\-\s\(\[]*(?:RFI[\s\-_]*(?:Q)?|QUESTION[\s\-_]*|Q)[\.\-\:\#\s]*(\d+[a-zA-Z]?)[)\]\.\:\-\s\*]*$',
                    text,
                    re.IGNORECASE
                )
                if standalone_match:
                    raw_num = standalone_match.group(1).upper()
                    clean_num = re.sub(r'^0+(?=\d)', '', raw_num)
                    rfi_num = f"Q{clean_num}"

                    best_annot = {}
                    min_dist = float('inf')

                    # Find blue callout box enclosing or attached to the Q-tag 'a'
                    cx_a, cy_a = (a['x0'] + a['x1'])/2, (a['y0'] + a['y1'])/2
                    a_pt = fitz.Point(cx_a, cy_a)
                    target_blue_box = None
                    best_box_area = float('inf')
                    for b_rect in blue_boxes:
                        # Ignore huge outer border/sheet boxes (>550pt) while allowing multi-paragraph callout boxes
                        if b_rect.width > 350 or b_rect.height > 350:
                            continue
                        # Skip tiny Q-badge-only boxes (either orientation)
                        if max(b_rect.width, b_rect.height) <= 65:
                            continue
                        expanded_b = b_rect + (-15, -15, 15, 15)
                        if expanded_b.contains(a_pt) or expanded_b.intersects(a['rect']):
                            area = b_rect.width * b_rect.height
                            if area < best_box_area:
                                best_box_area = area
                                target_blue_box = b_rect

                    for sibling in valid_annots:
                        if sibling == a:
                            continue
                        if re.match(r'^[*\-\s\(\[]*(?:RFI[\s\-_]*(?:Q)?|QUESTION[\s\-_]*|Q)[\.\-\:\#\s]*\d+[a-zA-Z]?[)\]\.\:\-\s\*]*$', sibling['text'], re.IGNORECASE):
                            continue

                        cx_s = (sibling['x0'] + sibling['x1']) / 2
                        cy_s = (sibling['y0'] + sibling['y1']) / 2
                        s_pt = fitz.Point(cx_s, cy_s)

                        # If a blue callout box encloses the Q tag, check if sibling is inside the exact same box
                        in_same_box = False
                        if target_blue_box:
                            if target_blue_box.contains(s_pt) or target_blue_box.intersects(sibling['rect']):
                                in_same_box = True

                        x_dist = max(0, max(a['x0'] - sibling['x1'], sibling['x0'] - a['x1']))
                        y_dist = max(0, max(a['y0'] - sibling['y1'], sibling['y0'] - a['y1']))
                        rect_dist = (x_dist**2 + y_dist**2)**0.5

                        center_dist = ((cx_a - cx_s)**2 + (cy_a - cy_s)**2)**0.5

                        sib_key = (round(sibling['x0'], 1), round(sibling['y0'], 1), sibling['text'][:40])
                        if sib_key in used_annot_descs:
                            continue
                        sib_area = max(1.0, (sibling['x1'] - sibling['x0']) * (sibling['y1'] - sibling['y0']))
                        # Prefer tighter/smaller boxes over huge page-spanning leader-arrow boxes,
                        # while giving real multi-word RFI descriptions (>= 30 chars) priority over short callout labels
                        area_penalty = min(sib_area / 4000.0, 5000.0)
                        long_desc_bonus = 15000 if (sibling.get('is_annot') and len(sibling['text'].strip()) >= 50 and rect_dist < 25) else 0
                        same_box_bonus = 10000 if in_same_box else 0
                        same_layer_bonus = 2000 if (bool(a.get('is_annot')) == bool(sibling.get('is_annot'))) else 0
                        dist = rect_dist + 0.01 * center_dist + area_penalty - same_box_bonus - same_layer_bonus - long_desc_bonus

                        if dist < min_dist and rect_dist < 250:
                            if (len(sibling['text']) > 5 or 'response' in sibling['text'].lower()) and len(sibling['text']) < 3000:
                                if is_drawing_note(sibling['text']):
                                    continue
                                min_dist = dist
                                best_annot = sibling

                    # Collect text strictly inside the detected blue callout box
                    box_texts = []
                    if target_blue_box:
                        strict_box = fitz.Rect(target_blue_box.x0 - 5, target_blue_box.y0 - 5, target_blue_box.x1 + 5, target_blue_box.y1 + 5)
                        box_q_tags = []
                        for cand in valid_annots:
                            if re.match(r'^[*\-\s\(\[]*(?:RFI[\s\-_]*(?:Q)?|QUESTION[\s\-_]*|Q)[\.\-\:\#\s]*\d+[a-zA-Z]?[)\]\.\:\-\s\*]*$', cand['text'], re.IGNORECASE):
                                c_pt = fitz.Point((cand['x0'] + cand['x1']) / 2, (cand['y0'] + cand['y1']) / 2)
                                if strict_box.contains(c_pt) or strict_box.intersects(cand['rect']):
                                    box_q_tags.append(cand)

                        for sibling in valid_annots:
                            if sibling == a:
                                continue
                            if re.match(r'^[*\-\s\(\[]*(?:RFI[\s\-_]*(?:Q)?|QUESTION[\s\-_]*|Q)[\.\-\:\#\s]*\d+[a-zA-Z]?[)\]\.\:\-\s\*]*$', sibling['text'], re.IGNORECASE):
                                continue
                            sib_qnum = get_q_num(sibling['text'])
                            if sib_qnum and sib_qnum != clean_num:
                                continue
                            cx_s = (sibling['x0'] + sibling['x1']) / 2
                            cy_s = (sibling['y0'] + sibling['y1']) / 2
                            s_pt = fitz.Point(cx_s, cy_s)
                            sib_w = sibling['x1'] - sibling['x0']
                            sib_h = sibling['y1'] - sibling['y0']
                            if sib_w > strict_box.width + 40 or sib_h > strict_box.height + 40:
                                continue
                            if strict_box.contains(s_pt) or strict_box.intersects(sibling['rect']):
                                if is_drawing_note(sibling['text']):
                                    continue
                                if len(box_q_tags) > 1:
                                    def tag_dist(qt):
                                        q_cx = (qt['x0'] + qt['x1']) / 2
                                        q_cy = (qt['y0'] + qt['y1']) / 2
                                        return abs(q_cy - cy_s) * 3.0 + abs(q_cx - cx_s) * 0.25

                                    dist_to_a = tag_dist(a)
                                    closer_exists = any(
                                        qt != a and tag_dist(qt) < dist_to_a
                                        for qt in box_q_tags
                                    )
                                    if closer_exists:
                                        continue
                                box_texts.append(sibling)

                    desc = ''
                    if box_texts:
                        # Prioritize actual PDF markup annotation text over underlying background sheet layer text
                        annot_texts = [bt for bt in box_texts if bt.get('is_annot')]
                        if annot_texts:
                            box_texts = annot_texts

                        # Deduplicate overlapping text blocks inside callout box
                        unique_box_texts = []
                        for bt in box_texts:
                            bt_text = bt['text'].strip()
                            if not bt_text or len(bt_text) < 5 or re.match(r'^[\d\.\-\s]+$', bt_text):
                                continue
                            is_dup = False
                            for ub in unique_box_texts:
                                ub_text = ub['text'].strip()
                                if ub_text == bt_text or (abs(ub['x0'] - bt['x0']) < 15 and abs(ub['y0'] - bt['y0']) < 15):
                                    is_dup = True
                                    if len(bt_text) > len(ub_text):
                                        ub['text'] = bt_text
                                    break
                                elif bt_text in ub_text:
                                    is_dup = True
                                    break
                                elif ub_text in bt_text:
                                    ub['text'] = bt_text
                                    is_dup = True
                                    break
                            if not is_dup:
                                unique_box_texts.append(bt)
                        unique_box_texts.sort(key=lambda t: (t['y0'], t['x0']))
                        desc = ' '.join(t['text'].strip() for t in unique_box_texts)

                    best_annot_text = str(best_annot.get('text', '')).strip() if best_annot else ''
                    is_empty_box = False
                    if target_blue_box and not box_texts and not (best_annot and best_annot.get('is_annot')):
                        # A callout box was found for this Q tag, but it is empty and no markup annotation is attached
                        desc = ''
                        is_empty_box = True
                    elif not desc or (len(desc.strip()) < 50 and best_annot and best_annot.get('is_annot') and len(best_annot_text) >= 50):
                        # Fallback: pick closest single block (best_annot) directly associated with Q tag
                        cand_text = best_annot_text
                        if len(cand_text) < 5 or re.match(r'^[\d\.\-\s]+$', cand_text):
                            cand_text = ''
                        elif best_annot:
                            used_annot_descs.add((round(best_annot['x0'], 1), round(best_annot['y0'], 1), best_annot['text'][:40]))
                        desc = cand_text

                    desc = clean_duplicate_sentences(desc)

                    page_rfis.append({
                        'rfiNumber': rfi_num,
                        'refDrawing': original_filename,
                        'description': desc,
                        'response': '',
                        'status': 'OPEN',
                        'remarks': '',
                        'skNumber': sk_number,
                        '_rect': a['rect'] if is_empty_box else best_annot.get('rect', a['rect']),
                        '_empty_box': is_empty_box
                    })
                    continue

                # Check if it's a COMBINED Q marker (e.g., "Q1) Kindly provide the curb cut sheets...", "(Q1) ...", "Q1: ...")
                first_q = re.match(
                    r'^[*\-\s\(\[]*(?:RFI[\s\-_]*(?:Q)?|QUESTION[\s\-_]*|Q)[\.\-\:\#\s]*(\d+[a-zA-Z]?)[)\]\.\:\-\/\>\s]+(.+)',
                    text,
                    re.IGNORECASE | re.DOTALL
                )
                if first_q:
                    q_split_pattern = re.compile(
                        r'(?:^|[\r\n]+|(?<=\.)\s+|(?<=\;)\s+|\s{2,})[*\-\s\(\[]*(?:RFI[\s\-_]*(?:Q)?|QUESTION[\s\-_]*|Q)[\.\-\:\#\s]*(\d+[a-zA-Z]?)[)\]\.\:\-\/\>\s]+',
                        re.IGNORECASE
                    )
                    matches = list(q_split_pattern.finditer(text))
                    if not matches:
                        raw_num = first_q.group(1).upper()
                        clean_num = re.sub(r'^0+(?=\d)', '', raw_num)
                        desc_list = [(f"Q{clean_num}", first_q.group(2).strip())]
                    else:
                        desc_list = []
                        for i, m in enumerate(matches):
                            raw_num = m.group(1).upper()
                            clean_num = re.sub(r'^0+(?=\d)', '', raw_num)
                            start_pos = m.end()
                            end_pos = matches[i + 1].start() if i + 1 < len(matches) else len(text)
                            sub_desc = text[start_pos:end_pos].strip()
                            sub_desc = re.sub(r'^[)\]\.\:\-\/\>\s]+', '', sub_desc).strip()
                            if sub_desc and len(sub_desc) >= 5 and not re.match(r'^[\d\.\-\s]+$', sub_desc):
                                desc_list.append((f"Q{clean_num}", sub_desc))

                    for rfi_num, desc in desc_list:
                        # Prevent glued labels (e.g., "Q11 Q12") from being extracted as label + description
                        if re.match(r'^[*\-\s\(\[]*(?:RFI[\s\-_]*(?:Q)?|QUESTION[\s\-_]*|Q)[\.\-\:\#\s]*\d+[a-zA-Z]?[)\]\.\:\-\s\*]*$', desc, re.IGNORECASE):
                            continue

                        desc = clean_duplicate_sentences(desc)
                        page_rfis.append({
                            'rfiNumber': rfi_num,
                            'refDrawing': original_filename,
                            'description': desc,
                            'response': '',
                            'status': 'OPEN',
                            'remarks': '',
                            'skNumber': sk_number,
                            '_rect': a['rect']
                        })

            # Filter out RFIs with invalid drawing notes and deduplicate
            filtered_page_rfis = []
            seen_items = set()
            for rfi in page_rfis:
                desc = str(rfi.get('description', '')).strip()
                item_key = (rfi.get('rfiNumber'), desc)
                if not is_drawing_note(desc) and item_key not in seen_items:
                    seen_items.add(item_key)
                    filtered_page_rfis.append(rfi)

            # 3. Process Responses and Status Keywords
            for rfi in filtered_page_rfis:
                desc_text = str(rfi.get('description', ''))
                
                # Only drop if the description exactly equals "void", "closed", etc., or starts with "void "
                desc_lower = desc_text.strip().lower()
                if desc_lower in ['void', 'closed', 'deleted', 'cancelled'] or desc_lower.startswith('void '):
                    continue

                resp_match = re.search(r'\b(response|ans|answer)\s*:', desc_text, re.IGNORECASE)
                if resp_match:
                    start_idx = int(resp_match.start())
                    end_idx = int(resp_match.end())
                    rfi['response'] = desc_text[end_idx:].strip()  # type: ignore
                    rfi['description'] = desc_text[:start_idx].strip()  # type: ignore

                desc_rect = rfi['_rect']
                if desc_rect is None:
                    # Status is CLOSED ONLY IF non-empty response exists
                    rfi['status'] = 'CLOSED' if rfi.get('response', '').strip() else 'OPEN'
                    rfis.append(rfi)
                    continue
                drect = fitz.Rect(desc_rect)
                expanded_drect = drect + (-50, -50, 50, 50)

                skip_rfi = False
                for a in valid_annots:
                    if a['text'] == rfi['description'] or a['text'] == rfi['rfiNumber']:
                        continue

                    irect = fitz.Rect(a['rect'])
                    if expanded_drect.intersects(irect):
                        text_lower = a['text'].strip().lower()
                        
                        # Check for a specific stamp box that is just "VOID" or "CLOSED"
                        if text_lower in ['void', 'closed', 'deleted', 'cancelled']:
                            skip_rfi = True
                            break

                        if text_lower.startswith('response:') or text_lower.startswith('ans:'):
                            parts = re.split(r'response:|ans:|answer:', a['text'], flags=re.IGNORECASE)
                            if len(parts) > 1:
                                rfi['response'] = parts[-1].strip()

                # Status is strictly OPEN unless a non-empty response has been extracted
                rfi['status'] = 'CLOSED' if rfi.get('response', '').strip() else 'OPEN'

                if not skip_rfi:
                    rfis.append(rfi)

        # Fallback: if no RFIs were matched by standard Q-markers,
        # extract any words/text available in the file (annotations or page text)
        if len(rfis) == 0:
            fallback_items = []
            annot_blocks = []
            for page in doc:
                try:
                    page_annots = page.annots()
                    if page_annots:
                        for a in page_annots:
                            c = (a.info.get('content') or '').strip()
                            if c and len(c) > 2 and c.lower() not in ['void', 'closed', 'deleted', 'cancelled']:
                                annot_blocks.append(c)
                except Exception:
                    pass

            if annot_blocks:
                for idx, txt in enumerate(annot_blocks):
                    fallback_items.append({
                        'rfiNumber': f"Q{idx + 1}",
                        'refDrawing': original_filename,
                        'description': clean_duplicate_sentences(txt),
                        'response': '',
                        'status': 'OPEN',
                        'remarks': '',
                        'skNumber': sk_number
                    })
            else:
                raw_paragraphs = []
                for page in doc:
                    try:
                        p_text = page.get_text("text").strip()
                        if p_text:
                            splits = [p.strip() for p in re.split(r'\n\s*\n', p_text) if len(p.strip()) > 5]
                            for sp in splits:
                                if sp.lower() not in ['void', 'closed', 'deleted', 'cancelled']:
                                    raw_paragraphs.append(sp)
                    except Exception:
                        pass

                if raw_paragraphs:
                    for idx, para in enumerate(raw_paragraphs[:20]):
                        fallback_items.append({
                            'rfiNumber': f"Q{idx + 1}",
                            'refDrawing': original_filename,
                            'description': clean_duplicate_sentences(para),
                            'response': '',
                            'status': 'OPEN',
                            'remarks': '',
                            'skNumber': sk_number
                        })

            if fallback_items:
                rfis.extend(fallback_items)

        doc.close()

        # Preserve all extracted RFIs in PDF order without duplicate stripping
        final_rfis = []
        for r in rfis:
            r.pop('_rect', None)
            is_empty = r.pop('_empty_box', False)
            if (r.get('description') or '').strip() or is_empty:
                final_rfis.append(r)

        print(json.dumps({"success": True, "rfis": final_rfis}))

    except Exception as e:
        print(json.dumps({"success": False, "error": str(e)}))

if __name__ == "__main__":
    if len(sys.argv) < 3:
        pass
    else:
        extract_rfi(sys.argv[1], sys.argv[2])