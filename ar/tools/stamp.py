"""Ставит отпечатки файлов в адреса: js/files.js (модели) и index.html (three.min.js).

Запускать после любых изменений в models/ и после tools/build-three.sh: телефоны скачают заново только то, что изменилось.
"""
import hashlib
import os
import re

AR = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))


def mark(rel):
    with open(os.path.join(AR, rel), 'rb') as fh:
        return hashlib.sha1(fh.read()).hexdigest()[:8]


def rewrite(rel, text):
    with open(os.path.join(AR, rel), 'w', encoding='utf-8') as fh:
        fh.write(text)


names = sorted(n for n in os.listdir(os.path.join(AR, 'models')) if not n.startswith('.'))
rows = '\n'.join(f"  '{n}': '{mark('models/' + n)}'," for n in names)
rewrite('js/files.js', f"""// Создан tools/stamp.py: отпечатки файлов из models/. Отпечаток в адресе позволяет хранить файл на телефоне, пока он не изменится.
const MARKS = {{
{rows}
}};

const BASE = new URL('../models/', import.meta.url).href;
export const modelUrl = (name) => `${{BASE}}${{name}}?h=${{MARKS[name] || 0}}`;
""")

with open(os.path.join(AR, 'index.html'), encoding='utf-8') as fh:
    page = fh.read()
rewrite('index.html', re.sub(r'(vendor/three/three\.min\.js)(\?h=\w+)?', lambda m: f"{m[1]}?h={mark('vendor/three/three.min.js')}", page))
print(len(names), 'моделей')
