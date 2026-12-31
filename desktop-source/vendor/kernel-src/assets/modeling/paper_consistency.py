#!/usr/bin/env python3
"""Check paper text against deterministic modeling artifacts without an API call."""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import re
from pathlib import Path


NUMBER_PATTERN = re.compile(r"(?<![A-Za-z0-9_])[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?(?![A-Za-z0-9_])")
SCI_PATTERN = re.compile(r"([-+]?(?:\d+(?:\.\d*)?|\.\d+))\s*(?:×|·|x|X)\\?(?:times|cdot)?\s*10\s*(?:\^\s*)?\{?\s*([-+−]?\d+)\s*\}?")
REFERENCE_PATTERNS = [
    re.compile(r"\[\s*\d+(?:\s*[,，;；\-–]\s*\d+)*\s*\]"),
    re.compile(r"(?:图|表|式|第)\s*\(?\d+(?:[.\-]\d+)*\)?"),
]


def numbers_in_text(text):
    cleaned = str(text)
    for pattern in REFERENCE_PATTERNS:
        cleaned = pattern.sub(" ", cleaned)
    def scientific(match):
        exponent = int(match.group(2).replace("−", "-"))
        return str(float(match.group(1)) * (10.0 ** exponent))
    cleaned = SCI_PATTERN.sub(scientific, cleaned)
    values = []
    for match in NUMBER_PATTERN.finditer(cleaned):
        value = float(match.group())
        if re.match(r'\s*\\?[%％]', cleaned[match.end():match.end() + 8]):
            value /= 100
        values.append(value)
    return values


def number_is_present(value, paper_numbers, absolute_tolerance=1e-9):
    expected = float(value)
    return any(math.isclose(actual, expected, rel_tol=1e-9, abs_tol=absolute_tolerance) for actual in paper_numbers)


def check_binding(item, actual, text, numbers):
    expected = item['value']
    tolerance = float(item.get('absoluteTolerance', 0.000050001))
    if not math.isfinite(tolerance) or tolerance < 0:
        raise ValueError('invalid_tolerance')
    if isinstance(actual, list) != isinstance(expected, list):
        return 'FAIL', 'source_shape_mismatch'
    expected = expected if isinstance(expected, list) else [expected]
    actual = actual if isinstance(actual, list) else [actual]
    if not expected:
        return 'UNKNOWN', 'empty_binding'

    def matches(values):
        return len(values) == len(expected) and all(
            math.isfinite(float(a)) and math.isfinite(float(b))
            and math.isclose(float(a), float(b), rel_tol=0, abs_tol=tolerance)
            for a, b in zip(values, expected))

    if not matches(actual):
        return 'FAIL', 'source_value_mismatch'
    if text is None:
        return 'UNKNOWN', 'paper_text_missing'
    anchors = item.get('anchors')
    length = len(expected)
    if anchors is not None:
        if not isinstance(anchors, list) or not anchors:
            raise ValueError('anchors_must_be_nonempty_list')
        for anchor in anchors:
            if not isinstance(anchor, str) or not anchor.strip():
                raise ValueError('invalid_anchor')
            occurrences = list(re.finditer(re.escape(anchor), text))
            if not occurrences:
                return 'FAIL', 'missing_anchor:' + anchor
            for match in occurrences:
                clause = re.split(r'[。；;!？\n]', text[match.end():], 1)[0]
                if not matches(numbers_in_text(clause)[:length]):
                    return 'FAIL', 'conflicting_claim:' + anchor
    elif not any(matches(numbers[i:i + length]) for i in range(len(numbers) - length + 1)):
        return 'FAIL', 'result_mismatch'
    return 'PASS', None


def figure_source_status(root, figure, sources):
    from modeling_checks import source_path
    if sources:
        for binding in sources:
            data = source_path(root, binding['source'])
            if not binding.get('sha256'):
                return 'UNKNOWN', 'source_hash_missing'
            if hashlib.sha256(data.read_bytes()).hexdigest() != binding['sha256']:
                return 'FAIL', 'source_hash_mismatch'
    else:
        parts = figure.relative_to(Path(root).resolve()).parts
        if len(parts) >= 4 and parts[0] == '求解' and parts[2] == '图片':
            summary = source_path(root, Path(*parts[:2]) / '结果' / 'summary.json')
            if summary.is_file() and summary.stat().st_mtime_ns > figure.stat().st_mtime_ns:
                return 'REVIEW_REQUIRED', 'figure_predates_results'
    return 'PASS', None


def table_discrepancies(root, source):
    """Old papers can have check tables without explicit claim anchors."""
    from modeling_checks import source_path
    tables = re.findall(r'\\begin\{(longtable|tabular)\}(.*?)\\end\{\1\}', source, re.S)
    for _, table in tables:
        for row in table.split(r'\\'):
            match = re.search(r'(问题[一二三四五六七八九十百\d]+)\s*&\s*(.+)', row, re.S)
            if not match:
                continue
            question, cells = match.groups()
            directory = source_path(root, Path('求解') / question / '结果')
            file = source_path(root, directory / 'summary.json')
            if not file.is_file():
                continue
            try:
                summary = json.loads(file.read_text(encoding='utf-8-sig'))
            except (ValueError, UnicodeError):
                continue
            if not isinstance(summary, dict):
                continue
            issues = []
            rows = summary.get('results')
            unanimous = re.search(r'(\d+)\s*组(?:均|全部|都)', cells)
            if unanimous and isinstance(rows, list) and len(rows) == int(unanimous[1]) and all(isinstance(r, dict) for r in rows):
                for key in rows[0] if rows else []:
                    states = [r.get(key) for r in rows]
                    if all(isinstance(v, bool) for v in states) and len(set(states)) > 1:
                        issues.append(f'核对全组一致的表述，{key} 为真的有 {sum(states)}/{len(rows)} 组')
            metrics = summary.get('metrics')
            curve = summary.get('curve') or (metrics.get('curve') if isinstance(metrics, dict) else None)
            levels = re.search(r'(\d+)\s*档', cells)
            if levels and isinstance(curve, list) and len(curve) != int(levels[1]):
                issues.append(f'表中 {levels[1]} 档，结果曲线 {len(curve)} 档')
            trials = re.search(r'每(?:档|组|点)\s*(\d+)\s*次', cells)
            if trials:
                counts = set()
                for data in directory.glob('*.csv'):
                    if data.is_symlink() or not data.is_file():
                        continue
                    try:
                        with data.open(encoding='utf-8-sig', newline='') as stream:
                            reader = csv.DictReader(stream)
                            keys = [k for k in reader.fieldnames or [] if re.match(r'^(?:trials|reps|replicates|试验次数|重复次数)(?:_|$)', k, re.I)]
                            if not keys:
                                continue
                            for record in reader:
                                counts.update(int(record[k]) for k in keys if (record.get(k) or '').isdigit())
                                if len(counts) > 1:
                                    break
                    except (UnicodeError, csv.Error):
                        continue
                if len(counts) == 1 and int(trials[1]) not in counts:
                    issues.append(f'表中 {trials[1]} 次，结果表记录 {next(iter(counts))} 次')
            if issues:
                yield question, '，'.join(issues)


def compact_text(value):
    return re.sub(r"\s+", "", str(value or ""))


def citation_keys(source):
    bib_keys = re.findall(r'\\bibitem(?:\[[^\]]*\])?\{([^}]+)\}', source)
    cited = set()
    for group in re.findall(r'\\(?!nocite\b)(?:cite[a-zA-Z]*|[a-zA-Z]+cite)\*?(?:\[[^\]]*\])*\{([^}]+)\}', source):
        cited.update(key.strip() for key in group.split(','))
    return bib_keys, cited


def inspect_paper(pages, graph, root, paper_path=None):
    """Measure body pages, substantive text, source freshness, and active figures."""
    start = end = None
    nonempty = []
    page_character_counts = {}
    for index, page in enumerate(pages):
        lines = [compact_text(line) for line in page.splitlines() if line.strip()]
        page_character_counts[index] = len(''.join(lines))
        headings = [re.sub(r'^(?:第?[一二三四五六七八九十\d]+[章节、.．:：]?)', '', line) for line in lines]
        if start is None and any(re.fullmatch(r'问题重述|问题背景|引言|绪论|introduction|problem(?:restatement|statement)', h, re.I) for h in headings):
            start = index
        if len(''.join(lines)) > 20:
            nonempty.append(index)
        if start is not None:
            for pos, heading in enumerate(headings):
                if re.fullmatch(r'参考文献|参考资料|附录(?:[A-Z一二三]?)|references|bibliography|appendix(?:[A-Z]?)', heading, re.I):
                    end = index + int(len(''.join(lines[:pos])) > 100)
                    break
        if end is not None:
            break

    figures = {}
    seen = set()
    for name in (graph or {}).get('figures', []):
        file = Path(name)
        parts = file.relative_to(root).parts
        if len(parts) < 4 or parts[0] != '求解' or parts[2] != '图片':
            continue
        if not file.is_file() or not file.stat().st_size or re.search('流程图|flowchart', file.stem, re.I):
            continue
        digest = hashlib.sha256(file.read_bytes()).digest()
        if digest not in seen:
            seen.add(digest)
            figures[parts[1]] = figures.get(parts[1], 0) + 1
    source = (graph or {}).get('text', '')
    bib_keys, cited = citation_keys(source)
    references = len(bib_keys)
    if not references:
        in_references = False
        for page in pages:
            for line in page.splitlines():
                heading = compact_text(line)
                if re.fullmatch(r'(?:[一二三四五六七八九十\d]+[、.．]?)?(?:参考文献|参考资料|references|bibliography)', heading, re.I):
                    in_references = True
                elif re.match(r'^(?:附录|appendix)', heading, re.I):
                    in_references = False
                elif in_references and re.match(r'^\s*\[\d+\]\s*\S+', line):
                    references += 1
    body_indices = [
        index for index in nonempty
        if start is not None and start <= index < (end if end is not None else len(pages))
    ]
    body_page_counts = [
        {'page': index + 1, 'characters': page_character_counts.get(index, 0)}
        for index in body_indices
    ]
    body_text_characters = sum(item['characters'] for item in body_page_counts)
    body_pages = len(body_page_counts)
    sparse_pages = [
        item['page'] for item in body_page_counts
        if item['characters'] < 450
    ]

    pdf_predates_sources = []
    if paper_path:
        paper = Path(paper_path).resolve()
        if paper.is_file():
            compiled_mtime = paper.stat().st_mtime_ns
            source_files = list((graph or {}).get('files', [])) + list((graph or {}).get('figures', []))
            for name in source_files:
                file = Path(name)
                if file.is_file() and file.stat().st_mtime_ns > compiled_mtime:
                    try:
                        pdf_predates_sources.append(file.relative_to(root).as_posix())
                    except ValueError:
                        pdf_predates_sources.append(str(file))

    body_supplement_after_back_matter = []
    ordered_files = (graph or {}).get('filesInOrder', [])
    back_matter_index = None
    for index, name in enumerate(ordered_files):
        stem = Path(name).stem
        if re.search(r'(?:参考文献|参考资料|bibliograph(?:y|ies)|附录|appendix)', stem, re.I):
            back_matter_index = index
            break
    if back_matter_index is not None:
        for name in ordered_files[back_matter_index + 1:]:
            stem = Path(name).stem
            if re.search(r'(?:补充|supplement(?:ary)?|additional|extra)', stem, re.I):
                try:
                    body_supplement_after_back_matter.append(Path(name).relative_to(root).as_posix())
                except ValueError:
                    body_supplement_after_back_matter.append(str(name))
    return {
        'pages': len(pages),
        'bodyPages': body_pages if start is not None else None,
        'bodyTextCharacters': body_text_characters if start is not None else None,
        'bodyTextCharactersPerPage': (body_text_characters / body_pages)
                                     if start is not None and body_pages else None,
        'bodyPageCharacterCounts': body_page_counts if start is not None else [],
        'sparseBodyPages': sparse_pages if start is not None else [],
        'sparseBodyPageCount': len(sparse_pages) if start is not None else 0,
        'sparseBodyPageRatio': (len(sparse_pages) / body_pages)
                              if start is not None and body_pages else 0,
        'figures': figures,
        'references': references,
        'uncitedReferences': sorted(set(bib_keys) - cited),
        'pdfPredatesSource': bool(pdf_predates_sources),
        'pdfPredatesSourceCount': len(pdf_predates_sources),
        'pdfPredatesSources': pdf_predates_sources,
        'bodySupplementAfterBackMatter': body_supplement_after_back_matter,
    }


def validate(payload, root):
    from modeling_checks import aggregate, resolve_source, source_path
    from paper_artifacts import active_tex
    results=[]
    def add(name, status, error=None, details=None):
        results.append(dict(id=name,status=status,checks=[name] if status in ('PASS','FAIL') else [],errors=[error] if error else [],details=details))
    text=payload.get('paperText')
    pages = None
    if payload.get('paper'):
        try:
            import fitz
            with fitz.open(source_path(root, payload['paper'])) as pdf:
                pages = [page.get_text() for page in pdf]
            text = '\n'.join(pages)
        except Exception as exc:
            text = None
            add('paper_read', 'UNKNOWN', str(exc))
    nums=numbers_in_text(text or '')
    graph=None
    try:
        main=payload.get('texMain','论文/论文.tex')
        if source_path(root,main).is_file(): graph=active_tex(root,main)
    except Exception:
        graph=None
    source_text=graph.get('text','') if graph else ''
    for question, issue in table_discrepancies(root, source_text):
        add('table:' + question, 'REVIEW_REQUIRED', issue)
    for group in ('results','codeParameters'):
        for item in payload.get(group,[]):
            name=group+':'+str(item.get('name',''))
            try:
                present=number_is_present(item['value'],nums,float(item.get('absoluteTolerance',1e-9)))
                add(name,'UNKNOWN','paper_text_missing') if text is None else add(name,'PASS' if present else 'FAIL','result_mismatch' if group=='results' and not present else 'parameter_mismatch' if not present else None)
            except Exception as exc:add(name,'UNKNOWN',str(exc))
    for item in payload.get('values',[]):
        name='value:'+str(item.get('key',''))
        try:
            locator=dict(item)
            if 'location' in item:
                m=re.match(r'sheet (.*?), cell ([A-Z]+[0-9]+)',item['location'])
                if m:locator.update(sheet=m[1],cell=m[2])
                elif item['location'].startswith(('metrics.','checks.')):locator['pointer']=item['location']
                else:raise ValueError('unsupported_locator; explicit pointer/sheet/cell required')
            actual=resolve_source(root,locator)
            status, error = check_binding(item, actual, text, nums)
            add(name, status, error, {'actual': actual, 'declared': item['value']})
        except FileNotFoundError as exc:add(name,'FAIL',str(exc))
        except ValueError as exc:add(name,'FAIL' if str(exc)=='source_hash_mismatch' else 'UNKNOWN',str(exc))
        except Exception as exc:add(name,'UNKNOWN',str(exc))
    figures = set()
    for item in payload.get('figures',[]):
        name='figure:'+str(item.get('path',''))
        try:
            figure = source_path(root, item['path'])
            figures.add(str(figure))
            if not figure.is_file():
                add(name, 'FAIL', 'figure_missing')
            elif graph and str(figure) not in graph['figures']:
                add(name, 'FAIL', 'figure_not_in_active_paper')
            elif text is None:
                add(name, 'UNKNOWN', 'paper_text_missing')
            else:
                caption_ok = not item.get('captionToken') or compact_text(item['captionToken']) in compact_text(source_text or text)
                label_ok = not item.get('labelToken') or item['labelToken'] in (graph['labels'] if graph else text)
                if not caption_ok or not label_ok:
                    add(name, 'FAIL', 'figure_reference_missing')
                else:
                    add(name, *figure_source_status(root, figure, item.get('sources')))
        except FileNotFoundError as exc:add(name,'FAIL',str(exc))
        except Exception as exc:add(name,'UNKNOWN',str(exc))
    if graph:
        for filename in sorted(set(graph['figures']) - figures):
            file = Path(filename)
            if file.is_file():
                status, reason = figure_source_status(root, file, None)
                if reason:
                    add('figure:' + file.relative_to(Path(root).resolve()).as_posix(), status, reason)
        if pages is not None:
            compiled = source_path(root, payload['paper']).stat().st_mtime_ns
            for filename in graph['files'] + graph['figures']:
                file = Path(filename)
                if file.is_file() and file.stat().st_mtime_ns > compiled:
                    add('pdf:' + file.relative_to(Path(root).resolve()).as_posix(), 'REVIEW_REQUIRED', 'pdf_predates_source')
    visible_text=compact_text(text or '')
    for section in payload.get('requiredSections',[]):add('section:'+section,'UNKNOWN' if text is None else 'PASS' if compact_text(section) in visible_text else 'FAIL','section_missing' if text is not None and compact_text(section) not in visible_text else None)
    for item in payload.get('excelShapes',[]):
        try:
            actual=resolve_source(root,item);add('shape:'+item['source'],'PASS' if actual==item['expected'] else 'FAIL','excel_shape_mismatch' if actual!=item['expected'] else None,actual)
        except Exception as exc:add('shape','UNKNOWN',str(exc))
    if payload.get('problemDirs') or payload.get('paperProblemRefs'):
        add('problem_links','PASS' if sorted(payload.get('problemDirs',[]))==sorted(payload.get('paperProblemRefs',[])) else 'FAIL','problem_link_mismatch' if sorted(payload.get('problemDirs',[]))!=sorted(payload.get('paperProblemRefs',[])) else None)
    bib_keys, cited = citation_keys(source_text)
    for citation in payload.get('citations', []):
        if isinstance(citation, dict):
            key = str(citation.get('key') or citation.get('id') or citation.get('citationKey') or citation.get('label') or '').strip()
            title = citation.get('title') or citation.get('text') or citation.get('name')
            if text is None or not key or not bib_keys:
                add('citation:' + key, 'UNKNOWN', 'citation_source_missing')
            elif key not in bib_keys:
                add('citation:' + key, 'FAIL', 'citation_key_missing')
            elif key not in cited:
                add('citation:' + key, 'FAIL', 'citation_not_in_text')
            elif title and compact_text(title) not in visible_text:
                add('citation:' + key, 'FAIL', 'citation_title_missing')
            else:
                add('citation:' + key, 'PASS')
        else:
            name = 'citation:' + str(citation)
            if text is None:
                add(name, 'UNKNOWN', 'paper_text_missing')
            else:
                add(name, 'PASS' if str(citation) in text else 'FAIL')
    for item in payload.get('checks',[]):add(str(item.get('id','unsupported')),'UNKNOWN','unsupported_check; use typed fields')
    from paper_artifacts import review
    results.extend(review(Path(root).resolve(),payload))
    out=aggregate(results,['no_checks'] if not results else []);out['schemaVersion']='modeling-v3.paper-report.1';out['checks']=[r['id'] for r in results if r['checks']];out['errors']+=sorted(set(e for r in results for e in r['errors']));out['unverified']=[r['id'] for r in results if r['status'] in ('UNKNOWN','REVIEW_REQUIRED')];out['scope']='deterministic_consistency_only; textual number presence does not prove scientific argument'
    # Hand the extracted body back so downstream audits (paper quality / claim
    # strength) scan the real text instead of silently finding nothing.
    if text:
        out['paperTextSha256']=hashlib.sha256(text.encode('utf8')).hexdigest()
        out['paperText']=text[:400000]
    if pages is not None:
        layout = inspect_paper(pages, graph, Path(root).resolve(), source_path(root, payload['paper']))
        log = source_path(root, payload['paper']).with_suffix('.log')
        if log.is_file() and log.resolve().is_relative_to(Path(root).resolve()):
            widths = re.findall(r'Overfull \\hbox \(([\d.]+)pt too wide\)', log.read_text(encoding='utf-8', errors='replace'))
            layout['overfullPt'] = max((float(value) for value in widths), default=0)
        out['layout'] = layout
    return out


def main():
    ap=argparse.ArgumentParser();ap.add_argument('--input',required=True);ap.add_argument('--output');args=ap.parse_args()
    try:
        p=Path(args.input);payload=json.loads(p.read_text(encoding='utf-8-sig'))
        result=validate(payload,payload.get('workspace',str(p.resolve().parent.parent)))
    except Exception as exc:
        from modeling_checks import aggregate
        result=aggregate([], [type(exc).__name__+': '+str(exc)])
    output=json.dumps(result,ensure_ascii=False,indent=2)+'\n'
    if args.output:Path(args.output).write_text(output,encoding='utf8')
    print(output,end='');return 0 if result['status']=='PASS' else 1

if __name__=='__main__':raise SystemExit(main())
