// data02.js doit être chargé avant ce fichier.
// Il contient un FeatureCollection GeoJSON nommé `data02`.

const RAW_GEOJSON =
    typeof data02 !== "undefined" && data02 && Array.isArray(data02.features)
        ? data02
        : null;

function mapGeoStatus(statuBrut) {
    // On ramène tous les statuts à seulement deux valeurs :
    // - "approuve"     : APPROUVE, LOTISSEMENT APPROUVE, etc.
    // - "non_approuve" : NON APPROUVE, ou tout autre texte
    const s = (statuBrut || "").toString().toLowerCase().trim();

    // Cas explicite "non approuvé"
    if (s.includes("non") && s.includes("approuv")) {
        return "non_approuve";
    }

    if (s.includes("approuv")) {
        return "approuve";
    }

    return "non_approuve";
}

function computeFeatureCenter(feature) {
    const geom = feature && feature.geometry;
    if (!geom || !geom.coordinates) {
        return [7.54, -5.55]; // fallback centre Côte d'Ivoire
    }

    let sumLat = 0;
    let sumLng = 0;
    let count = 0;

    if (geom.type === "Polygon") {
        const rings = geom.coordinates;
        if (rings[0]) {
            rings[0].forEach((coord) => {
                const lng = coord[0];
                const lat = coord[1];
                if (typeof lat === "number" && typeof lng === "number") {
                    sumLat += lat;
                    sumLng += lng;
                    count += 1;
                }
            });
        }
    } else if (geom.type === "MultiPolygon") {
        geom.coordinates.forEach((poly) => {
            if (poly[0]) {
                poly[0].forEach((coord) => {
                    const lng = coord[0];
                    const lat = coord[1];
                    if (typeof lat === "number" && typeof lng === "number") {
                        sumLat += lat;
                        sumLng += lng;
                        count += 1;
                    }
                });
            }
        });
    }

    if (!count) {
        return [7.54, -5.55];
    }

    return [sumLat / count, sumLng / count];
}

// Construction de la liste des "lotissements" à partir du GeoJSON
const LOTISSEMENTS = RAW_GEOJSON
    ? RAW_GEOJSON.features.map((f, index) => {
        const props = f.properties || {};
        const centre = computeFeatureCenter(f);

        // Statut normalisé à partir de MCLU_statu (prioritaire) ou DWG_Approb
        const rawStatus = props.MCLU_statu || props.DWG_Approb || "";
        const statut = mapGeoStatus(rawStatus);

        const dwgLotiss = (props.dwg_lotiss != null ? String(props.dwg_lotiss).trim() : "") || (props.DWG_Lotiss != null ? String(props.DWG_Lotiss).trim() : "");
        return {
            id: props.id != null ? props.id : index + 1,
            ref: props.MCLU_num_3 || props.DWG_Lot || `LOT-${index + 1}`,
            intitulé:
                props.MCLU_lotis ||
                props.DWG_Lotiss ||
                props.DWG_Nom ||
                "Lotissement",
            commune: props.MCLU_Commu || "",
            region: "", // pas d'info de région dans ce fichier
            statut, // valeur normalisée: 'approuve', 'en_cours', 'rejete' ou ''
            surfaceHa: props.MCLU_Super || null,
            nbParcelles: null,
            demandeur:
                props.MCLU_NomDe || props.MCLU_NomSo || props.DWG_Nom || "",
            centre,
            _feature: f,
            _rawStatus: rawStatus,
            _ilot: props.DWG_Ilot || null,
            _lot: props.DWG_Lot || null,
            _dwg_lotiss: dwgLotiss,
        };
    })
    : [
        // Fallback de démonstration si data02.js n'est pas chargé
        {
            id: 1,
            ref: "LOT-ABJ-001",
            intitulé: "Lotissement résidentiel Riviera 4",
            commune: "Cocody",
            region: "Abidjan",
            statut: "approuve",
            surfaceHa: 45.2,
            nbParcelles: 520,
            demandeur: "Société Immobilière A",
            centre: [5.351, -3.974],
            _feature: null,
            _dwg_lotiss: "",
        },
    ];

let map;
let markersLayer;
let polygonsLayer;
let digitizedLayer;
let currentSelectedId = null;
let baseLayers;
let regionsLayer;
let communesLayer;
let highlightedSpLayer = null;
let spLayersByName = {};
let allSpLayers = [];

// Numérisation de parcelles : données créées par l'utilisateur (s'alimente en temps réel)
let PARCELLES_NUMERISEES = [];
let digitizeMode = false;
let currentDigitizePoints = [];
let tempDigitizeMarkers = [];
let tempDigitizeLine = null;
let digitizeClickHandler = null;
let numerisationCounter = 0;
let pendingDigitizeGeometry = null;
let pendingEditFeature = null;
let editingFeatureId = null;
let editingFeatureLayer = null;

function initMap() {
    map = L.map("map", {
        zoomControl: true,
    }).setView([7.54, -5.55], 7); // Centre approximatif Côte d'Ivoire

    // Différents fonds de carte
    const osmStd = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution:
            '&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a> contributors',
    });

    const osmTopo = L.tileLayer("https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png", {
        maxZoom: 17,
        attribution:
            'Map data: &copy; <a href="https://www.openstreetmap.org/">OSM</a> contributors, <a href="https://viewfinderpanoramas.org">SRTM</a> | Map style: &copy; <a href="https://opentopomap.org">OpenTopoMap</a>',
    });

    const osmHot = L.tileLayer("https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution:
            '&copy; <a href="https://www.openstreetmap.org/">OSM</a> contributors, Tiles style by <a href="https://www.hotosm.org/">Humanitarian OpenStreetMap Team</a>',
    });

    const esriSat = L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        {
            maxZoom: 19,
            attribution:
                "Tiles &copy; Esri &mdash; Source: Esri, i-cubed, USDA, USGS, AEX, GeoEye, Getmapping, Aerogrid, IGN, IGP, UPR-EGP, and the GIS User Community",
        }
    );

    // Fond par défaut
    osmStd.addTo(map);

    // Couches vectorielles (points de repère supprimés)
    markersLayer = L.layerGroup();
    polygonsLayer = L.layerGroup().addTo(map);
    regionsLayer = L.layerGroup().addTo(map);
    communesLayer = L.layerGroup().addTo(map);
    digitizedLayer = L.layerGroup().addTo(map);

    baseLayers = {
        "OSM standard": osmStd,
        "OSM humanitaire": osmHot,
        "OSM topographique": osmTopo,
        "Satellite ESRI": esriSat,
    };

    const overlays = {
        Parcelles: polygonsLayer,
        "Parcelles numérisées": digitizedLayer,
        "Sous-préfectures": communesLayer,
        Régions: regionsLayer,
    };

    // Contrôle pour changer de fond de carte et activer/désactiver les couches
    L.control
        .layers(baseLayers, overlays, {
            position: "topright",
            collapsed: true,
        })
        .addTo(map);
}

function statutToColor(statut) {
    switch (statut) {
        case "approuve":
            return "#22c55e";
        case "non_approuve":
            return "#2563eb";
        default:
            return "#64748b";
    }
}

function pointInPolygon(lngLat, geom) {
    const [lng, lat] = lngLat;
    const rings = [];
    if (geom.type === "Polygon" && geom.coordinates) {
        rings.push(geom.coordinates[0]);
    } else if (geom.type === "MultiPolygon" && geom.coordinates) {
        geom.coordinates.forEach((p) => rings.push(p[0]));
    }
    let inside = false;
    for (const ring of rings) {
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const [xi, yi] = ring[i];
            const [xj, yj] = ring[j];
            if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
        }
    }
    return inside;
}

function getFeatureCenter(feature) {
    if (!feature || !feature.geometry || !feature.geometry.coordinates) return null;
    const geom = feature.geometry;
    let sumLng = 0, sumLat = 0, n = 0;
    if (geom.type === "Polygon" && geom.coordinates[0]) {
        geom.coordinates[0].forEach((c) => {
            sumLng += c[0];
            sumLat += c[1];
            n++;
        });
    } else if (geom.type === "MultiPolygon") {
        geom.coordinates.forEach((p) => {
            if (p[0]) p[0].forEach((c) => {
                sumLng += c[0];
                sumLat += c[1];
                n++;
            });
        });
    }
    return n ? [sumLng / n, sumLat / n] : null;
}

function addFeatureCollectionToLayer(featureCollection, targetLayer, style) {
    if (!featureCollection || featureCollection.type !== "FeatureCollection" || !targetLayer) return;
    const baseStyle = style || { color: "#4b5563", weight: 1, fill: false };
    const geoLayer = L.geoJSON(featureCollection, {
        style: () => baseStyle,
    });
    geoLayer.eachLayer((l) => targetLayer.addLayer(l));
}

function addGeometryCollectionToLayer(geoCollection, targetLayer, style, onLayerClick) {
    if (!geoCollection || geoCollection.type !== "GeometryCollection" || !targetLayer) return;

    const baseStyle = style || {
        color: "#4b5563",
        weight: 1,
        fill: false,
    };

    function addPolygon(latlngs) {
        if (!latlngs.length) return;
        const layer = L.polygon(latlngs, baseStyle);
        if (typeof onLayerClick === "function") {
            layer.on("click", () => onLayerClick(layer));
        }
        layer.addTo(targetLayer);
    }

    geoCollection.geometries.forEach((geom) => {
        if (!geom || !geom.coordinates) return;

        if (geom.type === "Polygon") {
            const latlngs = geom.coordinates.map((ring) =>
                ring.map((coord) => [coord[1], coord[0]])
            );
            addPolygon(latlngs);
        } else if (geom.type === "MultiPolygon") {
            geom.coordinates.forEach((poly) => {
                if (poly && poly[0]) {
                    const latlngs = poly[0].map((coord) => [coord[1], coord[0]]);
                    addPolygon(latlngs);
                }
            });
        }
    });
}

function highlightAndZoomToSp(layer) {
    if (!map || !layer) return;
    if (highlightedSpLayer && highlightedSpLayer !== layer) {
        highlightedSpLayer.setStyle({ color: "#6b7280", weight: 1, fill: false });
    }
    highlightedSpLayer = layer;
    // N'afficher que cette sous-préfecture (masquer les autres)
    if (communesLayer) {
        communesLayer.clearLayers();
        communesLayer.addLayer(layer);
    }
    layer.setStyle({ color: "#eab308", weight: 3, fill: false });
    if (layer.bringToFront) layer.bringToFront();
    const bounds = layer.getBounds ? layer.getBounds() : null;
    if (bounds) {
        map.fitBounds(bounds, { padding: [40, 40], maxZoom: 14 });
    }
}

function clearSpHighlight() {
    if (highlightedSpLayer) {
        highlightedSpLayer.setStyle({ color: "#6b7280", weight: 1, fill: false });
        highlightedSpLayer = null;
    }
}

function showAllSpLayers() {
    if (!communesLayer) return;
    communesLayer.clearLayers();
    allSpLayers.forEach((l) => communesLayer.addLayer(l));
}

function onRegionClick(regionLayer) {
    if (!map || !regionLayer) return;
    clearSpHighlight();
    if (regionLayer.feature) {
        const regionGeometry = regionLayer.feature.geometry;
        if (!regionGeometry) return;
        communesLayer.clearLayers();
        allSpLayers.forEach((spLayer) => {
            const center = getFeatureCenter(spLayer.feature);
            if (center && pointInPolygon(center, regionGeometry)) {
                communesLayer.addLayer(spLayer);
            }
        });
        const regionName = regionLayer.feature.properties && regionLayer.feature.properties.REGION;
        renderRegionsLayer(regionName);
    }
    const bounds = regionLayer.getBounds();
    if (bounds) map.fitBounds(bounds, { padding: [40, 40], maxZoom: 10 });
}

function renderRegionsLayer(onlyRegionName) {
    if (!regionsLayer) return;
    regionsLayer.clearLayers();

    if (typeof region !== "undefined" && region && region.type === "FeatureCollection" && region.features) {
        const featuresToAdd = onlyRegionName
            ? region.features.filter((f) => (f.properties && f.properties.REGION) === onlyRegionName)
            : region.features;
        const geoLayer = L.geoJSON({ type: "FeatureCollection", features: featuresToAdd }, {
            style: { color: "#ea580c", weight: 1, fill: false },
            onEachFeature: (feature, layer) => {
                layer.on("click", () => onRegionClick(layer));
            },
        });
        geoLayer.eachLayer((l) => regionsLayer.addLayer(l));
    } else if (typeof data00 !== "undefined" && data00 && data00.type === "GeometryCollection") {
        addGeometryCollectionToLayer(data00, regionsLayer, {
            color: "#ea580c",
            weight: 1,
            fill: false,
        }, (layer) => {
            regionsLayer.clearLayers();
            regionsLayer.addLayer(layer);
            clearSpHighlight();
            const latlngs = layer.getLatLngs && layer.getLatLngs()[0];
            if (latlngs && latlngs.length) {
                const ring = latlngs.map((ll) => [ll.lng, ll.lat]);
                const regionGeometry = { type: "Polygon", coordinates: [ring] };
                communesLayer.clearLayers();
                allSpLayers.forEach((spLayer) => {
                    const center = getFeatureCenter(spLayer.feature);
                    if (center && pointInPolygon(center, regionGeometry)) {
                        communesLayer.addLayer(spLayer);
                    }
                });
            }
            if (map && layer.getBounds) {
                map.fitBounds(layer.getBounds(), { padding: [40, 40], maxZoom: 10 });
            }
        });
    }
}

function renderContextLayers() {
    // Couche "region" (régions) : afficher toutes les régions au départ
    renderRegionsLayer();

    // Couche "sp" (sous-préfectures) : clic = zoom + surbrillance jaune
    if (communesLayer) {
        communesLayer.clearLayers();
        spLayersByName = {};
        highlightedSpLayer = null;

        if (typeof sp !== "undefined" && sp && sp.type === "FeatureCollection" && sp.features) {
            allSpLayers = [];
            const geoLayer = L.geoJSON(sp, {
                style: { color: "#6b7280", weight: 1, fill: false },
                onEachFeature: (feature, layer) => {
                    allSpLayers.push(layer);
                    const name = (feature.properties && (feature.properties["SOUS-PREFE"] || feature.properties.DEPARTEMEN)) || "";
                    if (name) spLayersByName[name] = layer;
                    layer.on("click", () => highlightAndZoomToSp(layer));
                },
            });
            geoLayer.eachLayer((l) => communesLayer.addLayer(l));
        } else if (typeof data01 !== "undefined" && data01 && data01.type === "GeometryCollection") {
            addGeometryCollectionToLayer(data01, communesLayer, {
                color: "#6b7280",
                weight: 1,
                fill: false,
            });
        }
    }
}

function clearTempDigitize() {
    tempDigitizeMarkers.forEach((m) => map.removeLayer(m));
    tempDigitizeMarkers = [];
    if (tempDigitizeLine && map.hasLayer(tempDigitizeLine)) {
        map.removeLayer(tempDigitizeLine);
    }
    tempDigitizeLine = null;
    currentDigitizePoints = [];
}

function exitDigitizeMode() {
    digitizeMode = false;
    clearTempDigitize();
    if (digitizeClickHandler && map) {
        map.off("click", digitizeClickHandler);
        digitizeClickHandler = null;
    }
    const btn = document.getElementById("btn-numeriser");
    const state = document.getElementById("digitize-state");
    const hint = document.getElementById("digitize-hint");
    if (btn) btn.style.display = "";
    if (state) state.style.display = "none";
    if (hint) hint.textContent = "Cliquez sur la carte pour ajouter des points";
}

function addDigitizePoint(e) {
    const latlng = e.latlng;
    currentDigitizePoints.push([latlng.lat, latlng.lng]);
    const marker = L.circleMarker(latlng, {
        radius: 5,
        color: "#059669",
        weight: 2,
        fillColor: "#10b981",
        fillOpacity: 0.9,
    }).addTo(map);
    tempDigitizeMarkers.push(marker);
    if (currentDigitizePoints.length > 1) {
        if (tempDigitizeLine && map.hasLayer(tempDigitizeLine)) map.removeLayer(tempDigitizeLine);
        tempDigitizeLine = L.polyline(currentDigitizePoints.map((p) => [p[0], p[1]]), {
            color: "#059669",
            weight: 2,
            dashArray: "5,5",
        }).addTo(map);
    }
    const hint = document.getElementById("digitize-hint");
    if (hint) hint.textContent = currentDigitizePoints.length + " point(s). Cliquez pour ajouter, ou Terminer pour fermer la parcelle.";
}

function getParcelleLayerById(featureId) {
    if (!digitizedLayer) return null;
    let found = null;
    digitizedLayer.eachLayer((layer) => {
        if (layer.feature && layer.feature.id === featureId) found = layer;
    });
    return found;
}

function buildPopupContentParcelleNumerisee(feature) {
    const p = feature.properties || {};
    const ref = p.ref || feature.id || "";
    let html = "<strong>" + ref + "</strong><br>";
    if (p.lotissement) html += "Lotissement: " + p.lotissement + "<br>";
    if (p.demandeur) html += "Demandeur: " + p.demandeur + "<br>";
    html += '<div class="popup-actions" style="margin-top:0.5rem;display:flex;flex-direction:column;gap:0.25rem;">';
    html += '<button type="button" class="btn-popup-edit" data-action="info" data-id="' + (feature.id || "") + '">Modifier les infos</button>';
    html += '<button type="button" class="btn-popup-edit" data-action="geometry" data-id="' + (feature.id || "") + '">Modifier la géométrie</button>';
    html += "</div>";
    return html;
}

function openModalForEditInfo(featureId) {
    const layer = getParcelleLayerById(featureId);
    if (!layer || !layer.feature) return;
    editingFeatureId = featureId;
    editingFeatureLayer = layer;
    const p = layer.feature.properties || {};
    document.getElementById("num-ref").value = p.ref || "";
    document.getElementById("num-lotissement").value = p.lotissement || "";
    document.getElementById("num-commune").value = p.commune || "";
    document.getElementById("num-demandeur").value = p.demandeur || "";
    document.getElementById("num-statut").value = p.statut || "non_approuve";
    document.getElementById("num-ilot").value = p.ilot || "";
    document.getElementById("num-lot").value = p.lot || "";
    document.getElementById("num-remarques").value = p.remarques || "";
    const box = document.getElementById("box-modification-parcelle");
    if (box) {
        box.style.display = "block";
        box.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
}

function startEditParcelleGeometry(featureId) {
    const layer = getParcelleLayerById(featureId);
    if (!layer || !layer.feature) return;
    const feature = layer.feature;
    pendingEditFeature = feature;
    digitizedLayer.removeLayer(layer);
    const idx = PARCELLES_NUMERISEES.findIndex((f) => f.id === feature.id);
    if (idx !== -1) PARCELLES_NUMERISEES.splice(idx, 1);
    const ring = feature.geometry && feature.geometry.coordinates && feature.geometry.coordinates[0];
    if (!ring || ring.length < 3) return;
    currentDigitizePoints = ring.slice(0, -1).map((c) => [c[1], c[0]]);
    clearTempDigitize();
    currentDigitizePoints.forEach((p) => {
        const marker = L.circleMarker(p, {
            radius: 5,
            color: "#059669",
            weight: 2,
            fillColor: "#10b981",
            fillOpacity: 0.9,
        }).addTo(map);
        tempDigitizeMarkers.push(marker);
    });
    if (currentDigitizePoints.length > 1) {
        tempDigitizeLine = L.polyline(currentDigitizePoints, {
            color: "#059669",
            weight: 2,
            dashArray: "5,5",
        }).addTo(map);
    }
    digitizeMode = true;
    document.getElementById("btn-numeriser").style.display = "none";
    document.getElementById("digitize-state").style.display = "inline-flex";
    document.getElementById("digitize-hint").textContent = "Modification de la géométrie. Ajoutez des points ou cliquez Terminer.";
    digitizeClickHandler = (e) => addDigitizePoint(e);
    map.on("click", digitizeClickHandler);
}

function openModalParcelleNumerisee(ring, latlngs, existingProps) {
    pendingDigitizeGeometry = { ring, latlngs };
    if (!existingProps) {
        numerisationCounter += 1;
        const refInput = document.getElementById("num-ref");
        if (refInput) refInput.value = "NUM-" + numerisationCounter;
        document.getElementById("num-lotissement").value = "";
        document.getElementById("num-commune").value = "";
        document.getElementById("num-demandeur").value = "";
        document.getElementById("num-statut").value = "non_approuve";
        document.getElementById("num-ilot").value = "";
        document.getElementById("num-lot").value = "";
        document.getElementById("num-remarques").value = "";
    } else {
        const p = existingProps;
        document.getElementById("num-ref").value = p.ref || "";
        document.getElementById("num-lotissement").value = p.lotissement || "";
        document.getElementById("num-commune").value = p.commune || "";
        document.getElementById("num-demandeur").value = p.demandeur || "";
        document.getElementById("num-statut").value = p.statut || "non_approuve";
        document.getElementById("num-ilot").value = p.ilot || "";
        document.getElementById("num-lot").value = p.lot || "";
        document.getElementById("num-remarques").value = p.remarques || "";
    }
    const box = document.getElementById("box-modification-parcelle");
    if (box) {
        box.style.display = "block";
        box.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
}

function closeModalParcelleNumerisee() {
    pendingDigitizeGeometry = null;
    pendingEditFeature = null;
    editingFeatureId = null;
    editingFeatureLayer = null;
    const box = document.getElementById("box-modification-parcelle");
    if (box) box.style.display = "none";
}

function saveParcelleNumeriseeFromForm() {
    const ref = (document.getElementById("num-ref") && document.getElementById("num-ref").value.trim()) || "NUM-" + numerisationCounter;
    const lotissement = document.getElementById("num-lotissement") ? document.getElementById("num-lotissement").value.trim() : "";
    const commune = document.getElementById("num-commune") ? document.getElementById("num-commune").value.trim() : "";
    const demandeur = document.getElementById("num-demandeur") ? document.getElementById("num-demandeur").value.trim() : "";
    const statut = document.getElementById("num-statut") ? document.getElementById("num-statut").value : "non_approuve";
    const ilot = document.getElementById("num-ilot") ? document.getElementById("num-ilot").value.trim() : "";
    const lot = document.getElementById("num-lot") ? document.getElementById("num-lot").value.trim() : "";
    const remarques = document.getElementById("num-remarques") ? document.getElementById("num-remarques").value.trim() : "";
    const props = { ref, lotissement, commune, demandeur, statut, ilot: ilot || undefined, lot: lot || undefined, remarques: remarques || undefined };

    if (editingFeatureId && editingFeatureLayer) {
        const feature = editingFeatureLayer.feature;
        feature.properties = { ...feature.properties, ...props, id: feature.id, source: "numerisation" };
        const idx = PARCELLES_NUMERISEES.findIndex((f) => f.id === feature.id);
        if (idx !== -1) PARCELLES_NUMERISEES[idx].properties = feature.properties;
        editingFeatureLayer.bindPopup(buildPopupContentParcelleNumerisee(feature));
        closeModalParcelleNumerisee();
        return;
    }

    if (!pendingDigitizeGeometry || !digitizedLayer) return;
    const id = pendingEditFeature ? pendingEditFeature.id : "numerise-" + numerisationCounter;
    const feature = {
        type: "Feature",
        id,
        properties: { ...props, id, source: "numerisation" },
        geometry: { type: "Polygon", coordinates: [pendingDigitizeGeometry.ring] },
    };
    if (pendingEditFeature) {
        PARCELLES_NUMERISEES.push(feature);
        pendingEditFeature = null;
    } else {
        PARCELLES_NUMERISEES.push(feature);
    }
    const color = statutToColor(statut);
    const poly = L.polygon(pendingDigitizeGeometry.latlngs, {
        color,
        weight: 2,
        fillColor: color,
        fillOpacity: 0.25,
    }).addTo(digitizedLayer);
    poly.feature = feature;
    poly.bindPopup(buildPopupContentParcelleNumerisee(feature));
    closeModalParcelleNumerisee();
}

function finishDigitizePolygon() {
    if (currentDigitizePoints.length < 3) {
        alert("Ajoutez au moins 3 points pour créer une parcelle.");
        return;
    }
    const ring = currentDigitizePoints.map((p) => [p[1], p[0]]);
    ring.push(ring[0]);
    const latlngs = currentDigitizePoints.map((p) => [p[0], p[1]]);
    exitDigitizeMode();
    openModalParcelleNumerisee(ring, latlngs);
}

function setupDigitizeUI() {
    const btnNumeriser = document.getElementById("btn-numeriser");
    const digitizeState = document.getElementById("digitize-state");
    const btnTerminer = document.getElementById("btn-terminer-parcelle");
    const btnAnnuler = document.getElementById("btn-annuler-parcelle");
    if (!btnNumeriser || !map) return;

    btnNumeriser.addEventListener("click", () => {
        if (digitizeMode) return;
        digitizeMode = true;
        currentDigitizePoints = [];
        clearTempDigitize();
        btnNumeriser.style.display = "none";
        digitizeState.style.display = "inline-flex";
        document.getElementById("digitize-hint").textContent = "Cliquez sur la carte pour ajouter des points";
        digitizeClickHandler = (e) => addDigitizePoint(e);
        map.on("click", digitizeClickHandler);
    });

    if (btnTerminer) btnTerminer.addEventListener("click", finishDigitizePolygon);
    if (btnAnnuler) btnAnnuler.addEventListener("click", exitDigitizeMode);

    const formParcelle = document.getElementById("form-parcelle-numerisee");
    if (formParcelle) {
        formParcelle.addEventListener("submit", (e) => {
            e.preventDefault();
            saveParcelleNumeriseeFromForm();
        });
    }
    const btnAnnulerModif = document.getElementById("btn-annuler-modification");
    if (btnAnnulerModif) btnAnnulerModif.addEventListener("click", closeModalParcelleNumerisee);
    document.addEventListener("click", (e) => {
        if (e.target && e.target.classList && e.target.classList.contains("btn-popup-edit")) {
            const action = e.target.getAttribute("data-action");
            const id = e.target.getAttribute("data-id");
            if (id && action === "info") openModalForEditInfo(id);
            else if (id && action === "geometry") startEditParcelleGeometry(id);
        }
    });
}

function getParcellesNumeriseesGeoJSON() {
    return {
        type: "FeatureCollection",
        features: PARCELLES_NUMERISEES.map((f) => ({ ...f })),
    };
}

function renderLotissementsOnMap(lotis) {
    polygonsLayer.clearLayers();

    const bounds = [];

    lotis.forEach((lot) => {
        const color = statutToColor(lot.statut);
        const [lat, lng] = lot.centre;

        // Polygone réel issu du GeoJSON (si disponible)
        if (lot._feature && lot._feature.geometry) {
            const geom = lot._feature.geometry;
            let latlngs = [];

            if (geom.type === "Polygon") {
                latlngs = geom.coordinates.map((ring) =>
                    ring.map((coord) => [coord[1], coord[0]])
                );
            } else if (geom.type === "MultiPolygon") {
                latlngs = geom.coordinates.map((poly) =>
                    poly[0].map((coord) => [coord[1], coord[0]])
                );
            }

            if (latlngs.length) {
                const poly = L.polygon(latlngs, {
                    color,
                    weight: 1,
                    fillColor: color,
                    fillOpacity: 0.2,
                }).addTo(polygonsLayer);

                // On mémorise les bounds et la géométrie pour pouvoir zoomer et surligner la parcelle
                lot._bounds = poly.getBounds();
                lot._poly = poly;

                poly.on("click", () => {
                    selectLotissement(lot.id, true);
                });
            } else {
                lot._bounds = null;
                lot._poly = null;
            }
        }

        bounds.push([lat, lng]);
    });

    if (bounds.length > 0) {
        map.fitBounds(bounds, { padding: [40, 40] });
    }
}

function formatStatut(statut) {
    if (statut === "approuve") return "Approuvé";
    if (statut === "non_approuve") return "Non approuvé";
    return statut;
}

function buildTableRow(lot) {
    const tr = document.createElement("tr");
    tr.dataset.id = lot.id;
    tr.innerHTML = `
    <td>${lot.ref}</td>
    <td>${lot.intitulé}</td>
    <td>${lot.commune}</td>
    <td>${lot.region}</td>
    <td>
      <span class="status-pill status-${lot.statut}">
        ${formatStatut(lot.statut)}
      </span>
    </td>
  `;
    tr.addEventListener("click", () => {
        selectLotissement(lot.id, true);
    });
    return tr;
}

function renderTable(lotis) {
    const tbody = document.getElementById("results-body");
    if (tbody) {
        tbody.innerHTML = "";
        lotis.forEach((lot) => {
            tbody.appendChild(buildTableRow(lot));
        });
    }
    const resultCount = document.getElementById("result-count");
    if (resultCount) {
        resultCount.textContent =
            lotis.length + (lotis.length > 1 ? " résultats" : " résultat");
    }
}

function updateDetailPanel(lot) {
    const panel = document.getElementById("detail-panel");
    if (!panel) return;
    if (!lot) {
        panel.innerHTML = `
      <h3>INFORMATION DE LA PARCELLE</h3>
      <p>Sélectionnez un lotissement sur la carte.</p>
    `;
        return;
    }

    panel.innerHTML = `
    <h3>INFORMATION DE LA PARCELLE</h3>
    <div class="detail-row">
      <span class="detail-label">LOTISSEMENT</span>
      <span class="detail-value">${lot.intitulé}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">Ilot</span>
      <span class="detail-value">${lot._ilot ?? ""}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">Lot</span>
      <span class="detail-value">${lot._lot ?? ""}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">Commune</span>
      <span class="detail-value">${lot.commune}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">Région</span>
      <span class="detail-value">${lot.region}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">Statut</span>
      <span class="detail-value">${formatStatut(lot.statut)}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">Surface</span>
      <span class="detail-value">${lot.surfaceHa} ha</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">Nombre de parcelles</span>
      <span class="detail-value">${lot.nbParcelles}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">Demandeur</span>
      <span class="detail-value">${lot.demandeur}</span>
    </div>
  `;
}

function selectLotissement(id, centerMap = false) {
    currentSelectedId = id;

    // Mise à jour de la ligne active (si le tableau existe)
    const resultsBody = document.getElementById("results-body");
    if (resultsBody) {
        resultsBody.querySelectorAll("tr").forEach((tr) => {
            tr.classList.toggle("active", Number(tr.dataset.id) === id);
        });
    }

    const lot = LOTISSEMENTS.find((l) => l.id === id);
    if (!lot) return;

    // Réinitialise le style de toutes les géométries
    LOTISSEMENTS.forEach((l) => {
        if (l._poly) {
            const baseColor = statutToColor(l.statut);
            l._poly.setStyle({
                color: baseColor,
                weight: 1,
                fillColor: baseColor,
                fillOpacity: 0.2,
            });
        }
    });

    // Met en évidence la parcelle sélectionnée avec un contour rouge
    if (lot._poly) {
        lot._poly.setStyle({
            color: "#ef4444", // rouge
            weight: 3,
            fillColor: statutToColor(lot.statut),
            fillOpacity: 0.35,
        });
        if (lot._poly.bringToFront) {
            lot._poly.bringToFront();
        }
    }

    updateDetailPanel(lot);

    if (centerMap && map) {
        // Si on connaît les bounds du polygone, on zoome dessus, sinon on centre sur le point
        if (lot._bounds) {
            map.fitBounds(lot._bounds, { padding: [40, 40], maxZoom: 18 });
        } else {
            const [lat, lng] = lot.centre;
            map.setView([lat, lng], 18, { animate: true });
        }
    }
}

function populateGeoFilters() {
    // Régions : depuis la couche "region" si disponible, sinon depuis les lotissements
    let regions = [];
    if (typeof region !== "undefined" && region && region.features) {
        regions = [...new Set(region.features.map((f) => (f.properties && f.properties.REGION) || "").filter(Boolean))].sort();
    }
    if (regions.length === 0) {
        regions = [...new Set(LOTISSEMENTS.map((l) => l.region).filter(Boolean))].sort();
    }

    // Sous-préfectures : depuis la couche "sp" si disponible, sinon depuis les lotissements
    let sousPrefs = [];
    if (typeof sp !== "undefined" && sp && sp.features) {
        sousPrefs = [...new Set(sp.features.map((f) => (f.properties && (f.properties["SOUS-PREFE"] || f.properties.DEPARTEMEN)) || "").filter(Boolean))].sort();
    }
    if (sousPrefs.length === 0) {
        sousPrefs = [...new Set(LOTISSEMENTS.map((l) => l.commune).filter(Boolean))].sort();
    }

    // Lotissements : depuis le champ dwg_lotiss de la couche data02
    let lotissements = [];
    if (RAW_GEOJSON && RAW_GEOJSON.features) {
        lotissements = [...new Set(RAW_GEOJSON.features.map((f) => {
            const p = f.properties || {};
            return p.dwg_lotiss != null ? String(p.dwg_lotiss).trim() : (p.DWG_Lotiss != null ? String(p.DWG_Lotiss).trim() : "");
        }).filter(Boolean))].sort();
    }
    if (lotissements.length === 0) {
        lotissements = [...new Set(LOTISSEMENTS.map((l) => l.intitulé).filter(Boolean))].sort();
    }

    const regionEl = document.getElementById("geo-region");
    const sousPrefEl = document.getElementById("geo-sousprefecture");
    const lotissementEl = document.getElementById("geo-lotissement");
    const ilotEl = document.getElementById("geo-ilot");
    const lotEl = document.getElementById("geo-lot");

    if (regionEl) {
        regions.forEach((r) => {
            const opt = document.createElement("option");
            opt.value = r;
            opt.textContent = r;
            regionEl.appendChild(opt);
        });
    }
    if (sousPrefEl) {
        sousPrefs.forEach((s) => {
            const opt = document.createElement("option");
            opt.value = s;
            opt.textContent = s;
            sousPrefEl.appendChild(opt);
        });
    }
    if (lotissementEl) {
        lotissements.forEach((l) => {
            const opt = document.createElement("option");
            opt.value = l;
            opt.textContent = l;
            lotissementEl.appendChild(opt);
        });
    }

    updateSousPrefDropdownByRegion();
    updateIlotDropdownByLotissement();
    updateLotDropdownByIlot();
}

function matchLotissement(l, lotissementName) {
    if (!lotissementName) return true;
    return (l.intitulé || "") === lotissementName || (l._dwg_lotiss || "") === lotissementName;
}

function updateIlotDropdownByLotissement() {
    const lotissementEl = document.getElementById("geo-lotissement");
    const ilotEl = document.getElementById("geo-ilot");
    if (!ilotEl) return;

    const lotissement = lotissementEl ? lotissementEl.value.trim() : "";
    let base = LOTISSEMENTS;
    if (lotissement) {
        base = LOTISSEMENTS.filter((l) => matchLotissement(l, lotissement));
    }
    const ilots = [...new Set(base.map((l) => (l._ilot != null ? String(l._ilot).trim() : "")).filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b)));

    ilotEl.innerHTML = "";
    const optTous = document.createElement("option");
    optTous.value = "";
    optTous.textContent = "Tous";
    ilotEl.appendChild(optTous);
    ilots.forEach((v) => {
        const opt = document.createElement("option");
        opt.value = v;
        opt.textContent = v;
        ilotEl.appendChild(opt);
    });

    updateLotDropdownByIlot();
}

function updateLotDropdownByIlot() {
    const lotissementEl = document.getElementById("geo-lotissement");
    const ilotEl = document.getElementById("geo-ilot");
    const lotEl = document.getElementById("geo-lot");
    if (!lotEl) return;

    const lotissement = lotissementEl ? lotissementEl.value.trim() : "";
    const ilot = ilotEl ? ilotEl.value.trim() : "";

    let base = LOTISSEMENTS;
    if (lotissement) {
        base = base.filter((l) => matchLotissement(l, lotissement));
    }
    if (ilot) {
        base = base.filter((l) => (l._ilot != null ? String(l._ilot).trim() : "") === ilot);
    }
    const lots = [...new Set(base.map((l) => (l._lot != null ? String(l._lot).trim() : "")).filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b)));

    lotEl.innerHTML = "";
    const optTous = document.createElement("option");
    optTous.value = "";
    optTous.textContent = "Tous";
    lotEl.appendChild(optTous);
    lots.forEach((v) => {
        const opt = document.createElement("option");
        opt.value = v;
        opt.textContent = v;
        lotEl.appendChild(opt);
    });
}

function updateSousPrefDropdownByRegion() {
    const regionEl = document.getElementById("geo-region");
    const sousPrefEl = document.getElementById("geo-sousprefecture");
    if (!sousPrefEl) return;

    const regionName = regionEl ? regionEl.value.trim() : "";
    let sousPrefNames = [];

    if (regionName && typeof region !== "undefined" && region && region.type === "FeatureCollection" && region.features && allSpLayers.length > 0) {
        const regionFeature = region.features.find((f) => (f.properties && f.properties.REGION) === regionName);
        if (regionFeature && regionFeature.geometry) {
            const regionGeometry = regionFeature.geometry;
            allSpLayers.forEach((spLayer) => {
                const center = getFeatureCenter(spLayer.feature);
                if (center && pointInPolygon(center, regionGeometry)) {
                    const name = (spLayer.feature.properties && (spLayer.feature.properties["SOUS-PREFE"] || spLayer.feature.properties.DEPARTEMEN)) || "";
                    if (name) sousPrefNames.push(name);
                }
            });
            sousPrefNames = [...new Set(sousPrefNames)].sort();
        }
    }

    if (sousPrefNames.length === 0) {
        sousPrefNames = Object.keys(spLayersByName).sort();
    }
    if (sousPrefNames.length === 0 && typeof sp !== "undefined" && sp && sp.features) {
        sousPrefNames = [...new Set(sp.features.map((f) => (f.properties && (f.properties["SOUS-PREFE"] || f.properties.DEPARTEMEN)) || "").filter(Boolean))].sort();
    }
    if (sousPrefNames.length === 0) {
        sousPrefNames = [...new Set(LOTISSEMENTS.map((l) => l.commune).filter(Boolean))].sort();
    }

    sousPrefEl.innerHTML = "";
    const optToutes = document.createElement("option");
    optToutes.value = "";
    optToutes.textContent = "Toutes";
    sousPrefEl.appendChild(optToutes);
    sousPrefNames.forEach((name) => {
        const opt = document.createElement("option");
        opt.value = name;
        opt.textContent = name;
        sousPrefEl.appendChild(opt);
    });
}

function applyFilters() {
    const regionName = document.getElementById("geo-region").value.trim();
    const sousprefecture = document.getElementById("geo-sousprefecture").value.trim();
    const lotissement = document.getElementById("geo-lotissement").value.trim();
    const ilot = document.getElementById("geo-ilot") ? document.getElementById("geo-ilot").value.trim() : "";
    const lot = document.getElementById("geo-lot") ? document.getElementById("geo-lot").value.trim() : "";
    const status = document.getElementById("geo-statut").value.trim();

    const filtered = LOTISSEMENTS.filter((l) => {
        if (regionName && l.region !== regionName) return false;
        if (status && l.statut !== status) return false;
        if (sousprefecture && (l.commune || "") !== sousprefecture) return false;
        if (lotissement && (l.intitulé || "") !== lotissement && (l._dwg_lotiss || "") !== lotissement) return false;
        if (ilot && (l._ilot != null ? String(l._ilot).trim() : "") !== ilot) return false;
        if (lot && (l._lot != null ? String(l._lot).trim() : "") !== lot) return false;
        return true;
    });

    renderTable(filtered);
    renderLotissementsOnMap(filtered);

    currentSelectedId = null;
    updateDetailPanel(null);

    // Si une sous-préfecture est choisie : n'afficher qu'elle, zoomer dessus et la surligner
    if (sousprefecture && spLayersByName[sousprefecture] && map) {
        communesLayer.clearLayers();
        communesLayer.addLayer(spLayersByName[sousprefecture]);
        highlightAndZoomToSp(spLayersByName[sousprefecture]);
    } else {
        clearSpHighlight();
    }

    // Si une région est choisie : zoom sur la région, n'afficher que cette région et uniquement les sous-préfectures qu'elle contient
    if (regionName && map && typeof region !== "undefined" && region && region.type === "FeatureCollection" && region.features) {
        const regionFeature = region.features.find((f) => (f.properties && f.properties.REGION) === regionName);
        if (regionFeature && regionFeature.geometry) {
            renderRegionsLayer(regionName);
            const regionGeometry = regionFeature.geometry;
            communesLayer.clearLayers();
            allSpLayers.forEach((spLayer) => {
                const center = getFeatureCenter(spLayer.feature);
                if (center && pointInPolygon(center, regionGeometry)) {
                    communesLayer.addLayer(spLayer);
                }
            });
            const layer = L.geoJSON(regionFeature);
            const bounds = layer.getBounds();
            if (bounds.isValid()) {
                map.fitBounds(bounds, { padding: [40, 40], maxZoom: 10 });
            }
        }
    } else if (!regionName) {
        renderRegionsLayer();
        showAllSpLayers();
    }
}

function setupForm() {
    const form = document.getElementById("geo-search-form");
    if (form) {
        form.addEventListener("submit", (e) => {
            e.preventDefault();
            applyFilters();
        });
    }

    const regionEl = document.getElementById("geo-region");
    if (regionEl) {
        regionEl.addEventListener("change", () => {
            updateSousPrefDropdownByRegion();
            const sousPrefEl = document.getElementById("geo-sousprefecture");
            if (sousPrefEl) sousPrefEl.value = "";
        });
    }

    const lotissementEl = document.getElementById("geo-lotissement");
    if (lotissementEl) {
        lotissementEl.addEventListener("change", () => {
            const ilotEl = document.getElementById("geo-ilot");
            const lotEl = document.getElementById("geo-lot");
            if (ilotEl) ilotEl.value = "";
            if (lotEl) lotEl.value = "";
            updateIlotDropdownByLotissement();
        });
    }

    const ilotEl = document.getElementById("geo-ilot");
    if (ilotEl) {
        ilotEl.addEventListener("change", () => {
            const lotEl = document.getElementById("geo-lot");
            if (lotEl) lotEl.value = "";
            updateLotDropdownByIlot();
        });
    }

    const resetBtn = document.getElementById("geo-reset-filters");
    if (resetBtn) {
        resetBtn.addEventListener("click", () => {
            document.getElementById("geo-region").value = "";
            const geoDept = document.getElementById("geo-departement");
            if (geoDept) geoDept.value = "";
            document.getElementById("geo-sousprefecture").value = "";
            const geoLoc = document.getElementById("geo-localite");
            if (geoLoc) geoLoc.value = "";
            document.getElementById("geo-lotissement").value = "";
            const geoIlot = document.getElementById("geo-ilot");
            if (geoIlot) geoIlot.value = "";
            const geoLot = document.getElementById("geo-lot");
            if (geoLot) geoLot.value = "";
            document.getElementById("geo-statut").value = "";
            updateIlotDropdownByLotissement();
            updateLotDropdownByIlot();
            clearSpHighlight();
            showAllSpLayers();
            renderRegionsLayer();
            renderTable(LOTISSEMENTS);
            renderLotissementsOnMap(LOTISSEMENTS);
            updateDetailPanel(null);
        });
    }
}

window.addEventListener("DOMContentLoaded", () => {
    initMap();
    renderContextLayers();
    populateGeoFilters();
    setupForm();
    setupDigitizeUI();
    renderTable(LOTISSEMENTS);
    renderLotissementsOnMap(LOTISSEMENTS);
});


