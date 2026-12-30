#!/usr/bin/env python3
"""Check paper text against deterministic modeling artifacts without an API call."""
from __future__ import annotations

import argparse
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
    values = []
    for match in SCI_PATTERN.finditer(cleaned):
        exponent = int(match.group(2).replace("−", "-"))
        values.append(float(match.group(1)) * (10.0 ** exponent))
    cleaned = SCI_PATTERN.sub(" ", cleaned)
    values.extend(float(token) for token in NUMBER_PATTERN.findall(cleaned))
    return values


def number_is_present(value, paper_numbers, absolute_tolerance=1e-9):
    expected = float(value)
    return any(math.isclose(actual, expected, rel_tol=1e-9, abs_tol=absolute_tolerance) for actual in paper_numbers)


def compact_text(value):
    return re.sub(r"\s+", "", str(value or ""))


def validate(payload, root):
    from modeling_checks import aggregate, resolve_source, source_path
    from paper_artifacts import active_tex
    results=[]
    def add(name, status, error=None, details=None):
        results.append(dict(id=name,status=status,checks=[name] if status in ('PASS','FAIL') else [],errors=[error] if error else [],details=details))
    text=payload.get('paperText')
    if text is None and payload.get('paper'):
        try:
            import fitz
            with fitz.open(source_path(root,payload['paper'])) as pdf: text='\n'.join(p.get_text() for p in pdf)
        except Exception as exc: add('paper_read','UNKNOWN',str(exc))
    nums=numbers_in_text(text or '')
    graph=None
    try:
        main=payload.get('texMain','论文/论文.tex')
        if source_path(root,main).is_file(): graph=active_tex(root,main)
    except Exception:
        graph=None
    source_text=graph.get('text','') if graph else ''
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
            tol=item.get('absoluteTolerance',0.000050001)
            if not math.isclose(float(actual),float(item['value']),rel_tol=0,abs_tol=tol):add(name,'FAIL','source_value_mismatch',{'actual':actual,'declared':item['value']})
            elif text is None:add(name,'UNKNOWN','paper_text_missing')
            else:
                present=number_is_present(item['value'],nums,tol)
                add(name,'PASS' if present else 'FAIL','result_mismatch' if not present else None)
        except FileNotFoundError as exc:add(name,'FAIL',str(exc))
        except Exception as exc:add(name,'UNKNOWN',str(exc))
    for item in payload.get('figures',[]):
        name='figure:'+str(item.get('path',''))
        try:
            if not source_path(root,item['path']).is_file():add(name,'FAIL','figure_missing')
            elif text is None:add(name,'UNKNOWN','paper_text_missing')
            else:
                caption_ok=(not item.get('captionToken') or
                            compact_text(item['captionToken']) in compact_text(source_text or text))
                label_ok=(not item.get('labelToken') or
                          item['labelToken'] in graph.get('labels',[]) if graph else item['labelToken'] in text)
                add(name,'PASS' if caption_ok and label_ok else 'FAIL','figure_reference_missing' if not caption_ok or not label_ok else None)
        except Exception as exc:add(name,'UNKNOWN',str(exc))
    visible_text=compact_text(text or '')
    for section in payload.get('requiredSections',[]):add('section:'+section,'UNKNOWN' if text is None else 'PASS' if compact_text(section) in visible_text else 'FAIL','section_missing' if text is not None and compact_text(section) not in visible_text else None)
    for item in payload.get('excelShapes',[]):
        try:
            actual=resolve_source(root,item);add('shape:'+item['source'],'PASS' if actual==item['expected'] else 'FAIL','excel_shape_mismatch' if actual!=item['expected'] else None,actual)
        except Exception as exc:add('shape','UNKNOWN',str(exc))
    if payload.get('problemDirs') or payload.get('paperProblemRefs'):
        add('problem_links','PASS' if sorted(payload.get('problemDirs',[]))==sorted(payload.get('paperProblemRefs',[])) else 'FAIL','problem_link_mismatch' if sorted(payload.get('problemDirs',[]))!=sorted(payload.get('paperProblemRefs',[])) else None)
    for citation in payload.get('citations',[]):add('citation:'+str(citation),'UNKNOWN' if text is None else 'PASS' if str(citation) in text else 'FAIL')
    for item in payload.get('checks',[]):add(str(item.get('id','unsupported')),'UNKNOWN','unsupported_check; use typed fields')
    from paper_artifacts import review
    results.extend(review(Path(root).resolve(),payload))
    out=aggregate(results,['no_checks'] if not results else []);out['schemaVersion']='modeling-v3.paper-report.1';out['checks']=[r['id'] for r in results if r['checks']];out['errors']+=sorted(set(e for r in results for e in r['errors']));out['unverified']=[r['id'] for r in results if r['status'] in ('UNKNOWN','REVIEW_REQUIRED')];out['scope']='deterministic_consistency_only; textual number presence does not prove scientific argument'
    if graph and not graph['missingIncludes'] and source_path(root,main)==source_path(root,'论文/论文.tex'):
        out['texSourceBytes']=sum(Path(f).stat().st_size for f in graph['files'] if Path(f).suffix.lower()=='.tex')
    # Hand the extracted body back so downstream audits (paper quality / claim
    # strength) scan the real text instead of silently finding nothing.
    if text:
        import hashlib
        out['paperTextSha256']=hashlib.sha256(text.encode('utf8')).hexdigest()
        out['paperText']=text[:400000]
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
