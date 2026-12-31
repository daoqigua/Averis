"""Read the same LaTeX body for Word text and figure numbering."""
import os
import re


# Protect literal examples before interpreting comments, document delimiters
# and chapter commands. Keep escaped characters together, including \\ and \%.
_TOKENS = re.compile(
    r'\\begin(?:\s|%[^\n]*\n)*\{(?P<env>verbatim\*?|Verbatim|lstlisting|minted|comment)\}.*?\\end\s*\{(?P=env)\}'
    r'|\\verb(?![a-zA-Z])\*?\s*(?P<sep>\S)[^\r\n]*?(?P=sep)'
    r'|\\end(?:\s|%[^\n]*\n)*\{document\}|\\input(?=[%"])'
    r'|\\(?:iftrue|iffalse|else|fi|endinput)(?![a-zA-Z@])|\\.|%[^\n]*(?:\n[ \t]*)?', re.S)
_LITERAL = re.compile(r'\x00(\d+)\x00')


def restore_literals(text, literals):
    return _LITERAL.sub(lambda m: literals[int(m[1])], text)


def document_body(main_tex, paper, literals=None):
    root = os.path.realpath(paper)
    codes = [] if literals is None else literals

    def prepare(text):
        if '\x00' in text:
            raise ValueError('论文中含有无效空字符')
        parts, branches = [], []
        start, end = 0, len(text)
        for m in _TOKENS.finditer(text):
            if m.start() >= end:
                break
            active = all(branches)
            if active:
                parts.append(text[start:m.start()])
            start = m.end()
            token = m[0]
            if token in (r'\iftrue', r'\iffalse'):
                branches.append(token == r'\iftrue')
            elif branches and token == r'\else':
                branches[-1] = not branches[-1]
            elif branches and token == r'\fi':
                branches.pop()
            elif not active or token.startswith('%'):
                continue
            elif token.startswith(r'\end') and token != r'\endinput':
                return ''.join(parts) + r'\end{document}'
            elif token == r'\input':
                # Keep a filename boundary when a quote or a removed comment follows the command.
                parts.append(token + ' ')
            elif token == r'\endinput':
                # Finish this line, then return to the including file.
                newline = text.find('\n', start)
                if newline >= 0:
                    end = newline + 1
            elif m.group('env') == 'comment':
                continue
            elif m.group('env') or m.group('sep'):
                # Pandoc needs the delimiters adjacent to the command.
                if m.group('sep'):
                    value = token[m.end('sep') - m.start():-1]
                    sep = m['sep']
                    if sep.isalpha():
                        sep = next((c for c in '|!+/:;@#?~^' if c not in value), sep)
                    token = (r'\verb*' if token.startswith(r'\verb*') else r'\verb') + sep + value + sep
                elif m['env'] == 'verbatim*':
                    # Pandoc drops the starred environment. Keep the example as a literal block.
                    token = r'\begin{verbatim}' + text[m.end('env') + 1:start].rsplit(r'\end', 1)[0] + r'\end{verbatim}'
                else:
                    token = r'\begin' + token[m.start('env') - m.start() - 1:]
                    token = re.sub(r'\\end\s+(?=\{[^{}]+\}$)', r'\\end', token)
                parts.append('\x00%d\x00' % len(codes))
                codes.append(token)
            else:
                parts.append(token)
        if branches:
            raise ValueError('请检查论文中的条件分支是否完整')
        return ''.join(parts) + text[start:end]

    main = prepare(main_tex)
    body = re.search(r'\\begin\s*\{document\}', main)
    if not body:
        raise ValueError('主稿缺少完整的 document 环境')
    only = re.findall(r'\\includeonly\s*\{([^}]*)\}', main[:body.start()])
    # LaTeX compares chapter names before filesystem resolution, including ./ prefixes.
    selected = {n.strip().removesuffix('.tex') for n in only[-1].split(',')} if only else None

    ended = False
    commands = re.compile(r'\\\\|\\end\{document\}|\\(?:(?:input|include)\s*\{([^}]+)\}|input\s+("[^"\n]+"|[^\s{}\\"]+))')

    def expand(text, stack=()):
        nonlocal ended
        def include(match):
            if match[0] == r'\\':
                return match[0]  # A line break consumes both backslashes.
            name = (match.group(1) or match.group(2)).strip()
            if match[0].startswith(r'\input') and name.startswith('"') and name.endswith('"'):
                name = name[1:-1]
            if selected is not None and match[0].startswith(r'\include') and name.removesuffix('.tex') not in selected:
                return ''
            filename = os.path.realpath(os.path.join(root, name))
            if not name.endswith('.tex') and not os.path.isfile(filename):
                filename = os.path.realpath(os.path.join(root, name + '.tex'))
            if os.path.commonpath([root, filename]) != root:
                raise ValueError('章节超出论文目录: ' + name)
            if filename in stack:
                raise ValueError('章节循环引用，请检查文件 ' + os.path.relpath(filename, root))
            if not os.path.isfile(filename):
                raise FileNotFoundError('找不到论文章节，请检查文件 ' + os.path.relpath(filename, root))
            with open(filename, encoding='utf-8') as source:
                return expand(prepare(source.read()), stack + (filename,))

        parts, start = [], 0
        for match in commands.finditer(text):
            parts.append(text[start:match.start()])
            if match[0] == r'\end{document}':
                ended = True
            else:
                parts.append(include(match))
            if ended:
                return ''.join(parts)
            start = match.end()
        return ''.join(parts) + text[start:]

    text = expand(main[body.end():])
    if not ended:
        raise ValueError('主稿缺少完整的 document 环境')
    return restore_literals(text, codes) if literals is None else text
