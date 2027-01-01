"""Read the same LaTeX body for Word text and figure numbering."""
import re
from pathlib import Path


# The desktop exporter copies the manuscript reader beside this script.
if not Path(__file__).with_name('paper_artifacts.py').is_file():
    import sys
    sys.path.insert(0, str(Path(__file__).parent.parent / 'modeling'))
from paper_artifacts import expand_chapters, resolve_graphics

_LITERAL = re.compile(r'\x00(\d+)\x00')


def restore_literals(text, literals):
    return _LITERAL.sub(lambda m: literals[int(m[1])], text)


def document_body(main_tex, paper, literals=None):
    root = Path(paper).resolve()
    codes = [] if literals is None else literals

    def literal(m):
        token = m[0]
        # Pandoc needs the delimiters adjacent to the command.
        if m.group('sep'):
            value = token[m.end('sep') - m.start():-1]
            sep = m['sep']
            if sep.isalpha():
                sep = next((c for c in '|!+/:;@#?~^' if c not in value), sep)
            token = (r'\verb*' if token.startswith(r'\verb*') else r'\verb') + sep + value + sep
        elif m['env'] == 'verbatim*':
            # Pandoc drops the starred environment. Keep the example as a literal block.
            token = r'\begin{verbatim}' + m.string[m.end('env') + 1:m.end()].rsplit(r'\end', 1)[0] + r'\end{verbatim}'
        else:
            token = r'\begin' + token[m.start('env') - m.start() - 1:]
            token = re.sub(r'\\end\s+(?=\{[^{}]+\}$)', r'\\end', token)
        codes.append(token)
        return '\x00%d\x00' % (len(codes) - 1)

    preamble, body, _, _ = expand_chapters(main_tex, root, literal=literal)
    text = resolve_graphics(preamble, body, root)
    return restore_literals(text, codes) if literals is None else text
