"""Expand LaTeX inputs in the same order for the Word body and its figures."""
import os
import re


def document_body(main_tex, paper):
    def expand(text, stack=()):
        def include(match):
            name = match.group(1).strip()
            filename = os.path.realpath(os.path.join(paper, name if name.endswith('.tex') else name + '.tex'))
            if filename in stack:
                return ''
            if not os.path.isfile(filename):
                print(f'WARN: missing chapter {filename}, skipped')
                return ''
            with open(filename, encoding='utf-8') as source:
                return expand(source.read(), stack + (filename,))

        return re.sub(r'\\input\s*\{([^}]+)\}', include, text)

    body = re.search(r'\\begin\{document\}(.*?)\\end\{document\}', main_tex, re.S)
    if body and body.group(1).strip():
        return expand(body.group(1))
    return expand('\n\n'.join(re.findall(r'\\input\s*\{[^}]+\}', main_tex)))
