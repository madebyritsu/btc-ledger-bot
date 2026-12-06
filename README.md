# btc-ledger-bot

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/madebyritsu/btc-ledger-bot/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/madebyritsu/btc-ledger-bot/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

Trading bot for the make.fun [BTC Ledger](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) bounty (target: belajar).
Starts with 1 BTC of paper money, trades ETH, SOL and RAY against BTC on
15-minute candles, scored on final BTC × (1 − worst drawdown).

Strategy v1: momentum trend-following (MA 12 vs MA 48 + 12-candle momentum
confirmation, 1% threshold) with a drawdown guard. See `STRATEGY.md` for the
full description, including how the bot rebuilds its own ledger without a
balance feed.

## Grade locally

From the kit directory (needs the kit from
https://make.fun/c/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/kit):

```
node cli/makefun.mjs grade-local --kit . --bot <path-to-this-repo> --driver process
```

(`--driver process`: Docker is not available on the build VM. The server
grades in its docker sandbox; the score is the same, only the result hash
differs.)
