export default async function install(app) {
  const mount = app.getMount("site-assessment");
  const [Portal, request, serviceArea, networkService, ServiceAreaParameters, FeatureSet, Graphic, GraphicsLayer] = await Promise.all([
    app.import("esri/portal/Portal"),
    app.import("esri/request"),
    app.import("esri/rest/serviceArea"),
    app.import("esri/rest/networkService"),
    app.import("esri/rest/support/ServiceAreaParameters"),
    app.import("esri/rest/support/FeatureSet"),
    app.import("esri/Graphic"),
    app.import("esri/layers/GraphicsLayer")
  ]);
  const tractLayer = app.layers[app.config.tractLayerId];
  const storesLayer = app.layers[app.config.starbucksLayerId];
  app.assert(tractLayer && storesLayer, "The assessment layers are unavailable.");
  await Promise.all([tractLayer.load(), storesLayer.load()]);

  const portal = new Portal(app.portalUrl ? { url: app.portalUrl } : {});
  await portal.load();
  const serviceAreaUrl = portal.helperServices?.serviceArea?.url;
  const geoenrichmentUrl = portal.helperServices?.geoenrichment?.url;
  app.assert(serviceAreaUrl && geoenrichmentUrl, "This portal does not advertise both service-area and GeoEnrichment services.");
  const { supportedTravelModes } = await networkService.fetchServiceDescription(serviceAreaUrl);
  const driveTime = (supportedTravelModes ?? []).find((mode) => mode.type === "automobile" && mode.impedanceAttributeName === mode.timeAttributeName);
  app.assert(driveTime, "This portal does not offer a time-based driving travel mode.");

  const candidateLayer = new GraphicsLayer({ id: "candidate-location-pulse", title: "Candidate location", listMode: "hide" });
  app.map.add(candidateLayer);
  let pulseRing = null;
  let pulseCore = null;
  let pulsePhase = 0;
  const reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const pulseTimer = window.setInterval(() => {
    if (!pulseRing || !pulseCore || reducedMotion) return;
    pulsePhase = (pulsePhase + 0.08) % 1;
    const wave = (Math.sin(pulsePhase * Math.PI * 2) + 1) / 2;
    pulseRing.symbol.size = 22 + wave * 22;
    pulseRing.symbol.outline.color = [245, 158, 11, 0.22 + (1 - wave) * 0.58];
    pulseRing.symbol.outline.width = 1.5 + (1 - wave) * 1.5;
    pulseCore.symbol.size = 13 + wave * 2;
  }, 110);

  function showCandidate(point, driveArea) {
    candidateLayer.removeAll();
    const tradeArea = new Graphic({
      geometry: driveArea,
      symbol: { type: "simple-fill", color: [245, 158, 11, 0.07], outline: { color: [245, 158, 11, 0.95], width: 2.25, style: "dash" } },
      attributes: { role: "drive-time-area", minutes: app.config.driveMinutes }, popupTemplate: null
    });
    pulseCore = new Graphic({ geometry: point, symbol: { type: "simple-marker", style: "diamond", size: 14, color: [245, 158, 11, 0.98], outline: { color: [255, 255, 255, 1], width: 2 } }, attributes: { role: "candidate" }, popupTemplate: null });
    pulseRing = new Graphic({ geometry: point, symbol: { type: "simple-marker", style: "circle", size: 28, color: [245, 158, 11, 0], outline: { color: [245, 158, 11, 0.8], width: 2.5 } }, attributes: { role: "candidate-pulse" }, popupTemplate: null });
    candidateLayer.addMany([tradeArea, pulseRing, pulseCore]);
  }

  const root = document.createElement("div");
  root.style.cssText = "display:grid;gap:var(--app-gap);min-width:0;";
  const notice = document.createElement("calcite-notice"); notice.setAttribute("kind", "info"); notice.open = true;
  const noticeTitle = document.createElement("div"); noticeTitle.slot = "title"; noticeTitle.textContent = "Choose a candidate location";
  const noticeMessage = document.createElement("div"); noticeMessage.slot = "message"; noticeMessage.textContent = "Use map search to move to an address, then click the map. The assessment uses a 10-minute driving trade area.";
  notice.append(noticeTitle, noticeMessage);
  const summary = document.createElement("div"); summary.style.cssText = "font-weight:600;color:var(--app-text);";
  const enrichmentCard = document.createElement("div"); enrichmentCard.style.cssText = "display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;padding:14px;border:1px solid var(--app-accent);border-radius:var(--app-radius);background:var(--app-surface-raised);box-shadow:0 5px 16px rgba(0,0,0,.18);";
  const enrichmentTitle = document.createElement("div"); enrichmentTitle.style.cssText = "grid-column:1 / -1;font-weight:700;color:var(--app-accent);letter-spacing:.03em;text-transform:uppercase;font-size:.78rem;"; enrichmentTitle.textContent = "10-minute drive-time GeoEnrichment profile";
  const enrichmentValues = ["Population", "Households", "Avg. household size"].map((label) => { const box = document.createElement("div"); const value = document.createElement("div"); value.style.cssText = "font-size:1.35rem;font-weight:700;line-height:1.1;color:var(--app-text);"; value.textContent = "—"; const caption = document.createElement("div"); caption.style.cssText = "margin-top:4px;color:var(--app-text-muted);font-size:.76rem;line-height:1.15;"; caption.textContent = label; box.append(value, caption); return { box, value }; });
  enrichmentCard.append(enrichmentTitle, ...enrichmentValues.map((entry) => entry.box));
  const metrics = document.createElement("calcite-list"); metrics.setAttribute("label", "Assessment metrics"); metrics.setAttribute("selection-mode", "none");
  const caveat = document.createElement("p"); caveat.style.cssText = "margin:0;color:var(--app-text-muted);font-size:.85rem;line-height:1.35;"; caveat.textContent = "GeoEnrichment summarizes the reachable 10-minute driving area. It is an initial accessibility screen, not a demand forecast; confirm access, traffic, zoning, lease economics, and current competition before deciding.";
  root.append(notice, summary, enrichmentCard, metrics, caveat); mount.replaceChildren(root);

  const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }); const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }); const one = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }); let requestGeneration = 0;
  function setItems(items) { metrics.replaceChildren(); for (const item of items) { const row = document.createElement("calcite-list-item"); row.label = item.label; row.description = item.value; if (item.icon) row.setAttribute("icon-start", item.icon); metrics.append(row); } }
  function setEnrichment(population, households, householdSize) { enrichmentValues[0].value.textContent = whole.format(population); enrichmentValues[1].value.textContent = whole.format(households); enrichmentValues[2].value.textContent = one.format(householdSize); }
  function clearEnrichment() { for (const entry of enrichmentValues) entry.value.textContent = "—"; }
  async function solveDriveArea(point) { const solved = await serviceArea.solve(serviceAreaUrl, new ServiceAreaParameters({ facilities: new FeatureSet({ features: [new Graphic({ geometry: point })] }), travelMode: driveTime, defaultBreaks: [app.config.driveMinutes], outSpatialReference: app.view.spatialReference, outputPolygons: "simplified", trimOuterPolygon: true }), null); const area = solved.serviceAreaPolygons?.features?.[0]?.geometry; app.assert(area, "The driving-area service returned no reachable area for this point."); return area; }
  async function enrichArea(area) { const response = await request(geoenrichmentUrl + "/Geoenrichment/enrich", { method: "post", responseType: "json", query: { f: "json", studyAreas: JSON.stringify([{ geometry: area.toJSON() }]), dataCollections: app.config.geoenrichmentCollection } }); const attributes = response.data?.results?.[0]?.value?.FeatureSet?.[0]?.features?.[0]?.attributes; app.assert(attributes?.HasData === 1, "GeoEnrichment returned no demographic profile for this drive-time area."); return attributes; }

  app.actions.register("assess-candidate-location", async ({ event }) => {
    const current = ++requestGeneration; const point = event && event.mapPoint; if (!point) return;
    notice.setAttribute("kind", "info"); noticeTitle.textContent = "Assessing candidate…"; noticeMessage.textContent = "Calculating a 10-minute driving trade area, nearby reference locations, and GeoEnrichment."; summary.textContent = ""; clearEnrichment(); metrics.replaceChildren();
    try {
      const tractQuery = tractLayer.createQuery(); tractQuery.geometry = point; tractQuery.spatialRelationship = "intersects"; tractQuery.returnGeometry = false; tractQuery.outFields = ["NAME", "ST_ABBREV", "TOTPOP_CY", "POPDENS_CY", "MEDHINC_CY", "POPGRW20CY", "POPGRWCYFY"];
      const [tractResult, driveArea] = await Promise.all([tractLayer.queryFeatures(tractQuery), solveDriveArea(point)]); if (current !== requestGeneration) return;
      const tract = tractResult.features[0]; if (!tract) { notice.setAttribute("kind", "warning"); noticeTitle.textContent = "No U.S. tract found"; noticeMessage.textContent = "Choose a location within a U.S. census tract covered by the demographic layer."; return; }
      const storeQuery = storesLayer.createQuery(); storeQuery.geometry = driveArea; storeQuery.spatialRelationship = "intersects"; storeQuery.returnGeometry = false; storeQuery.where = "Country = 'US' OR Country = 'United States'";
      const [nearbyStores, enriched] = await Promise.all([storesLayer.queryFeatureCount(storeQuery), enrichArea(driveArea)]); if (current !== requestGeneration) return;
      showCandidate(point, driveArea);
      const a = tract.attributes; const density = Number(a.POPDENS_CY) || 0; const income = Number(a.MEDHINC_CY) || 0; const recentGrowth = Number(a.POPGRW20CY) || 0; const forecastGrowth = Number(a.POPGRWCYFY) || 0; const areaPopulation = Number(enriched.TOTPOP) || 0; const areaHouseholds = Number(enriched.TOTHH) || 0; const householdSize = Number(enriched.AVGHHSZ) || 0;
      let score = 0; score += density >= 3000 ? 25 : density >= 1000 ? 15 : 6; score += income >= 70000 ? 20 : income >= 50000 ? 12 : 5; score += forecastGrowth >= 5 ? 15 : forecastGrowth >= 1 ? 9 : 4; score += nearbyStores === 0 ? 20 : nearbyStores <= 2 ? 12 : nearbyStores <= 5 ? 6 : 1; score += areaPopulation >= 75000 && areaHouseholds >= 25000 ? 20 : areaPopulation >= 30000 && areaHouseholds >= 10000 ? 12 : areaPopulation >= 10000 ? 6 : 2;
      const signal = score >= 70 ? "Stronger initial screening signal" : score >= 45 ? "Mixed initial screening signal" : "Weaker initial screening signal"; const kind = score >= 70 ? "success" : score >= 45 ? "warning" : "danger";
      notice.setAttribute("kind", kind); noticeTitle.textContent = signal; noticeMessage.textContent = "Score: " + score + "/100. It combines tract density, income, forecast growth, 10-minute drive-time population and households, and the 2017 nearby-store reference count."; summary.textContent = (a.NAME || "Selected tract") + (a.ST_ABBREV ? ", " + a.ST_ABBREV : ""); setEnrichment(areaPopulation, areaHouseholds, householdSize);
      setItems([{ label: "2026 tract population", value: whole.format(Number(a.TOTPOP_CY) || 0), icon: "users" }, { label: "Tract population density", value: whole.format(density) + " people / sq mi", icon: "urban-model" }, { label: "Tract median household income", value: money.format(income), icon: "money" }, { label: "Tract population growth", value: one.format(recentGrowth) + "% (2020–2026); " + one.format(forecastGrowth) + "% (2026–2031 forecast)", icon: "graph-bar" }, { label: "10-minute drive-time population", value: whole.format(areaPopulation) + " people", icon: "users" }, { label: "10-minute drive-time households", value: whole.format(areaHouseholds) + "; average household size " + one.format(householdSize), icon: "home" }, { label: "Nearby Starbucks reference locations", value: whole.format(nearbyStores) + " within 10 minutes’ drive (2017 dataset)", icon: "pin" }]);
    } catch (error) { if (current !== requestGeneration) return; notice.setAttribute("kind", "danger"); noticeTitle.textContent = "Assessment unavailable"; noticeMessage.textContent = "The selected location could not be evaluated. Try another point or zoom in and try again."; app.reportError(error); }
  });
  app.onCleanup(() => { window.clearInterval(pulseTimer); app.map.remove(candidateLayer); mount.replaceChildren(); });
}