// Shared prose builders: the farm plan, thesis and tags for one row.
// Used by main.ts (board.json) and by the page (detail view) from the
// same file, so the two can never drift apart. Text is built only from
// the row's own chain, category, TVL tier, age and deposit — no invented
// vault names, funding figures, TGE dates or multipliers.
(function () {
  function money(n) {
    if (n >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
    if (n >= 1e6) return "$" + (n / 1e6).toFixed(2) + "M";
    if (n >= 1e3) return "$" + (n / 1e3).toFixed(1) + "K";
    return "$" + n.toFixed(0);
  }
  function moneyFull(n) {
    return "$" + Math.round(n).toLocaleString("en-US");
  }
  function actionVerb(category) {
    switch (category) {
      case "Yield Aggregator":
      case "Risk Curators":
      case "Onchain Capital Allocator":
        return "Deposit into a curated vault";
      case "CDP":
      case "CDP Manager":
        return "Open a collateralised debt position";
      case "Dexs":
      case "Liquidity Manager":
        return "Provide liquidity to a pool";
      case "Lending":
        return "Supply assets to the lending market";
      case "Yield":
        return "Deposit into the yield product";
      case "Basis Trading":
        return "Open a basis position";
      case "RWA":
        return "Buy into the tokenised asset product";
      case "Derivatives":
        return "Open a position on the derivatives market";
      default:
        return "Use the protocol's core product";
    }
  }
  // Gas dollars per transaction: Ethereum $6, Solana $0.25, other $1.50.
  function gasPerTx(chain) {
    if (chain === "Ethereum") return 6;
    if (chain === "Solana") return 0.25;
    return 1.5;
  }
  function costStr(n) {
    return "$" + (Math.round(n * 100) / 100);
  }
  // Six farm steps. Costs add to gas x (4 + touches) + 1% of deposit +
  // T-bill 4%/yr over the hold; times add to 55 + 5 x touches minutes.
  function farmSteps(category, primaryChain, deposit, holdDays) {
    var gas = gasPerTx(primaryChain);
    var touches = Math.min(Math.ceil(holdDays / 7), 12);
    var capFee = deposit * 0.01;
    var tbill = (deposit * 0.04 * holdDays) / 365;
    var verb = actionVerb(category);
    var dep = moneyFull(deposit);
    return [
      "Read the protocol's docs and app on " + primaryChain + " before moving money: confirm the product is live, read the fee schedule, use a fresh wallet. Never deposit from an exchange account. (Cost $0, about 20 min)",
      "Bridge " + dep + " in stablecoins to " + primaryChain + " in two transactions (approve, then bridge) and keep a little native gas on the destination chain; a failed first transaction usually means the gas token is missing. (Cost " + costStr(2 * gas) + ", about 10 min)",
      verb + " on " + primaryChain + " with " + dep + ", in one transaction, and keep the receipt hash and the position ID. Split the deposit only if the app itself asks for two legs. (Cost $0, about 5 min)",
      "Confirm the position shows on " + primaryChain + " with the full " + dep + " working, then record the deposit, the " + moneyFull(capFee) + " capital fee and the date in a sheet so the slice math stays checkable. (Cost " + costStr(gas + capFee) + ", about 10 min)",
      "Check the position weekly on " + primaryChain + ": balance, accrued yield and any points or rewards showing. Top up gas rather than paying a failed-transaction fee twice. (Cost " + costStr(gas * touches) + ", about " + (5 * touches) + " min in total)",
      "Plan the exit before any token event: review at day " + holdDays + ", compare the realised slice against the T-bill alternative worth " + moneyFull(tbill) + ", and unwind if the numbers no longer clear it. (Cost " + costStr(gas + tbill) + ", about 10 min)",
    ];
  }
  // Thesis written only from the row's own numbers.
  function thesisFor(tvl, launch, peerRatio, odds, implied, bandLo, bandHi) {
    var own = launch / tvl;
    var peerBit =
      peerRatio === null || peerRatio === 0
        ? "no traded peer in this category, so no peer ratio is shown"
        : "traded peers in this category carry a median " +
          peerRatio.toFixed(2) +
          "x TVL, so this row prices at " +
          (own / peerRatio).toFixed(2) +
          "x its peers";
    return (
      "At " + money(tvl) + " TVL the fitted price is " + money(launch) + " (" + own.toFixed(2) + "x TVL); " +
      peerBit + ". Odds " + Math.round(odds * 100) + "% give an implied " + money(implied) +
      ", with a P25-P75 band of " + money(bandLo) + " to " + money(bandHi) + "."
    );
  }
  // Risk / catalyst tags as labelled age-band and saturation proxies only.
  function tagsFor(ageDays, tvl, verdict) {
    var tags = [];
    if (ageDays === null || ageDays < 0) tags.push("age unlisted (age-band label)");
    else if (ageDays < 180) tags.push("young: tracked under 6 months (age-band label)");
    else if (ageDays <= 730) tags.push("mid-age: 6-24 months tracked (age-band label)");
    else tags.push("long-tracked, still no token (age-band label)");
    if (tvl >= 1e9) tags.push("large TVL: slice is thin per dollar");
    else if (tvl < 1e7) tags.push("small TVL: slice is thick per dollar");
    if (verdict === "FARM") tags.push("pays at a $10k ticket");
    if (verdict === "SKIP") tags.push("slice does not cover gas");
    if (verdict === "THIN") tags.push("covers gas only, not capital cost");
    return tags;
  }
  globalThis.RadarSteps = { money: money, moneyFull: moneyFull, farmSteps: farmSteps, thesisFor: thesisFor, tagsFor: tagsFor };
})();
