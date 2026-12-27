"""Read the same LaTeX body for Word text and figure numbering."""
import os
import re


def without_comments(text):
    # Consume escaped pairs first so that \% stays literal and \\% starts a comment.
    return re.sub(r'\\.|%[^\n]*', lambda m: '' if m[0].startswith('%') else m[0], text)


def document_body(main_tex, paper):
    root = os.path.realpath(paper)

    def expand(text, stack=()):
        def include(match):
            name = (match.group(1) or match.group(2)).strip()
            filename = os.path.realpath(os.path.join(root, name if name.endswith('.tex') else name + '.tex'))
            if os.path.commonpath([root, filename]) != root:
                raise ValueError('章节超出论文目录: ' + name)
            if filename in stack:
                raise ValueError('章节循环引用，请检查文件 ' + os.path.relpath(filename, root))
            if not os.path.isfile(filename):
                raise FileNotFoundError('找不到论文章节，请检查文件 ' + os.path.relpath(filename, root))
            with open(filename, encoding='utf-8') as source:
                return expand(without_comments(source.read()), stack + (filename,))

        return re.sub(r'\\(?:(?:input|include)\s*\{([^}]+)\}|input\s+([^\s{}\\]+))', include, text)

    body = re.search(r'\\begin\{document\}(.*?)\\end\{document\}', without_comments(main_tex), re.S)
    if not body:
        raise ValueError('主稿缺少完整的 document 环境')
    return expand(body.group(1))
