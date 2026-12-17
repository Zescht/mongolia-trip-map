(() => {
  "use strict";

  const data = window.TRIP_DATA;
  const elements = {
    overview: document.querySelector("#overview"),
    dayList: document.querySelector("#day-list"),
    routeCount: document.querySelector("#route-count"),
    detail: document.querySelector("#detail-panel"),
    detailScroll: document.querySelector("#detail-scroll"),
    closeDetail: document.querySelector("#close-detail"),
    modal: document.querySelector("#more-modal"),
    modalContent: document.querySelector("#modal-content"),
    toggleOverview: document.querySelector("#toggle-overview"),
    fitRoutes: document.querySelector("#fit-routes"),
    mapError: document.querySelector("#map-error"),
  };

  let map;
  let activeLegId = null;
  let hoveredLegId = null;
  let activeObjectUrls = [];
  const legById = new Map(data.legs.map((leg) => [leg.id, leg]));

  const escapeHtml = (value) => String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");

  const formatNumber = (value, digits = 0) => value == null
    ? "–"
    : new Intl.NumberFormat("de-DE", { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(value);

  const dateFormatter = new Intl.DateTimeFormat("de-DE", {
    timeZone: "Asia/Ulaanbaatar",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  const timeFormatter = new Intl.DateTimeFormat("de-DE", {
    timeZone: "Asia/Ulaanbaatar",
    hour: "2-digit",
    minute: "2-digit",
  });

  function formatDate(value) {
    return value ? dateFormatter.format(new Date(value)).replace(",", " ·") : "–";
  }

  function formatTime(value) {
    return value ? `${timeFormatter.format(new Date(value))} Uhr` : "–";
  }

  function formatDuration(seconds) {
    if (seconds == null) return "–";
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.round((seconds % 3600) / 60);
    return hours ? `${hours} Std. ${minutes} Min.` : `${minutes} Min.`;
  }

  function coordinates(point) {
    return `${formatNumber(point.lat, 5)}°, ${formatNumber(point.lon, 5)}°`;
  }

  function renderOverview() {
    elements.routeCount.textContent = `${data.legs.length} Etappen`;
    elements.dayList.innerHTML = data.days.map((day) => {
      const legs = day.legIds.map((id) => legById.get(id));
      return `
        <section class="day-group">
          <div class="day-label" style="--day-color:${day.color}">
            <span class="day-color"></span>
            <span>${escapeHtml(day.label)}</span>
            <span>· ${legs.length} ${legs.length === 1 ? "Etappe" : "Etappen"}</span>
          </div>
          ${legs.map((leg) => `
            <button class="leg-button" type="button" data-leg-id="${leg.id}" style="--day-color:${leg.color}">
              <span class="leg-number">${String(leg.displayNumber).padStart(2, "0")}</span>
              <span class="leg-copy">
                <strong>${escapeHtml(leg.name)}</strong>
                <span>${formatTime(leg.startTime)}–${formatTime(leg.endTime)}</span>
              </span>
              <span class="leg-distance">${formatNumber(leg.stats.distanceKm, 1)} km</span>
            </button>
          `).join("")}
        </section>
      `;
    }).join("");

    elements.dayList.addEventListener("click", (event) => {
      const button = event.target.closest("[data-leg-id]");
      if (button) selectLeg(button.dataset.legId, true);
    });
  }

  function setActiveOverviewButton() {
    document.querySelectorAll(".leg-button").forEach((button) => {
      button.classList.toggle("is-active", button.dataset.legId === activeLegId);
    });
    document.querySelector(`.leg-button[data-leg-id="${activeLegId}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  function detailTemplate(leg) {
    return `
      <div class="detail-kicker">${escapeHtml(leg.dayLabel)} · Etappe ${leg.displayNumber}</div>
      <h2 id="detail-title" class="detail-title">${escapeHtml(leg.name)}</h2>
      <p class="detail-subtitle">${formatDate(leg.startTime)} · Ortszeit Mongolei</p>

      <div class="stat-grid">
        <div class="stat-card"><span>Distanz</span><strong>${formatNumber(leg.stats.distanceKm, 1)} km</strong></div>
        <div class="stat-card"><span>Dauer</span><strong>${formatDurationShort(leg.stats.durationSeconds)}</strong></div>
        <div class="stat-card"><span>Höhenmeter</span><strong>↗ ${formatNumber(leg.stats.elevationGainM)} m</strong></div>
      </div>

      <div class="section-heading"><h3>Aufgezeichnete Daten</h3><span>aus ${escapeHtml(leg.fileName)}</span></div>
      <dl class="data-list">
        ${dataRow("Start", formatTime(leg.startTime))}
        ${dataRow("Ende", formatTime(leg.endTime))}
        ${dataRow("Höhe", `${formatNumber(leg.stats.elevationMinM)}–${formatNumber(leg.stats.elevationMaxM)} m`)}
        ${dataRow("Herzfrequenz", leg.stats.heartRateAverage == null ? "nicht enthalten" : `Ø ${formatNumber(leg.stats.heartRateAverage)} bpm`)}
        ${dataRow("Trackpunkte", formatNumber(leg.stats.pointCount))}
        ${dataRow("Aktivität", leg.type || "–")}
      </dl>

      <div class="section-heading"><h3>Bilder dieser Etappe</h3><span id="media-count-${leg.id}">0 Bilder</span></div>
      <label class="upload-box" data-upload-box>
        <input class="media-input" type="file" accept="image/*" multiple hidden data-leg-id="${leg.id}" />
        <span class="upload-icon">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 16.5V19a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-2.5M12 4v11m-4-7 4-4 4 4" /></svg>
        </span>
        <span class="upload-copy"><strong>Bilder auswählen oder hier ablegen</strong><span>JPG, PNG, WebP und weitere Bildformate</span></span>
      </label>
      <div id="media-grid-${leg.id}" class="image-preview-grid"></div>
      <p id="storage-note-${leg.id}" class="storage-note">Die Bilder werden für diesen MVP nur lokal in diesem Browser gespeichert.</p>

      <button class="button button-dark" type="button" data-see-more="${leg.id}">Mehr anzeigen</button>
    `;
  }

  function formatDurationShort(seconds) {
    if (seconds == null) return "–";
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.round((seconds % 3600) / 60);
    return hours ? `${hours}h ${String(minutes).padStart(2, "0")}m` : `${minutes} Min.`;
  }

  function dataRow(label, value) {
    return `<div class="data-row"><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`;
  }

  function renderDetail(leg) {
    elements.detail.style.setProperty("--detail-color", leg.color);
    elements.detailScroll.innerHTML = detailTemplate(leg);
    elements.detailScroll.scrollTop = 0;
    bindUpload(leg.id);
    elements.detailScroll.querySelector("[data-see-more]").addEventListener("click", () => openModal(leg.id));
    void renderMedia(leg.id);
  }

  function selectLeg(id, flyToRoute = false) {
    const leg = legById.get(id);
    if (!leg) return;
    if (map?.isStyleLoaded() && activeLegId) {
      map.setFeatureState({ source: "trip-routes", id: activeLegId }, { selected: false });
    }
    activeLegId = id;
    if (map?.isStyleLoaded()) {
      map.setFeatureState({ source: "trip-routes", id }, { selected: true });
    }
    renderDetail(leg);
    setActiveOverviewButton();
    elements.detail.classList.add("is-open");
    elements.detail.setAttribute("aria-hidden", "false");
    document.body.classList.add("detail-open");
    if (flyToRoute && map) fitLeg(leg);
  }

  function closeDetail() {
    if (map?.isStyleLoaded() && activeLegId) {
      map.setFeatureState({ source: "trip-routes", id: activeLegId }, { selected: false });
    }
    activeLegId = null;
    setActiveOverviewButton();
    elements.detail.classList.remove("is-open");
    elements.detail.setAttribute("aria-hidden", "true");
    document.body.classList.remove("detail-open");
    revokeObjectUrls();
  }

  function boundsArray(bounds) {
    return [[bounds.west, bounds.south], [bounds.east, bounds.north]];
  }

  function fitLeg(leg) {
    map.fitBounds(boundsArray(leg.bounds), {
      padding: { top: 130, right: 440, bottom: 75, left: elements.overview.classList.contains("is-hidden") ? 70 : 355 },
      maxZoom: 11,
      duration: 900,
    });
  }

  function fitAll() {
    map?.fitBounds(boundsArray(data.bounds), {
      padding: { top: 130, right: activeLegId ? 440 : 80, bottom: 75, left: elements.overview.classList.contains("is-hidden") ? 80 : 355 },
      maxZoom: 8.5,
      duration: 1000,
    });
  }

  function initializeMap() {
    if (!window.maplibregl) {
      elements.mapError.querySelector("span").textContent = "Die lokale Kartenbibliothek konnte nicht gestartet werden. Bitte lade die Seite vollständig neu.";
      elements.mapError.hidden = false;
      return;
    }

    map = new maplibregl.Map({
      container: "map",
      style: "data/liberty-topo-style.json",
      center: [103.85, 46.85],
      zoom: 3.8,
      minZoom: 2,
      maxZoom: 16,
      attributionControl: {
        compact: true,
        customAttribution: '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap-Mitwirkende</a>',
      },
    });

    map.addControl(new maplibregl.NavigationControl({ showCompass: true, visualizePitch: true }), "top-right");

    map.once("style.load", () => {
      document.body.dataset.mapReady = "true";
      elements.mapError.hidden = true;

      map.addSource("trip-routes", { type: "geojson", data: data.routes });
      map.addLayer({
        id: "route-casing",
        type: "line",
        source: "trip-routes",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#ffffff",
          "line-opacity": ["case", ["boolean", ["feature-state", "selected"], false], 0.94, 0.78],
          "line-width": ["case", ["boolean", ["feature-state", "selected"], false], 10, ["boolean", ["feature-state", "hover"], false], 8, 6],
        },
      });
      map.addLayer({
        id: "route-lines",
        type: "line",
        source: "trip-routes",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": ["get", "color"],
          "line-width": ["case", ["boolean", ["feature-state", "selected"], false], 6.5, ["boolean", ["feature-state", "hover"], false], 5.5, 4],
          "line-opacity": ["case", ["boolean", ["feature-state", "selected"], false], 1, 0.92],
        },
      });
      map.addLayer({
        id: "route-hit-area",
        type: "line",
        source: "trip-routes",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#000000", "line-width": 20, "line-opacity": 0.01 },
      });

      map.on("mouseenter", "route-hit-area", (event) => {
        map.getCanvas().style.cursor = "pointer";
        const id = event.features?.[0]?.properties?.id;
        if (hoveredLegId && hoveredLegId !== id) {
          map.setFeatureState({ source: "trip-routes", id: hoveredLegId }, { hover: false });
        }
        hoveredLegId = id;
        if (id) map.setFeatureState({ source: "trip-routes", id }, { hover: true });
      });
      map.on("mouseleave", "route-hit-area", () => {
        map.getCanvas().style.cursor = "";
        if (hoveredLegId) map.setFeatureState({ source: "trip-routes", id: hoveredLegId }, { hover: false });
        hoveredLegId = null;
      });
      map.on("click", "route-hit-area", (event) => {
        const id = event.features?.[0]?.properties?.id;
        if (id) selectLeg(id, false);
      });
      fitAll();
      document.body.dataset.routeLayerReady = map.getLayer("route-lines") ? "true" : "false";
      const initialLegId = new URLSearchParams(window.location.search).get("etappe");
      if (initialLegId && legById.has(initialLegId)) {
        selectLeg(initialLegId, false);
        if (new URLSearchParams(window.location.search).get("details") === "1") openModal(initialLegId);
      }
    });



    map.on("error", (event) => {
      console.error("MapLibre:", event?.error || event);

    });
  }

  function elevationChart(leg) {
    const points = leg.profile.filter((point) => point.elevationM != null);
    if (points.length < 2) return "<p>Kein Höhenprofil verfügbar.</p>";
    const width = 620;
    const height = 190;
    const min = Math.min(...points.map((point) => point.elevationM));
    const max = Math.max(...points.map((point) => point.elevationM));
    const range = Math.max(1, max - min);
    const maxDistance = Math.max(...points.map((point) => point.distanceKm), 1);
    const coords = points.map((point) => {
      const x = (point.distanceKm / maxDistance) * width;
      const y = height - 10 - ((point.elevationM - min) / range) * (height - 25);
      return [x, y];
    });
    const line = coords.map(([x, y], index) => `${index ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
    const area = `${line} L${width},${height} L0,${height} Z`;
    return `
      <svg class="profile-chart" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-label="Höhenprofil">
        <line class="profile-baseline" x1="0" y1="${height}" x2="${width}" y2="${height}" />
        <path class="profile-area" d="${area}" />
        <path class="profile-line" d="${line}" />
      </svg>
      <div class="profile-labels"><span>0 km · ${formatNumber(min)} m</span><span>${formatNumber(maxDistance, 1)} km · max. ${formatNumber(max)} m</span></div>
    `;
  }

  function extensionRows(leg) {
    const labels = { hr: "Herzfrequenz" };
    return Object.entries(leg.extensionSummary).map(([name, summary]) => {
      if (!summary) return "";
      return dataRow(labels[name] || name, `${formatNumber(summary.min)}–${formatNumber(summary.max)} · Ø ${formatNumber(summary.average)} · ${formatNumber(summary.count)} Werte`);
    }).join("") || dataRow("Erweiterungen", "keine numerischen Erweiterungsdaten");
  }

  function openModal(id) {
    const leg = legById.get(id);
    if (!leg) return;
    elements.modalContent.style.setProperty("--detail-color", leg.color);
    elements.modalContent.innerHTML = `
      <header class="modal-header">
        <div class="detail-kicker">Vollständige GPX-Auswertung</div>
        <h2 id="modal-title" class="modal-title">${escapeHtml(leg.name)}</h2>
        <p class="detail-subtitle">${escapeHtml(leg.fileName)} · ${formatDate(leg.startTime)} bis ${formatDate(leg.endTime)}</p>
      </header>
      <div class="modal-layout">
        <div>
          <section class="modal-section">
            <h3>Höhenprofil</h3>
            ${elevationChart(leg)}
          </section>
          <section class="modal-section">
            <h3>GPX-Datei und Track</h3>
            <dl class="data-list">
              ${dataRow("Originaldatei", leg.fileName)}
              ${dataRow("Trackname", leg.name)}
              ${dataRow("Aktivitätstyp", leg.type || "–")}
              ${dataRow("Erstellt mit", leg.creator || "–")}
              ${dataRow("GPX-Version", leg.gpxVersion || "–")}
              ${dataRow("Metadaten-Zeit", formatDate(leg.metadataTime))}
              ${dataRow("Tracksegmente", formatNumber(leg.stats.segmentCount))}
              ${dataRow("Trackpunkte", formatNumber(leg.stats.pointCount))}
              ${dataRow("Kartenpunkte", formatNumber(leg.stats.renderPointCount))}
            </dl>
          </section>
        </div>
        <div>
          <section class="modal-section">
            <h3>Auswertung</h3>
            <dl class="data-list">
              ${dataRow("Distanz", `${formatNumber(leg.stats.distanceKm, 1)} km`)}
              ${dataRow("Gesamtdauer", formatDuration(leg.stats.durationSeconds))}
              ${dataRow("Niedrigster Punkt", `${formatNumber(leg.stats.elevationMinM)} m`)}
              ${dataRow("Höchster Punkt", `${formatNumber(leg.stats.elevationMaxM)} m`)}
              ${dataRow("Anstieg", `${formatNumber(leg.stats.elevationGainM)} m`)}
              ${dataRow("Abstieg", `${formatNumber(leg.stats.elevationLossM)} m`)}
              ${dataRow("Herzfrequenz min.", leg.stats.heartRateMin == null ? "–" : `${formatNumber(leg.stats.heartRateMin)} bpm`)}
              ${dataRow("Herzfrequenz max.", leg.stats.heartRateMax == null ? "–" : `${formatNumber(leg.stats.heartRateMax)} bpm`)}
              ${dataRow("Herzfrequenz Ø", leg.stats.heartRateAverage == null ? "–" : `${formatNumber(leg.stats.heartRateAverage)} bpm`)}
              ${extensionRows(leg)}
            </dl>
          </section>
          <section class="modal-section">
            <h3>Positionen</h3>
            <dl class="data-list">
              ${dataRow("Startpunkt", coordinates(leg.start))}
              ${dataRow("Endpunkt", coordinates(leg.end))}
              ${dataRow("West / Ost", `${formatNumber(leg.bounds.west, 5)}° / ${formatNumber(leg.bounds.east, 5)}°`)}
              ${dataRow("Süd / Nord", `${formatNumber(leg.bounds.south, 5)}° / ${formatNumber(leg.bounds.north, 5)}°`)}
            </dl>
          </section>
          <section class="modal-section">
            <h3>Enthaltene GPX-Felder</h3>
            <div class="field-chips">${leg.fields.map((field) => `<span class="field-chip">${escapeHtml(field)}</span>`).join("")}</div>
          </section>
        </div>
      </div>
    `;
    elements.modal.classList.add("is-open");
    elements.modal.setAttribute("aria-hidden", "false");
  }

  function closeModal() {
    elements.modal.classList.remove("is-open");
    elements.modal.setAttribute("aria-hidden", "true");
  }

  function openMediaDatabase() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open("mongolei-reise-medien", 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore("images", { keyPath: "id" });
        store.createIndex("legId", "legId", { unique: false });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function saveMedia(legId, files) {
    const images = [...files].filter((file) => file.type.startsWith("image/"));
    if (!images.length) return;
    const db = await openMediaDatabase();
    await new Promise((resolve, reject) => {
      const transaction = db.transaction("images", "readwrite");
      const store = transaction.objectStore("images");
      images.forEach((file) => store.put({
        id: `${legId}:${crypto.randomUUID()}`,
        legId,
        name: file.name,
        type: file.type,
        size: file.size,
        createdAt: Date.now(),
        blob: file,
      }));
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
    });
    db.close();
  }

  async function getMedia(legId) {
    const db = await openMediaDatabase();
    const results = await new Promise((resolve, reject) => {
      const request = db.transaction("images", "readonly").objectStore("images").index("legId").getAll(legId);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return results.sort((a, b) => a.createdAt - b.createdAt);
  }

  async function removeMedia(id) {
    const db = await openMediaDatabase();
    await new Promise((resolve, reject) => {
      const transaction = db.transaction("images", "readwrite");
      transaction.objectStore("images").delete(id);
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
    });
    db.close();
  }

  function revokeObjectUrls() {
    activeObjectUrls.forEach((url) => URL.revokeObjectURL(url));
    activeObjectUrls = [];
  }

  async function renderMedia(legId) {
    const grid = document.querySelector(`#media-grid-${legId}`);
    const count = document.querySelector(`#media-count-${legId}`);
    if (!grid || !count) return;
    revokeObjectUrls();
    try {
      const media = await getMedia(legId);
      if (!document.contains(grid)) return;
      count.textContent = `${media.length} ${media.length === 1 ? "Bild" : "Bilder"}`;
      grid.innerHTML = media.map((item) => {
        const url = URL.createObjectURL(item.blob);
        activeObjectUrls.push(url);
        return `
          <figure class="image-preview" title="${escapeHtml(item.name)}">
            <img src="${url}" alt="Hochgeladenes Bild ${escapeHtml(item.name)}" />
            <button class="image-remove" type="button" data-remove-media="${escapeHtml(item.id)}" aria-label="Bild entfernen">×</button>
          </figure>
        `;
      }).join("");
      grid.querySelectorAll("[data-remove-media]").forEach((button) => {
        button.addEventListener("click", async () => {
          await removeMedia(button.dataset.removeMedia);
          await renderMedia(legId);
        });
      });
    } catch (error) {
      const note = document.querySelector(`#storage-note-${legId}`);
      if (note) note.textContent = "Die lokale Bildablage ist in diesem Browser nicht verfügbar.";
      console.error(error);
    }
  }

  function bindUpload(legId) {
    const input = elements.detailScroll.querySelector(".media-input");
    const box = elements.detailScroll.querySelector("[data-upload-box]");
    const handleFiles = async (files) => {
      if (!files?.length) return;
      try {
        await saveMedia(legId, files);
        await renderMedia(legId);
      } catch (error) {
        const note = document.querySelector(`#storage-note-${legId}`);
        if (note) note.textContent = "Die Bilder konnten nicht gespeichert werden. Möglicherweise ist der lokale Speicher voll.";
        console.error(error);
      }
    };
    input.addEventListener("change", () => {
      void handleFiles(input.files);
      input.value = "";
    });
    ["dragenter", "dragover"].forEach((name) => box.addEventListener(name, (event) => {
      event.preventDefault();
      box.classList.add("is-dragging");
    }));
    ["dragleave", "drop"].forEach((name) => box.addEventListener(name, (event) => {
      event.preventDefault();
      box.classList.remove("is-dragging");
    }));
    box.addEventListener("drop", (event) => void handleFiles(event.dataTransfer.files));
  }

  function bindGlobalEvents() {
    elements.closeDetail.addEventListener("click", closeDetail);
    elements.toggleOverview.addEventListener("click", () => {
      elements.overview.classList.toggle("is-hidden");
      setTimeout(() => map?.resize(), 280);
    });
    elements.fitRoutes.addEventListener("click", fitAll);
    elements.modal.addEventListener("click", (event) => {
      if (event.target.closest("[data-close-modal]")) closeModal();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      if (elements.modal.classList.contains("is-open")) closeModal();
      else if (activeLegId) closeDetail();
    });
  }

  renderOverview();
  bindGlobalEvents();
  initializeMap();
})();
