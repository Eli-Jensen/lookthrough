| artifact | rows/cells | raw | gzip -9 | brotli -11 |
|---|---:|---:|---:|---:|
| A. microdata `micro.bin` | 21,800 rows | 894 KB | 285 KB | 237 KB |
| A. microdata `micro.json` | 21,800 rows | 1,437 KB | 322 KB | 255 KB |
| B. tables `tables.json` (cells >= 30 fam, 23 q x 7 metrics) | 7,097 cells | 5,346 KB | 1,772 KB | 942 KB |

Microdata round-trip: overall median NW = 216,100; age 35-44 = 156,000 (Fed public tables: 216,100 / 156,000)
