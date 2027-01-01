"""Deterministic paper locators and active LaTeX resource graph."""
import re,ast,json,filecmp
from pathlib import Path

def logical_range(ws, header_rows=1):
    last=0;columns=0;data_rows=0
    for i,row in enumerate(ws.iter_rows(values_only=True),1):
        nonempty=[j for j,v in enumerate(row,1) if v is not None and str(v).strip()]
        if nonempty:
            last=i;columns=max(columns,max(nonempty))
            if i>header_rows:data_rows+=1
    return {'dataRows':data_rows,'columns':columns,'lastRow':last,'headerRows':header_rows,'physicalRows':ws.max_row}

_TOKENS = re.compile(
    r'\\begin(?:\s|%[^\n]*\n)*\{(?P<env>verbatim\*?|Verbatim|lstlisting|minted|comment)\}.*?\\end\s*\{(?P=env)\}'
    r'|\\verb(?![a-zA-Z])\*?\s*(?P<sep>\S)[^\r\n]*?(?P=sep)'
    r'|\\end(?:\s|%[^\n]*\n)*\{document\}|\\input(?=[%"])'
    r'|\\(?:iftrue|iffalse|else|fi|endinput)(?![a-zA-Z@])|\\.|%[^\n]*(?:\n[ \t]*)?', re.S)
_BOX = r'(?:\{[^}]+\}|\\[a-zA-Z@]+)'
_REFERENCES = re.compile(
    r'\\\\'
    r'|\\(?:documentclass|usepackage)\s*\[(?P<options>[^]]*)\]\s*\{(?P<package>[^}]+)\}'
    r'|\\graphicspath\s*\{(?P<paths>(?:\s*\{[^{}]*\})*\s*)\}'
    r'|\\setkeys\s*\{Gin\}\s*\{(?P<gin>[^}]*)\}'
    r'|(?P<hidden>\\[hv]?phantom)\s*\{'
    r'|\\(?:sbox|savebox)\s*(?P<save>' + _BOX + r')\s*(?:\[[^]]*\]\s*){0,2}\{'
    r'|\\begin\s*\{lrbox\}\s*(?P<lrbox>' + _BOX + r')|\\setbox\s*(?P<set>\d+)\s*=?\s*\\[hv]box\s*\{'
    r'|\\usebox\s*(?P<use>' + _BOX + r')|\\(?:box|copy)\s*(?P<show>\d+)'
    r'|\\[{}]|(?P<open>\{|\\begingroup\b|\\begin\s*\{[^}]+\})|(?P<close>\}|\\endgroup\b|\\end\s*\{[^}]+\})'
    r'|\\includegraphics\*?\s*(?P<args>(?:\[[^]]*\]\s*){0,2})\{(?P<figure>[^}]+)\}')


def draft_mode(options, default):
    for option in options.split(','):
        option = option.strip().replace(' ', '').lower()
        if option in ('draft', 'draft=true', 'final=false'):
            default = True
        elif option in ('final', 'final=true', 'draft=false'):
            default = False
    return default


def group_end(text, start):
    depth = 1
    for token in re.finditer(r'\\.|[{}]', text[start:]):
        if token[0] == '{':
            depth += 1
        elif token[0] == '}':
            depth -= 1
            if not depth:
                return start + token.end()
    return len(text)


def active_source(text, literal=None):
    """Keep active TeX and defer branch errors until included chapters have been visited."""
    parts, branches = [], []
    start, end = 0, len(text)
    for match in _TOKENS.finditer(text):
        if match.start() >= end:
            break
        active = all(branches)
        if active:
            parts.append(text[start:match.start()])
        start = match.end()
        token = match[0]
        if token in (r'\iftrue', r'\iffalse'):
            branches.append(token == r'\iftrue')
        elif branches and token == r'\else':
            branches[-1] = not branches[-1]
        elif branches and token == r'\fi':
            branches.pop()
        elif active and token.startswith(r'\end') and token != r'\endinput':
            return ''.join(parts) + r'\end{document}', False
        elif active and token == r'\input':
            parts.append(token + ' ')
        elif active and token == r'\endinput':
            newline = text.find('\n', start)
            if newline >= 0:
                end = newline + 1
        elif active and not token.startswith('%') and match['env'] != 'comment':
            if match['env'] or match['sep']:
                if literal:
                    parts.append(literal(match))
            else:
                parts.append(token)
    if all(branches):
        parts.append(text[start:end])
    return ''.join(parts), bool(branches)


def graphics_paths(folder, paths):
    return [folder / entry.strip().strip('"') for entry in re.findall(r'\{([^{}]*)\}', paths)]


def figure_path(folder, graphics_dirs, name, root=None):
    suffixes = [''] if Path(name).suffix.lower() in {'.png', '.pdf', '.jpg', '.jpeg', '.svg'} else [
        '', '.pdf', '.png', '.jpg', '.jpeg', '.svg', '.PNG', '.JPG', '.JPEG']
    for suffix in suffixes:
        for directory in [folder, *graphics_dirs]:
            candidate = (directory / (name + suffix)).resolve()
            if (root is None or candidate.is_relative_to(root)) and candidate.is_file():
                return candidate
    return (folder / name).resolve()


_CHAPTERS = re.compile(
    r'\\\\|\\end\{document\}|\\(?:input|include)\s*\{([^}]+)\}|\\input\s+("[^"\n]+"|[^\s{}\\"]+)')


def expand_chapters(main_tex, folder, *, root=None, literal=None):
    """Expand static inputs in source order. An audit collects missing files, a Word export stops."""
    strict = root is None
    boundary = folder if strict else root
    files, missing = set(), []
    selected, ended = None, False

    def prepare(text):
        if '\x00' in text:
            raise ValueError('论文中含有无效空字符')
        return active_source(text, literal)

    def expand(text, unfinished, stack=()):
        nonlocal ended
        parts, start = [], 0
        for match in _CHAPTERS.finditer(text):
            if match[0] == r'\\':
                continue
            parts.append(text[start:match.start()])
            start = match.end()
            if match[0] == r'\end{document}':
                ended = True
                break
            name = (match[1] or match[2]).strip()
            if match[0].startswith(r'\input') and name.startswith('"') and name.endswith('"'):
                name = name[1:-1]
            if selected is not None and match[0].startswith(r'\include') and name.removesuffix('.tex') not in selected:
                continue
            file = (folder / name).resolve()
            if not name.endswith('.tex') and not file.is_file():
                file = (folder / (name + '.tex')).resolve()
            if not file.is_relative_to(boundary):
                raise ValueError('章节超出论文目录: ' + name)
            if file in stack:
                raise ValueError('章节循环引用，请检查文件 ' + str(file.relative_to(boundary)))
            if not file.is_file():
                if strict:
                    raise FileNotFoundError('找不到论文章节，请检查文件 ' + str(file.relative_to(folder)))
                missing.append(str(file))
                continue
            files.add(file)
            parts.append(expand(*prepare(file.read_text(encoding='utf-8-sig')), stack + (file,)))
            if ended:
                break
        if not ended:
            if unfinished:
                raise ValueError('请检查论文中的条件分支是否完整')
            parts.append(text[start:])
        return ''.join(parts)

    main, unfinished = prepare(main_tex)
    begin = re.search(r'\\begin\s*\{document\}', main)
    if not begin and strict:
        raise ValueError('主稿缺少完整的 document 环境')
    preamble = expand(main[:begin.start()], False) if begin else ''
    # LaTeX compares include names before resolving them, including ./ prefixes.
    only = re.findall(r'\\includeonly\s*\{([^}]*)\}', preamble)
    if only:
        selected = {n.strip().removesuffix('.tex') for n in only[-1].split(',')}
    body = expand(main[begin.end():] if begin else main, unfinished)
    if not ended and strict:
        raise ValueError('主稿缺少完整的 document 环境')
    return preamble, body, files, missing


def resolve_graphics(preamble, body, folder, root=None):
    """Resolve a stored box once, then emit its contents in each place it is used."""
    word = root is None
    groups, boxes, directories = [], {}, []
    draft = demo = False

    def render(text):
        nonlocal boxes, directories, draft, demo
        output = []
        start = 0
        for match in _REFERENCES.finditer(text):
            if match.start() < start:
                continue
            if word:
                output.append(text[start:match.start()])
            start = match.end()
            token = match[0]
            if match['hidden']:
                start = group_end(text, start)
                continue
            store = match['save'] or match['lrbox'] or match['set']
            if store or match['open']:
                groups.append((draft, directories, boxes.copy(), store, output))
                if store:
                    output = []
                    continue
            elif match['close'] and groups:
                draft, directories, boxes, store, outer = groups.pop()
                if store:
                    boxes[store.strip('{} \t\n')] = output
                    output = outer
                    continue
            elif match['paths'] is not None:
                directories = graphics_paths(folder, match['paths'])
                continue
            elif match['gin'] is not None:
                draft = draft_mode(match['gin'], draft)
            elif match['options'] is not None:
                if token.startswith(r'\documentclass') or re.search(r'\b(?:graphics|graphicx)\b', match['package']):
                    demo = demo or any(opt.strip() == 'demo' for opt in match['options'].split(','))
                    draft = draft_mode(match['options'], draft)
            elif match['use'] or match['show']:
                contents = boxes.get((match['use'] or match['show']).strip('{} \t\n'))
                if contents is not None:
                    output.extend(contents)
                    # \box consumes the register even within another group. \copy leaves it intact.
                    if token.startswith(r'\box'):
                        contents.clear()
                continue
            elif match['figure']:
                if not word and (demo or draft_mode(match['args'].strip(' []\n\t'), draft)):
                    continue
                name = match['figure'].strip().strip('"\'')
                source = figure_path(folder, directories, name, root)
                output.append(r'\includegraphics{' + source.as_posix() + '}' if word else source)
                continue
            if word:
                output.append(token)
        if word:
            output.append(text[start:])
        return output

    render(preamble)
    result = render(body)
    return ''.join(result) if word else set(result)


def active_tex(root, main):
    root = Path(root).resolve()
    main = (root / main).resolve()
    main.relative_to(root)
    preamble, body, files, missing = expand_chapters(main.read_text(encoding='utf-8-sig'), main.parent, root=root)
    files.add(main)
    figures = resolve_graphics(preamble, body, main.parent, root)
    for file in figures:
        if not file.is_relative_to(root):
            missing.append(str(file))
    text = preamble + '\n' + body
    labels = set(re.findall(r'\\label\{([^}]+)\}', text))
    refs = set(re.findall(r'\\(?:ref|eqref|autoref)\{([^}]+)\}', text))
    return {'text': text, 'figures': sorted(str(p) for p in figures if p.is_relative_to(root)), 'missingIncludes': missing,
            'missingLabels': sorted(refs-labels), 'labels': sorted(labels), 'files': sorted(map(str, files))}

def review(root,payload):
    from modeling_checks import source_path,resolve_source
    out=[]
    def add(id,status,details):out.append(dict(id=id,status=status,checks=[id] if status in ('PASS','FAIL') else [],errors=[] if status=='PASS' else [id],details=details))
    main=payload.get('texMain','论文/论文.tex')
    if not source_path(root,main).exists():return out
    graph=active_tex(root,main);add('active_tex_includes','FAIL' if graph['missingIncludes'] else 'PASS',graph['missingIncludes']);add('cross_references','FAIL' if graph['missingLabels'] else 'PASS',graph['missingLabels'])
    for p in graph['figures']:add('included_figure:'+str(Path(p).relative_to(root)),'PASS' if Path(p).is_file() else 'FAIL',p)
    # Unused analysis figures are review items, never silently inserted into the paper.
    included = set(map(Path, graph['figures']))
    for folder in Path(root).glob('求解/**/图片'):
        if not folder.resolve().is_relative_to(root) or not folder.is_dir():
            continue
        used = [f for f in included if f.is_relative_to(folder) and f.is_file()]
        for p in folder.rglob('*.png'):
            actual = p.resolve()
            if actual in included:
                continue
            # An identical copy under this question is already represented in the paper.
            if actual.is_relative_to(folder) and any(filecmp.cmp(actual, f, shallow=False) for f in used):
                continue
            add('unused_figure:'+str(p.relative_to(root)),'REVIEW_REQUIRED','generated but absent from active LaTeX graph')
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
