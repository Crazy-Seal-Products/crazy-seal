# ShopifyCopy

TLC reached 1,510 states, more than the chart budget of 500, so the command wrote no chart.mmd.

## Rules that hold
NeverGoesBack, DeletedStaysDeleted, NothingLeftBehind, NoDeadlock

## 2026-12-08: with the order page's and the shipment email's reads (ReadFetches, ReadWrites)

Run with TLC directly (tla2tools.jar, `-workers auto`, deadlock checked): 17,700 states generated, 7,038 distinct, no rule broken. Rules checked: NeverGoesBack, DeletedStaysDeleted, NothingLeftBehind, NoDeadlock. The before-fix configs still break as before (`before-fix.cfg`: NeverGoesBack and DeletedStaysDeleted; `before-fix-no-webhooks.cfg`: NothingLeftBehind). No chart: over the chart budget, as before.

