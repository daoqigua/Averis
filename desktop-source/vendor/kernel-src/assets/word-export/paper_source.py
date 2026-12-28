"""Read the same LaTeX body for Word text and figure numbering."""
import os
import re


# Protect literal examples before interpreting comments, document delimiters
# and chapter commands. Keep escaped characters together, including \\ and \%.
_TOKENS = re.compile(
    r'\\begin\{(?P<env>verbatim\*?|Verbatim|lstlisting|minted)\}.*?\\end\{(?P=env)\}'
    r'|\\verb\*?(?P<sep>[^a-zA-Z\s])[^\r\n]*?(?P=sep)|\\.|%[^\n]*', re.S)
_LITERAL = re.compile(r'\x00(\d+)\x00')


def restore_literals(text, literals):
    return _LITERAL.sub(lambda m: literals[int(m[1])], text)


def document_body(main_tex, paper, literals=None):
    root = os.path.realpath(paper)
    codes = [] if literals is None else literals

    def token(m):
        if m.group('env') or m.group('sep'):
            codes.append(m[0])
            return '\x00%d\x00' % (len(codes) - 1)
        return '' if m[0].startswith('%') else m[0]

    def prepare(text):
        if '\x00' in text:
            raise ValueError('论文中含有无效空字符')
        return _TOKENS.sub(token, text)

    main = prepare(main_tex)
    body = re.search(r'\\begin\{document\}(.*?)\\end\{document\}', main, re.S)
    if not body:
        raise ValueError('主稿缺少完整的 document 环境')
    only = re.findall(r'\\includeonly\s*\{([^}]*)\}', main[:body.start()])
    selected = {os.path.normpath(n.strip().removesuffix('.tex')) for n in only[-1].split(',')} if only else None

    def expand(text, stack=()):
        def include(match):
            name = (match.group(1) or match.group(2)).strip()
            if selected is not None and match[0].startswith(r'\include') and os.path.normpath(name.removesuffix('.tex')) not in selected:
                return ''
            filename = os.path.realpath(os.path.join(root, name if name.endswith('.tex') else name + '.tex'))
            if os.path.commonpath([root, filename]) != root:
                raise ValueError('章节超出论文目录: ' + name)
            if filename in stack:
                raise ValueError('章节循环引用，请检查文件 ' + os.path.relpath(filename, root))
            if not os.path.isfile(filename):
                raise FileNotFoundError('找不到论文章节，请检查文件 ' + os.path.relpath(filename, root))
            with open(filename, encoding='utf-8') as source:
                return expand(prepare(source.read()), stack + (filename,))

        return re.sub(r'\\(?:(?:input|include)\s*\{([^}]+)\}|input\s+([^\s{}\\]+))', include, text)

    text = expand(body.group(1))
    return restore_literals(text, codes) if literals is None else text
