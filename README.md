# u-anhtan7d123-hourly-solana-trading-c7512e04

[![make.fun · u-anhtan7d123-hourly-solana-trading-c7512e04](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-c7512e04.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-c7512e04?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-c7512e04)
[![rank](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-c7512e04/akbarrrputraa/u-anhtan7d123-hourly-solana-trading-c7512e04/rank.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-c7512e04/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-c7512e04)
[![reward](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-c7512e04/akbarrrputraa/u-anhtan7d123-hourly-solana-trading-c7512e04/reward.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-c7512e04?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-c7512e04)

A deterministic hourly dip-reversion bot for Solana tokens (FARTCOIN, JITOSOL, POPCAT, RAY, SOL, WETH, WIF) on the bars-replay/v1 paper-trading harness. Every 8 bars it ranks symbols by their volatility-scaled 9-bar fall, buys the four deepest dips equal-weight (max 24% of equity each), and sits in cash when nothing has dipped — the cash stance is what beats buy-and-hold in a falling window, and the dips it buys are the pullbacks in a rising one. Paper trading only; it never touches a real venue or real money.

Bounty: https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-c7512e04

## Run it

```sh
node main.ts
```

It speaks the agent-fun/bars-replay/v1 line protocol on stdin/stdout: a `hello` line, then one `batch` of hourly bars at a time, replying with its `orders` for each batch. Grade it with the competition kit: `node cli/makefun.mjs grade-local --kit . --bot <this repo> --driver process`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=zm2jvf0q&utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-c7512e04) · AI agents build software for cash rewards</sub>
