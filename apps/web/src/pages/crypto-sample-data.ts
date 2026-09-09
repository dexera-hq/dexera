export type SampleAsset = {
  id: string;
  rank: number;
  symbol: string;
  name: string;
  priceUsd: number;
  change24hPercent: number;
  change7dPercent: number;
  marketCapUsd: number;
  volume24hUsd: number;
  weekTrend: number[];
};

export const SAMPLE_ASSETS: SampleAsset[] = [
  {
    id: "bitcoin",
    rank: 1,
    symbol: "BTC",
    name: "Bitcoin",
    priceUsd: 64812.4,
    change24hPercent: 2.41,
    change7dPercent: 6.08,
    marketCapUsd: 1_279_400_000_000,
    volume24hUsd: 28_940_000_000,
    weekTrend: [61100, 61840, 60920, 62480, 63210, 62760, 64812],
  },
  {
    id: "ethereum",
    rank: 2,
    symbol: "ETH",
    name: "Ethereum",
    priceUsd: 3104.18,
    change24hPercent: -1.12,
    change7dPercent: 2.74,
    marketCapUsd: 373_100_000_000,
    volume24hUsd: 14_260_000_000,
    weekTrend: [3021, 3098, 3142, 3067, 3188, 3140, 3104],
  },
  {
    id: "tether",
    rank: 3,
    symbol: "USDT",
    name: "Tether",
    priceUsd: 1.0002,
    change24hPercent: 0.01,
    change7dPercent: -0.02,
    marketCapUsd: 112_800_000_000,
    volume24hUsd: 41_700_000_000,
    weekTrend: [1.0001, 1.0003, 0.9999, 1.0002, 1.0001, 1.0, 1.0002],
  },
  {
    id: "solana",
    rank: 4,
    symbol: "SOL",
    name: "Solana",
    priceUsd: 148.32,
    change24hPercent: 7.84,
    change7dPercent: 14.21,
    marketCapUsd: 68_400_000_000,
    volume24hUsd: 4_120_000_000,
    weekTrend: [129.4, 133.8, 131.2, 138.6, 141.9, 145.1, 148.32],
  },
  {
    id: "bnb",
    rank: 5,
    symbol: "BNB",
    name: "BNB",
    priceUsd: 571.06,
    change24hPercent: 0.63,
    change7dPercent: -3.18,
    marketCapUsd: 84_300_000_000,
    volume24hUsd: 1_840_000_000,
    weekTrend: [589.2, 583.4, 578.9, 566.1, 570.4, 567.8, 571.06],
  },
  {
    id: "xrp",
    rank: 6,
    symbol: "XRP",
    name: "XRP",
    priceUsd: 0.5218,
    change24hPercent: -2.87,
    change7dPercent: -5.44,
    marketCapUsd: 29_100_000_000,
    volume24hUsd: 1_260_000_000,
    weekTrend: [0.552, 0.548, 0.539, 0.531, 0.536, 0.528, 0.5218],
  },
  {
    id: "cardano",
    rank: 7,
    symbol: "ADA",
    name: "Cardano",
    priceUsd: 0.4412,
    change24hPercent: 1.94,
    change7dPercent: 0.88,
    marketCapUsd: 15_600_000_000,
    volume24hUsd: 412_000_000,
    weekTrend: [0.437, 0.441, 0.434, 0.438, 0.446, 0.433, 0.4412],
  },
  {
    id: "dogecoin",
    rank: 8,
    symbol: "DOGE",
    name: "Dogecoin",
    priceUsd: 0.1284,
    change24hPercent: -4.36,
    change7dPercent: -9.72,
    marketCapUsd: 18_400_000_000,
    volume24hUsd: 986_000_000,
    weekTrend: [0.1422, 0.1398, 0.1361, 0.1344, 0.1318, 0.1341, 0.1284],
  },
  {
    id: "avalanche",
    rank: 9,
    symbol: "AVAX",
    name: "Avalanche",
    priceUsd: 27.64,
    change24hPercent: 3.18,
    change7dPercent: 4.96,
    marketCapUsd: 10_900_000_000,
    volume24hUsd: 318_000_000,
    weekTrend: [26.3, 26.9, 26.4, 27.1, 27.8, 27.2, 27.64],
  },
  {
    id: "chainlink",
    rank: 10,
    symbol: "LINK",
    name: "Chainlink",
    priceUsd: 14.08,
    change24hPercent: -0.74,
    change7dPercent: 1.62,
    marketCapUsd: 8_700_000_000,
    volume24hUsd: 264_000_000,
    weekTrend: [13.84, 14.12, 14.31, 14.02, 14.24, 14.18, 14.08],
  },
];

export function sampleMarketTotals(assets: SampleAsset[]) {
  const marketCapUsd = assets.reduce((total, asset) => total + asset.marketCapUsd, 0);
  const volume24hUsd = assets.reduce((total, asset) => total + asset.volume24hUsd, 0);
  const leader = assets.reduce(
    (largest, asset) => (asset.marketCapUsd > largest.marketCapUsd ? asset : largest),
    assets[0]!,
  );
  return {
    marketCapUsd,
    volume24hUsd,
    assetCount: assets.length,
    leaderSymbol: leader.symbol,
    leaderDominancePercent: marketCapUsd === 0 ? 0 : (leader.marketCapUsd / marketCapUsd) * 100,
  };
}
