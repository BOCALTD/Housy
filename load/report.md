# Load test

Each step keeps that many visitors browsing at once for 20 seconds, each opening the next page as soon as the last one arrives (much heavier than real people, who pause to read). Pages: Home (25%), Search (rent) (15%), Search with filters (8%), A property (20%), Reels (10%), Agents directory (6%), Sign-in page (4%), Health (2%), Bell (member) (6%), My page (member) (4%).

**Passed** at 25 visitors: under 1% errors and 95% of pages within 3000 ms.
The server starts to strain at about **100 visitors at once** on this machine.

| Visitors at once | Requests per second | Median | 95% within | 99% within | Slowest | Errors |
|---|---|---|---|---|---|---|
| 25 | 36 | 598 ms | 1257 ms | 1452 ms | 1521 ms | 0 of 736 |
| 50 | 38 | 1150 ms | 2471 ms | 2544 ms | 2680 ms | 0 of 799 |
| 100 | 38 | 2304 ms | 5011 ms | 5209 ms | 5376 ms | 0 of 833 |

## By page, at 100 visitors

| Page | Requests | Median | 95% within | Errors |
|---|---|---|---|---|
| Sign-in page | 34 | 34 ms | 288 ms | 0 |
| Health | 16 | 222 ms | 397 ms | 0 |
| Bell (member) | 54 | 787 ms | 1025 ms | 0 |
| My page (member) | 32 | 1238 ms | 1652 ms | 0 |
| Agents directory | 47 | 1776 ms | 2063 ms | 0 |
| Reels | 92 | 1761 ms | 2013 ms | 0 |
| A property | 163 | 2333 ms | 2641 ms | 0 |
| Search with filters | 83 | 2360 ms | 2615 ms | 0 |
| Search (rent) | 115 | 2333 ms | 2735 ms | 0 |
| Home | 197 | 4886 ms | 5186 ms | 0 |

A CI machine has 2 to 4 processor cores and runs the database on the same machine; a production server with its own database does better. Re-run on the real server before launch: `BASE_URL=https://your-domain LOAD_STEPS=25,50,100 npx tsx scripts/load-test.ts` (at a quiet hour).