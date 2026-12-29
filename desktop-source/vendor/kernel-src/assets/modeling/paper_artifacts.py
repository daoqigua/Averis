"""Deterministic paper locators and active LaTeX resource graph."""
import re,ast,json
from pathlib import Path

def logical_range(ws, header_rows=1):
    last=0;columns=0;data_rows=0
    for i,row in enumerate(ws.iter_rows(values_only=True),1):
        nonempty=[j for j,v in enumerate(row,1) if v is not None and str(v).strip()]
        if nonempty:
            last=i;columns=max(columns,max(nonempty))
            if i>header_rows:data_rows+=1
    return {'dataRows':data_rows,'columns':columns,'lastRow':last,'headerRows':header_rows,'physicalRows':ws.max_row}

def active_tex(root,main):
    root=Path(root).resolve();visited=set();files_in_order=[];texts=[];figures=set();missing=[]
    def walk(file):
        file=file.resolve();file.relative_to(root)
        if file in visited:return
        visited.add(file)
        files_in_order.append(str(file))
        if not file.exists():missing.append(str(file));return
        text=re.sub(r'(?<!\\)%[^\n]*','',file.read_text(encoding='utf-8-sig'));texts.append(text)
        for name in re.findall(r'\\(?:input|include)\{([^}]+)\}',text):
            p=file.parent/name
            if not p.suffix:p=p.with_suffix('.tex')
            walk(p)
        for name in re.findall(r'\\includegraphics(?:\[[^]]*\])?\{([^}]+)\}',text):
            p=(file.parent/name).resolve()
            if not p.suffix:p=p.with_suffix('.png')
            try: p.relative_to(root);figures.add(str(p))
            except ValueError: missing.append(str(p))
    walk(root/main)
    text='\n'.join(texts);labels=set(re.findall(r'\\label\{([^}]+)\}',text));refs=set(re.findall(r'\\(?:ref|eqref|autoref)\{([^}]+)\}',text))
    return {
        'text':text,
        'figures':sorted(figures),
        'missingIncludes':missing,
        'missingLabels':sorted(refs-labels),
        'labels':sorted(labels),
        'files':sorted(map(str,visited)),
        'filesInOrder':files_in_order,
    }

def review(root,payload):
    from modeling_checks import source_path,resolve_source
    out=[]
    def add(id,status,details):out.append(dict(id=id,status=status,checks=[id] if status in ('PASS','FAIL') else [],errors=[] if status=='PASS' else [id],details=details))
    main=payload.get('texMain','论文/论文.tex')
    if not source_path(root,main).exists():return out
    graph=active_tex(root,main);add('active_tex_includes','FAIL' if graph['missingIncludes'] else 'PASS',graph['missingIncludes']);add('cross_references','FAIL' if graph['missingLabels'] else 'PASS',graph['missingLabels'])
    for p in graph['figures']:add('included_figure:'+str(Path(p).relative_to(root)),'PASS' if Path(p).is_file() else 'FAIL',p)
    # Unused analysis figures are review items, never silently inserted into the paper.
    for p in Path(root).glob('求解/**/图片/*.png'):
        if str(p.resolve()) not in graph['figures']:add('unused_figure:'+str(p.relative_to(root)),'REVIEW_REQUIRED','generated but absent from active LaTeX graph')
    for binding in payload.get('bindings',[]):
        try:
            value=float(resolve_source(root,binding));symbol=binding['macro'];m=re.search(r'\\(?:newcommand|renewcommand)\{\\'+re.escape(symbol)+r'\}\{([^}]+)\}',graph['text'])
            if not m:add('binding:'+symbol,'FAIL','macro absent from active paper')
            else:add('binding:'+symbol,'PASS' if abs(float(m[1])-value)<=binding.get('absoluteTolerance',1e-6) else 'FAIL',{'sourceValue':value,'paperValue':m[1]})
        except Exception as exc:add('binding','UNKNOWN',str(exc))
    for p in payload.get('parameterBindings',[]):
        try:
            tree=ast.parse(source_path(root,p['code']).read_text(encoding='utf-8-sig'));found={}
            for node in ast.walk(tree):
                if isinstance(node,ast.Assign) and isinstance(node.value,ast.Constant):
                    for target in node.targets:
                        if isinstance(target,ast.Name):found[target.id]=node.value.value
            value=float(found[p['name']]);m=re.search(p['paperPattern'],graph['text'])
            add('parameter:'+p['name'],'UNKNOWN' if not m else 'PASS' if abs(float(m[1])-value)<=p.get('absoluteTolerance',1e-9) else 'FAIL',{'codeValue':value,'paperValue':m[1] if m else None})
        except Exception as exc:add('parameter','UNKNOWN',str(exc))
    bibs=re.findall(r'\\bibitem\{([^}]+)\}([^\n]*(?:\n(?!\s*\\bibitem)[^\n]+)*)',graph['text'])
    for key,entry in bibs:
        add('reference:'+key,'REVIEW_REQUIRED',{'metadataPresent':bool(re.search(r'\b(?:19|20)\d{2}\b',entry)),'doi':re.findall(r'10\.\d{4,9}/[^\s{}]+',entry),'reason':'bibliographic identity not independently verified; no network lookup performed'})
    return out

def emit_bindings(root, bindings, output):
    """Write a NEW include fragment; never edit an existing paper or overwrite it."""
    import math
    from modeling_checks import resolve_source,source_path
    lines=['% Generated from numerical artifacts; include explicitly in paper.'];records=[];seen=set()
    for b in bindings:
        symbol=b['macro']
        if not re.fullmatch('[A-Za-z]+',symbol) or symbol in seen:raise ValueError('invalid_or_duplicate_macro')
        seen.add(symbol);value=float(resolve_source(root,b))
        if not math.isfinite(value):raise ValueError('nonfinite_binding')
        lines.append('\\newcommand{\\'+symbol+'}{'+format(value,'.12g')+'}')
        records.append(dict(b,value=value))
    p=source_path(root,output);p.parent.mkdir(parents=True,exist_ok=True)
    with p.open('x',encoding='utf8') as f:f.write('\n'.join(lines)+'\n')
    return records
