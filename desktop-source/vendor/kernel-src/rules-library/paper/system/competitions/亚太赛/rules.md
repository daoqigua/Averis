# APMCM 2026 writing and submission rules

## Official format

- Write the solution paper in English. The main body and all charts, labels, captions, and tables must contain no Chinese words.
- Page 1 is the summary page. Page 2 is the contents page. The main content starts after the contents page.
- The body uses the official APMCM class and its `frontmatterstyle` / `mainmatterstyle`. The main header may contain only the team number and `Page X of Y`; do not put school, advisor, or member identities in the header or paper body.
- Keep the summary concise and evidence based. Use the `\tihao{}` and `\baominghao{}` fields only after checking the selected problem and team control number.
- The summary page, contents page, and main text must fit within 25 pages in total for the solution paper body limit. The appendix has no page limit. Do not pad pages with repeated prose, empty figures, or whitespace.
- The appendix must name the software used and include all computer source code needed for testing. Keep the original source code until the final winners list is announced.

## Evidence and references

- Explain the data scope, assumptions, model construction, numerical method, parameters, validation, and limitations with enough detail to reproduce the work.
- Cite every external result or public source. Use square-bracket citations such as `[1]` and list references in citation order.
- Books use `[ID] Author, Title[M], Place of Publication: Press, Year of publication, starting and ending page number.`
- Journal articles use `[ID] Author, Paper title[J], Journal, year, volume, starting and ending page number.`
- Online resources use `[ID] Author, Resource title, website, access date (year, month, day).`

## Submission package

- Select exactly one problem A, B, C, or D. The selected problem number must match the paper content; a mismatch is disqualifying.
- Paper file: `#***.pdf`, where `#` is the selected problem letter and `***` is the team number.
- Signed control sheet: `#***cns.pdf` or `#***cns.jpg`.
- Support materials, when required by the problem: `#***fj.rar` or `#***fj.zip`. Package the program, data created or used (excluding original contest data), results, and other requested materials.
- Submit the paper, signed control sheet, and required support materials together through the registration system. The committee's 2026 specification is the final authority for matters not covered here.

## Averis workflow

1. Read `论文/论文.tex` and every file in its `\input` chain before writing.
2. Replace all placeholders in the abstract, title, team number, problem number, sections, figures, tables, references, and appendix with verified content.
3. Compile `论文.tex` twice with `pdflatex` or `xelatex`, then inspect the PDF for page order, header anonymity, unresolved references, Chinese text, and the 25-page limit.
4. Keep the generated PDF and LaTeX sources together; prepare the control sheet and support archive separately using the names above.
