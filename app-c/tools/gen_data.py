#!/usr/bin/env python3
"""kb/ から、C のアプリに入れる収録（src/data_gen.c）を作る。

入れるもの: 名の知れた（fame_tier が major / known）で説明文のあるスポットと、
そのスポットが3か所以上あるエリア。外から取り込んだ文の条件は
src/credits.h（アプリの「設定 → データの出典」）に書いてあります。

    python3 app-c/tools/gen_data.py          # リポジトリの一番上で
"""
import glob
import json
import os
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
KB = os.path.join(ROOT, 'kb')
OUT = os.path.join(ROOT, 'app-c', 'src', 'data_gen.c')

# 気分（ジャンル）のビット。src/engine.h の G_* と同じ並び。
G = {'onsen': 0, 'nature': 1, 'history': 2, 'sea': 3, 'city': 4, 'food': 5, 'art': 6, 'view': 7, 'family': 8}

CAT_GENRES = {
    '寺院': ['history'], '神社': ['history'], '城': ['history', 'view'], '史跡': ['history'],
    '建築': ['history', 'art'], '町並み': ['history', 'city'], '教会': ['history', 'art'],
    '山': ['nature', 'view'], '島': ['nature', 'sea'], '湖': ['nature', 'view'], '渓谷': ['nature'],
    '滝': ['nature'], '国定公園': ['nature'], '国立公園': ['nature', 'view'], '川': ['nature'],
    '自然': ['nature'], '海岸': ['sea', 'nature'], 'ダム': ['nature'], '岬': ['sea', 'view'],
    '峠': ['nature', 'view'], '登山': ['nature'], '高原': ['nature', 'view'],
    '公園': ['nature', 'family'], '庭園': ['history', 'art'], '温泉': ['onsen'],
    '博物館': ['art', 'family'], '美術館': ['art'], '文化施設': ['art'],
    '海水浴場': ['sea', 'family'], '灯台': ['sea', 'view'], '展望台': ['view'],
    '商店街': ['city', 'food'], '市場': ['food', 'city'], '商業施設': ['city'], 'グルメ': ['food'],
    '道の駅': ['food'], '観光名所': ['city'], '遊園地': ['family', 'city'], '動物園': ['family'],
    '水族館': ['family', 'sea'], '牧場': ['family', 'nature'], '乗り物': ['view'],
    'スキー場': ['nature'],
}
# 季節のしるし（src/engine.h の T_*）
T = {'world_heritage': 0, 'cherry_blossom': 1, 'autumn_foliage': 2, 'flowers': 3, 'night_view': 4}
DWELL = {'寺院': 40, '神社': 30, '城': 60, '史跡': 30, '山': 120, '島': 150, '湖': 60, '渓谷': 60,
         '滝': 40, '温泉': 90, '博物館': 70, '美術館': 70, '公園': 45, '庭園': 45, '遊園地': 180,
         '動物園': 120, '水族館': 100, '海水浴場': 120, 'スキー場': 180, '展望台': 30, '商店街': 50,
         '市場': 45, '町並み': 50, '国立公園': 120, '国定公園': 90}


def c(s):
    s = (s or '').replace('\\', '\\\\').replace('"', '\\"').replace('\n', ' ')
    return '"' + s + '"'


def mmdd(s):
    m, d = s.split('-')
    return int(m) * 100 + int(d)


def main():
    regions = {r['id']: r for r in json.load(open(os.path.join(KB, 'regions.json')))['regions']}
    by_region = {}
    for f in sorted(glob.glob(os.path.join(KB, 'spots-*.json'))):
        for s in json.load(open(f))['spots']:
            if s.get('fame_tier') not in ('major', 'known') or not s.get('description'):
                continue
            if s.get('src') == 'tourlist-geocoded':  # 位置が Yahoo! 由来のものは入れない
                continue
            if s.get('regionId') not in regions:
                continue
            by_region.setdefault(s['regionId'], []).append(s)

    out_regions, out_spots = [], []
    for rid in sorted(by_region, key=lambda k: (regions[k]['prefecture'], regions[k]['name'])):
        spots = by_region[rid]
        if len(spots) < 3:
            continue
        r = regions[rid]
        spots.sort(key=lambda s: (s['fame_tier'] != 'major', s.get('fame_score') or 999, s['name']))
        spots = spots[:14]
        first = len(out_spots)
        rg = 0
        for s in spots:
            genres = set(CAT_GENRES.get(s['category'], []))
            genres.update(g for g in s.get('genres', []) if g in G)
            gb = sum(1 << G[g] for g in genres)
            rg |= gb
            tb = sum(1 << T[t] for t in s.get('tags', []) if t in T)
            seasons = s.get('season') or []
            s1 = seasons[0] if seasons else None
            s2 = seasons[1] if len(seasons) > 1 else None
            out_spots.append('{%s,%s,%s,%.5ff,%.5ff,%d,%d,%d,%d,%d,%d,%d,%s,%d,%d,%s,%d,%d}' % (
                c(s['name']), c(s['category']), c(s['description']), s['lat'], s['lng'],
                s.get('dwell') or DWELL.get(s['category'], 45),
                int((s.get('open') if s.get('open') is not None else -1)),
                int((s.get('close') if s.get('close') is not None else -1)),
                s.get('fee') if s.get('fee') is not None else -1,
                gb, tb, 2 if s['fame_tier'] == 'major' else 1,
                c(s1['label']) if s1 else 'NULL', mmdd(s1['from']) if s1 else 0, mmdd(s1['to']) if s1 else 0,
                c(s2['label']) if s2 else 'NULL', mmdd(s2['from']) if s2 else 0, mmdd(s2['to']) if s2 else 0))
        for g in r.get('genres', []):
            if g in G:
                rg |= 1 << G[g]
        out_regions.append('{%s,%s,%s,%s,%s,%s,%.5ff,%.5ff,%d,%d,%d}' % (
            c(r['id']), c(r['name']), c(r['prefecture']), c(r.get('tagline', '')),
            c(r.get('description', '')), c(r['station']), r['stationLat'], r['stationLng'],
            rg, first, len(out_spots) - first))

    with open(OUT, 'w') as f:
        f.write('/* 自動で作るファイルです。直さずに app-c/tools/gen_data.py を走らせてください。 */\n')
        f.write('#include <stddef.h>\n#include "engine.h"\n\n')
        f.write('const Spot SPOTS[] = {\n' + ',\n'.join(out_spots) + '\n};\n')
        f.write('const int SPOT_COUNT = %d;\n\n' % len(out_spots))
        f.write('const Region REGIONS[] = {\n' + ',\n'.join(out_regions) + '\n};\n')
        f.write('const int REGION_COUNT = %d;\n' % len(out_regions))
    print('regions', len(out_regions), 'spots', len(out_spots), '->', os.path.relpath(OUT, ROOT), file=sys.stderr)


if __name__ == '__main__':
    main()
