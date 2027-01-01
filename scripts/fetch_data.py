#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
福彩3D 历史开奖数据抓取器
数据源：中国福利彩票官方开奖公告接口（www.cwl.gov.cn）
输出： data/data.js     给分析工具直接加载（离线可用）
       data/3d_history.csv 给 Excel 二次分析

用法： py scripts/fetch_data.py        （全量更新）
      py scripts/fetch_data.py --quick （只补最近 1 年）
"""

import json
import os
import sys
import time
import urllib.request

BASE = ("https://www.cwl.gov.cn/cwl_admin/front/cwlkj/search/kjxx/"
        "findDrawNotice?name=3d&issueCount=&issueStart=&issueEnd="
        "&dayStart=&dayEnd=&pageNo={page}&pageSize={size}&week=&systemType=PC")
HEADERS = {
    "Referer": "https://www.cwl.gov.cn/ygkj/wqkjgg/3d/",
    "User-Agent": ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                   "AppleWebKit/537.36 (KHTML, like Gecko) "
                   "Chrome/120.0.0.0 Safari/537.36"),
    "Accept": "application/json, text/javascript, */*; q=0.01",
    "X-Requested-With": "XMLHttpRequest",
}
PAGE_SIZE = 2000
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(ROOT, "data")


def fetch_page(page, size=PAGE_SIZE):
    url = BASE.format(page=page, size=size)
    req = urllib.request.Request(url, headers=HEADERS)
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except Exception as e:
            print("  retry %d: %s" % (attempt + 1, e))
            time.sleep(1.5 * (attempt + 1))
    raise RuntimeError("接口请求失败 page=%d" % page)


def clean_date(raw):
    # "2026-11-21(六)" -> "2026-11-21"
    return raw.split("(")[0].strip()


def shape_of(a, b, c):
    if a == b == c:
        return "豹子"
    if a == b or b == c or a == c:
        return "组三"
    return "组六"


def main():
    quick = "--quick" in sys.argv
    os.makedirs(DATA_DIR, exist_ok=True)

    meta = fetch_page(1, 1)
    total = int(meta.get("total") or 0)
    print("官方总期数: %d" % total)

    rows = []
    pages = max(1, (total + PAGE_SIZE - 1) // PAGE_SIZE)
    if quick:
        pages = 1  # 最近 2000 期足够
    for p in range(1, pages + 1):
        print("拉取第 %d/%d 页 ..." % (p, pages))
        js = fetch_page(p)
        for it in js.get("result") or []:
            code = str(it.get("code") or "").strip()
            red = str(it.get("red") or "").strip()
            parts = [x for x in red.replace(" ", "").split(",") if x]
            if len(parts) != 3 or not code:
                continue
            try:
                a, b, c = (int(parts[0]), int(parts[1]), int(parts[2]))
            except ValueError:
                continue
            rows.append({
                "code": code,
                "date": clean_date(str(it.get("date") or "")),
                "n": [a, b, c],
                "sales": int(it.get("sales") or 0),
            })
        time.sleep(0.6)

    # 去重 + 按期号升序
    seen = {}
    for r in rows:
        seen[r["code"]] = r
    rows = sorted(seen.values(), key=lambda r: r["code"])

    # --- CSV ---
    csv_path = os.path.join(DATA_DIR, "3d_history.csv")
    with open(csv_path, "w", encoding="utf-8-sig", newline="") as f:
        f.write("期号,日期,百位,十位,个位,和值,跨度,形态,销售额\n")
        for r in rows:
            a, b, c = r["n"]
            s = a + b + c
            span = max(r["n"]) - min(r["n"])
            f.write("%s,%s,%d,%d,%d,%d,%d,%s,%d\n" % (
                r["code"], r["date"], a, b, c, s, span, shape_of(a, b, c), r["sales"]))

    # --- data.js（紧凑数组，体积最小）---
    js_path = os.path.join(DATA_DIR, "data.js")
    payload = {
        "name": "福彩3D",
        "source": "中国福利彩票发行管理中心",
        "updated": time.strftime("%Y-%m-%d %H:%M:%S"),
        "count": len(rows),
        "rows": [[r["code"], r["date"], r["n"][0], r["n"][1], r["n"][2], r["sales"]] for r in rows],
    }
    body = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    with open(js_path, "w", encoding="utf-8") as f:
        f.write("window.LOTTERY_DATA=")
        f.write(body)
        f.write(";\n")

    print("\n完成：%d 期  %s ~ %s" % (len(rows), rows[0]["code"], rows[-1]["code"]))
    print("  " + js_path)
    print("  " + csv_path)


if __name__ == "__main__":
    main()
