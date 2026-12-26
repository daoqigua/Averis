"""Read-only migration of Modex project records and local chart indexes."""
import argparse
import json
import re
import sqlite3
from pathlib import Path
from urllib.parse import urlsplit


TABLES = {
    'workflows': 'id template title status current_step created_at updated_at',
    'workflow_steps': 'id workflow_id skill_name display_name step_order status output_files started_at completed_at',
    'workflow_logs': 'id workflow_id step_name level message created_at',
    'checkpoints': 'id workflow_id step_name checkpoint_type status created_at resolved_at',
    'chat_sessions': 'id workflow_id created_at last_active_at',
    'chat_messages': 'id session_id role content created_at',
    'chat_run_events': 'event_id workflow_id message_id sequence kind state title started_at completed_at',
    'chat_context_events': 'id session_id workflow_id source_message_id event_type created_at',
    'chat_stage_receipts': 'workflow_id skill_name accepted_at',
    'conversation_drafts': 'workflow_id status card_version created_at updated_at',
    'project_versions': 'id workflow_id seq kind label status created_at',
    'project_events': 'id workflow_id kind text created_at',
}
SENSITIVE = re.compile(r'(?i)\b(?:sk-[\w-]{12,}|Bearer\s+[\w.\-+/=]+|modex-dpapi-v1:[\w+/=]+|(?:api[_ -]?key|password|access[_ -]?token|secret)\s*[:=]\s*["\']?[^\s",;\']+)')
SAFE_PART = re.compile(r'[a-zA-Z0-9._-]+\Z')


def project_archive(db):
    result = {}
    with sqlite3.connect(db.resolve().as_uri() + '?mode=ro', uri=True) as conn:
        conn.row_factory = sqlite3.Row
        conn.execute('PRAGMA query_only=ON')
        conn.execute('BEGIN')
        existing = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if not {'workflows', 'workflow_steps'} <= existing:
            raise ValueError('不是可识别的 Modex 项目数据库。')
        for table, columns in TABLES.items():
            if table not in existing:
                continue
            actual = {r[1] for r in conn.execute(f'PRAGMA table_info({table})')}
            fields = [field for field in columns.split() if field in actual]
            if fields:
                result[table] = [
                    {key: SENSITIVE.sub('[已脱敏]', val) if isinstance(val, str) else val
                     for key, val in dict(row).items()}
                    for row in conn.execute(f'SELECT {", ".join(fields)} FROM {table}')
                ]
    return {'format': 'averis.modex-project-archive/v1', 'tables': result}


def chart_index(root):
    def load(folder):
        return json.loads((root / folder / 'index.json').read_text(encoding='utf-8-sig'))

    def image(folder, rel):
        parts = str(rel).split('/')
        if any(not SAFE_PART.fullmatch(part) or part in {'.', '..'} for part in parts):
            return None
        file = root / folder / Path(*parts)
        return '/'.join([folder, *parts]) if file.is_file() and file.suffix in {'.png', '.webp', '.jpg'} else None

    figure = load('figure_gallery')
    categories = {item['id']: item['name'] for item in figure['categories']}
    catalog = []
    for item in load('recipe_gallery')['items']:
        ident = item['recipe'].replace(' #', '-')
        catalog.append(dict(id=ident, kind='data', title=item['name'], group=item.get('fit'),
                            subtitle=item.get('en'), description=item.get('when'), inputs=item.get('needs'),
                            images={'缩略图': image('recipe_gallery', f'thumb/{ident}.webp')}))
    for item in figure['templates']:
        catalog.append(dict(id=item['id'], kind='structure', title=item['name'],
                            group=categories.get(item['category'], item['category']), description=item.get('use'),
                            tags=item.get('keywords', []), images={name: image('figure_gallery', files.get('thumb'))
                                                                 for name, files in item['files'].items()}))
    for item in load('ref_gallery')['items']:
        ident = item['id']
        paper = item.get('paper', '')
        url = urlsplit(paper)
        catalog.append(dict(id=ident, kind='paper', title=item['title'], group=item.get('fit'),
                            authors=item.get('authors', []), venue=item.get('venue'), year=item.get('year'),
                            paper=paper if url.scheme == 'https' and url.hostname and not url.username else None,
                            images={'论文原图预览': image('ref_gallery', f'view/{ident}.webp') or
                                    image('ref_gallery', f'thumb/{ident}.webp')}))
    return {'format': 'averis.chart-index/v1', 'items': catalog}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--db', type=Path)
    parser.add_argument('--assets', type=Path)
    parser.add_argument('--out', required=True, type=Path)
    args = parser.parse_args()
    if not (args.db or args.assets):
        parser.error('至少提供 --db 或 --assets。')
    outputs = {}
    if args.db:
        outputs['modex-projects.json'] = project_archive(args.db)
    if args.assets:
        outputs['chart-index.json'] = chart_index(args.assets)
    args.out.mkdir(parents=True, exist_ok=True)
    for name, data in outputs.items():
        with (args.out / name).open('x', encoding='utf-8') as file:
            json.dump(data, file, ensure_ascii=False, separators=(',', ':'))
            file.write('\n')
        print(f'{name}: ' + (str(len(data['items'])) if 'items' in data else
                              ', '.join(f'{key}={len(rows)}' for key, rows in data['tables'].items())))


if __name__ == '__main__':
    main()
