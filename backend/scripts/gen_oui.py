"""Convert oui.tsv to oui_data.py"""
import os

tsv_path = os.path.join(os.path.dirname(__file__), '..', '..', 'scanner', 'oui', 'oui.tsv')
out_path = os.path.join(os.path.dirname(__file__), 'oui_data.py')

entries = {}
with open(tsv_path, 'r', encoding='utf-8', errors='replace') as f:
    for line in f:
        line = line.strip()
        if not line or '\t' not in line:
            continue
        parts = line.split('\t')
        prefix = parts[0].strip().replace('-', '').replace(':', '').upper()[:6]
        vendor = parts[1].strip()
        if len(prefix) == 6 and all(c in '0123456789ABCDEF' for c in prefix) and vendor:
            entries[prefix] = vendor.replace("'", "`").replace('"', '`')

with open(out_path, 'w', encoding='utf-8') as f:
    f.write('# Auto-generated from scanner/oui/oui.tsv\n')
    f.write('OUI_MAP = {\n')
    for prefix, vendor in sorted(entries.items()):
        f.write(f"    '{prefix}': '{vendor}',\n")
    f.write('}\n')

size_mb = os.path.getsize(out_path) / (1024 * 1024)
print(f'Generated oui_data.py: {size_mb:.1f} MB, {len(entries)} entries')
