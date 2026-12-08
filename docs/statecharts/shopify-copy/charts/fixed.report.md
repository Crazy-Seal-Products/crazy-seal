# ShopifyCopy

TLC reached 2,902 states, more than the chart budget of 500, so the command wrote no chart.mmd.

## Rules that hold
NeverGoesBack, DeletedStaysDeleted, NoDeadlock

## 2026-12-08: with the order page's and the shipment email's reads (ReadFetches, ReadWrites)

Run with TLC directly (tla2tools.jar, `-workers auto`, deadlock checked): 39,089 states generated, 14,721 distinct, no rule broken. Rules checked: NeverGoesBack, DeletedStaysDeleted, NoDeadlock (NothingLeftBehind is checked in the no-webhooks configs). The before-fix configs still break as before (`before-fix.cfg`: NeverGoesBack and DeletedStaysDeleted; `before-fix-no-webhooks.cfg`: NothingLeftBehind). No chart: over the chart budget, as before.

