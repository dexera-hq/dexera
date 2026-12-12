/** Plain-English beginner explanations and Era AI prompt builders for calendar events. */
import {
  API_LIMITS,
  type CalendarEvent,
  type EconomicEventHistory,
  type EconomicSector,
} from "@dexera/api-client";
import { DEFAULT_MARKET } from "@/lib/intelligence-view";
import {
  eventRegion,
  formatEconomicValue,
  formatPeriod,
  isCrypto,
  NO_FIGURE,
  printText,
  regionName,
} from "./calendar-model";
import { eventLabel, eventTime, IMPORTANCE_LABELS } from "./context-labels";
import { longDayName, shortDate } from "./day";
import { symbolOf } from "./labels";

export type EventGuide = {
  /** What the indicator or schedule tracks, in plain language. */
  measures: string;
  /** How currency and crypto markets typically react to beats or misses. */
  reaction: string;
};

type Rule = {
  match: RegExp;
  guide: EventGuide;
};

const INDICATOR_RULES: readonly Rule[] = [
  {
    match: /\bpce\b|personal consumption expenditures/i,
    guide: {
      measures:
        "Measures consumer price changes based on actual spending. This is the Federal Reserve's preferred inflation gauge.",
      reaction:
        "Hotter prints tend to lift USD yields and weigh on crypto. Cooler prints ease rate pressure and often support risk assets.",
    },
  },
  {
    match: /\bcpi\b|consumer price|harmonised index|\bhicp\b|inflation rate/i,
    guide: {
      measures:
        "Tracks how fast prices for everyday goods and services are changing. It is the main inflation gauge central banks watch.",
      reaction:
        "Higher than forecast usually strengthens the currency and pressures crypto as rate cuts look less likely. Cooler prints tend to lift risk assets.",
    },
  },
  {
    match: /\bppi\b|producer price|wholesale price/i,
    guide: {
      measures:
        "Tracks wholesale prices paid by producers, giving an early signal of inflation before it reaches consumers.",
      reaction:
        "Above-forecast prints can warn of sticky inflation ahead, strengthening the currency and weighing on crypto. Softer prints ease inflation concerns.",
    },
  },
  {
    match: /nonfarm payroll|non-farm payroll|\bnfp\b|\badp\b|employment change|jobs added/i,
    guide: {
      measures:
        "Counts net jobs added across the economy. It is one of the biggest gauges of economic momentum.",
      reaction:
        "Much stronger hiring can boost the currency and delay rate cuts, which can weigh on crypto. Sharp misses can raise growth worries.",
    },
  },
  {
    match: /unemployment|jobless claims|claimant count/i,
    guide: {
      measures:
        "Tracks the share of workers without jobs or newly filing for unemployment benefits.",
      reaction:
        "Higher-than-expected unemployment signals a cooling labor market, which often weakens the currency and raises expectations for rate cuts.",
    },
  },
  {
    match: /hourly earnings|wage|labor cost|labour cost/i,
    guide: {
      measures:
        "Measures how fast worker pay is rising, which is a key driver of persistent service-sector inflation.",
      reaction:
        "Faster wage growth keeps inflation pressure alive, lifting the currency and weighing on crypto. Slower wages give central banks room to ease.",
    },
  },
  {
    match: /jolts|job openings/i,
    guide: {
      measures: "Counts unfilled job openings, showing how tight employer demand for workers is.",
      reaction:
        "Elevated openings point to wage pressure and firmer rates. Falling openings suggest labor demand is cooling.",
    },
  },
  {
    match: /interest rate|rate decision|monetary policy|policy rate|cash rate|bank rate/i,
    guide: {
      measures:
        "Sets the central bank's benchmark borrowing rate, shaping liquidity and lending costs across the economy.",
      reaction:
        "Higher rates or hawkish guidance typically strengthen the currency and pressure crypto. Rate cuts or a dovish tone add liquidity tailwinds.",
    },
  },
  {
    match: /minutes|press conference|speaks|speech|testimony|fomc|monetary policy report/i,
    guide: {
      measures:
        "Signals how policymakers view inflation, growth, and the likely path of future interest rates.",
      reaction:
        "Unexpectedly hawkish remarks tend to lift the currency and weigh on risk assets. Dovish hints often spark relief rallies.",
    },
  },
  {
    match: /\bgdp\b|gross domestic product/i,
    guide: {
      measures:
        "Measures the total value of goods and services produced. It is the broadest scorecard of economic growth.",
      reaction:
        "Stronger growth supports the currency and risk sentiment. Contraction or big misses can trigger defensive moves.",
    },
  },
  {
    match: /\bpmi\b|\bism\b|purchasing managers|tankan|\bifo\b|\bzew\b/i,
    guide: {
      measures:
        "Monthly business survey tracking new orders and activity. Readings above 50 usually signal expansion, and below 50 signal contraction.",
      reaction:
        "Beats above forecast support the currency and growth optimism. Drops into contraction point to slowing demand.",
    },
  },
  {
    match: /retail sales/i,
    guide: {
      measures: "Tracks total spending at stores and online as a direct read on consumer demand.",
      reaction:
        "Stronger spending supports the currency and growth outlook. Weaker sales point to a cautious consumer.",
    },
  },
  {
    match: /consumer confidence|consumer sentiment|michigan/i,
    guide: {
      measures:
        "Surveys how optimistic households feel about their finances and the broader economy.",
      reaction:
        "Higher readings signal resilient spending ahead. Sharp drops can dampen risk sentiment.",
    },
  },
  {
    match: /crude oil|oil inventories|natural gas|baker hughes|rig count|gasoline/i,
    guide: {
      measures: "Weekly change in commercial energy stockpiles or drilling activity.",
      reaction:
        "Larger inventory builds tend to weigh on energy prices. Bigger draws tighten supply and can nudge inflation expectations higher.",
    },
  },
  {
    match: /trade balance|current account|exports|imports/i,
    guide: {
      measures: "Difference between a country's exports and imports of goods and services.",
      reaction: "A wider surplus or smaller deficit usually supports the local currency over time.",
    },
  },
  {
    match: /housing|home sales|building permits|house price|mortgage/i,
    guide: {
      measures:
        "Tracks home construction, permits, sales, or prices in a sector that is very sensitive to interest rates.",
      reaction:
        "Stronger housing data shows the economy absorbing current rates well. Sharp slowdowns hint that borrowing costs are biting.",
    },
  },
  {
    match: /industrial production|manufacturing production|factory orders|durable goods/i,
    guide: {
      measures:
        "Tracks physical output and big-ticket orders across factories, mines, and utilities.",
      reaction:
        "Stronger output supports growth sentiment and the local currency. Weak prints point to cooling industrial demand.",
    },
  },
];

const SECTOR_GUIDES: Record<EconomicSector, EventGuide> = {
  prices: {
    measures: "Tracks price pressure in the economy, which directly shapes central bank policy.",
    reaction:
      "Hotter-than-forecast inflation usually strengthens the currency and pressures crypto. Cooler prints ease rate worries.",
  },
  jobs: {
    measures: "Measures labor market health, hiring demand, or worker pay.",
    reaction:
      "Tight labor data supports the currency and keeps rates firmer. Softer employment increases expectations for rate cuts.",
  },
  money: {
    measures: "Reflects central bank policy, interest rates, or money-supply conditions.",
    reaction:
      "Tighter policy and hawkish signals favor the currency over risk assets. Looser liquidity conditions tend to support crypto.",
  },
  gdp: {
    measures: "Measures the pace of overall economic output and expansion.",
    reaction:
      "Stronger growth lifts the currency and risk appetite. Sharp slowdowns can trigger defensive positioning.",
  },
  business: {
    measures: "Tracks business activity, orders, or corporate investment momentum.",
    reaction:
      "Beats support growth expectations and the local currency. Misses warn of slowing industrial demand.",
  },
  consumer: {
    measures: "Tracks household spending, income, or consumer optimism.",
    reaction:
      "Resilient consumers support growth and the currency. Soft spending points to cooling demand.",
  },
  housing: {
    measures: "Measures activity or prices in the rate-sensitive real-estate sector.",
    reaction:
      "Stronger prints show resilience to borrowing costs. Weak prints hint that tighter rates are slowing activity.",
  },
  trade: {
    measures: "Tracks cross-border trade flows, tariffs, or balance-of-payments shifts.",
    reaction:
      "Stronger export balances tend to support the currency. Widening deficits can weigh on it over time.",
  },
  government: {
    measures: "Tracks public budgets, debt issuance, or fiscal spending.",
    reaction:
      "Larger deficits or heavier bond supply can push yields higher and add volatility across macro markets.",
  },
  market: {
    measures: "Tracks sovereign bond auctions, positioning reports, or commodity supply.",
    reaction:
      "Surprises in demand, yields, or positioning can trigger short-term swings in currencies and risk assets.",
  },
  crypto: {
    measures: "Scheduled derivatives or positioning milestone across major crypto venues.",
    reaction:
      "Contract settlements and hedging flows can add short-term volatility around the release window.",
  },
  other: {
    measures:
      "Scheduled macroeconomic release tracked for shifts in growth or policy expectations.",
    reaction:
      "Markets typically react most when the Actual figure lands well above or below the Forecast.",
  },
};

/** Returns a plain-English beginner guide explaining what an event measures and why it matters. */
export function explainEvent(event: CalendarEvent): EventGuide {
  if (event.economic) {
    for (const rule of INDICATOR_RULES) {
      if (rule.match.test(event.economic.title)) return rule.guide;
    }
    return SECTOR_GUIDES[event.economic.sector];
  }
  switch (event.kind) {
    case "rate_decision":
      return {
        measures:
          "Sets the central bank's benchmark borrowing rate, shaping global liquidity and lending costs.",
        reaction:
          "Higher rates or hawkish guidance typically strengthen the currency and pressure crypto. Cuts or a dovish tone add liquidity tailwinds.",
      };
    case "inflation":
      return INDICATOR_RULES[1]!.guide;
    case "jobs":
      return INDICATOR_RULES[3]!.guide;
    case "positioning_release":
      return {
        measures:
          "Weekly CFTC Commitments of Traders report showing how large speculators and institutions are positioned.",
        reaction:
          "Crowded positioning on one side often increases the chance of sharp squeezes when a macro catalyst hits.",
      };
    case "options_expiry":
      return {
        measures: "Scheduled settlement of monthly or quarterly crypto options contracts.",
        reaction:
          "Large expiries can pin price near heavy strike levels beforehand and trigger sharper moves once hedges unwind.",
      };
    case "futures_expiry":
      return {
        measures:
          "Expiration of dated crypto futures contracts as traders roll positions into the next contract.",
        reaction:
          "Roll activity can briefly widen basis spreads and add short-term volatility around settlement.",
      };
    case "economic_release":
      return SECTOR_GUIDES.other;
  }
}

/** The market Era is asked about: the first the event usually moves, or the page's default. */
const focusSymbol = (event: CalendarEvent) => symbolOf(event.markets[0] ?? DEFAULT_MARKET);

/** Questions to offer about an event, in the order shown: what it means for its first market,
 *  then a follow-up that fits whether it is out yet. */
export function eraQuestions(event: CalendarEvent, released: boolean): string[] {
  const market = focusSymbol(event);
  if (!event.economic) {
    return [`How could this move ${market}?`, "What should I watch around it?"];
  }
  return released
    ? [`What does this print mean for ${market}?`, "How big was the surprise?", "Explain it simply"]
    : [
        `What would a surprise do to ${market}?`,
        "What should I watch at release?",
        "Explain it simply",
      ];
}

/** Builds a concise, evidence-rich prompt for Era about a specific calendar event, led by the
 *  person's question when they picked or typed one. Avoids trade-signal phrasing so Era responds
 *  with market context, volatility and catalysts. */
export function buildEraPrompt(
  event: CalendarEvent,
  history?: EconomicEventHistory | null,
  question?: string,
): string {
  const title = eventLabel(event);
  const region = eventRegion(event);
  const where = isCrypto(region) ? "Crypto schedule" : `${regionName(region)} (${region.currency})`;
  const when = `${longDayName(new Date(event.at_ms))}, ${eventTime(event)}`;
  const focusMarket = focusSymbol(event);

  const asked = question?.trim();
  const lines: string[] = [
    asked
      ? `${asked}\nAbout this calendar event:`
      : `Explain this calendar catalyst in beginner-friendly terms and what volatility to watch on ${focusMarket}:`,
    `- Event: ${title}, ${where} (${IMPORTANCE_LABELS[event.importance]})`,
    `- Scheduled: ${when}`,
  ];

  const econ = event.economic;
  if (econ) {
    const period = formatPeriod(econ.period_ms, true);
    const figures = printText(econ, econ);
    const metrics = [
      period ? `Period ${period}` : null,
      `Actual ${figures.actual}`,
      `Forecast ${figures.forecast}`,
      `Previous ${figures.previous}`,
      figures.surprise ? `(${figures.surprise})` : null,
    ]
      .filter(Boolean)
      .join(", ");
    lines.push(`- Figures: ${metrics}`);

    if (history && history.prints.length > 0) {
      const recent = history.prints
        .filter((print) => print.actual != null)
        .slice(0, 3)
        .map((print) => {
          const act = formatEconomicValue(print.actual, history);
          const fcst = formatEconomicValue(print.forecast, history);
          return `${shortDate(print.at_ms)}: ${act}${fcst === NO_FIGURE ? "" : ` vs ${fcst}`}`;
        });
      if (recent.length > 0) {
        lines.push(`- Recent prints: ${recent.join("; ")}`);
      }
    }
  }

  if (event.markets.length > 0) {
    lines.push(`- Usually moves: ${event.markets.slice(0, 5).map(symbolOf).join(", ")}`);
  }

  const prompt = lines.join("\n");
  return prompt.length > API_LIMITS.assistant_message_chars
    ? prompt.slice(0, API_LIMITS.assistant_message_chars)
    : prompt;
}
