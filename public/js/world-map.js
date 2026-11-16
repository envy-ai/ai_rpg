(() => {
  const REGION_NODE_PREFIX = 'region:';
  const { getRegionColors, capturePlayerSnapshot, resolvePlayerLevel } = window.RegionLevelColors;
  let worldCyInstance = null;
  let worldGraphHost = null;
  function getWorldGraphHost(container) {
    if (!worldGraphHost) worldGraphHost = new window.AIRPG_WIDGETS.GraphHost(container, {
      createEngine: element => {
        const cytoscapeLib = window.cytoscape;
        if (!cytoscapeLib) throw new Error('Cytoscape not loaded');
        if (!cytoscapeLib.__fcoseRegistered && typeof window.cytoscapeFcose === 'function') {
          window.cytoscapeFcose(cytoscapeLib);
          cytoscapeLib.__fcoseRegistered = true;
        }
        if (!cytoscapeLib.__eulerRegistered && typeof window.cytoscapeEuler === 'function') {
          window.cytoscapeEuler(cytoscapeLib);
          cytoscapeLib.__eulerRegistered = true;
        }
        return cytoscapeLib({ container: element, textureOnViewport: false, wheelSensitivity: 1 });
      }, statusClasses: { status: 'map-placeholder' }
    });
    return worldGraphHost;
  }
  const disposeWorldGraph = event => {
    if (event.persisted) return;
    window.removeEventListener('pagehide', disposeWorldGraph);
    worldGraphHost?.destroy();
  };
  window.addEventListener('pagehide', disposeWorldGraph);
  let worldMapRequestId = 0;
  let hullOverlayInstance = null;
  let convexHullPadding = 100;
  let convexHullCornerRadius = 100;
  const VEHICLE_OVERLAY_NODE_PREFIX = 'vehicle-overlay::';
  const {
    getVehicleOverlayNodeId,
    syncVehicleOverlayPositions,
    attachVehicleOverlayPositionFollower
  } = window.VehicleOverlay.createHelpers(VEHICLE_OVERLAY_NODE_PREFIX, { respectTargetVisibility: true });

  function ensureWorldCytoscape(container) {
    if (!container) {
      throw new Error('World map container is missing.');
    }

    const host = getWorldGraphHost(container);
    worldCyInstance = null;
    const cy = host.mount();
    host.own(() => { if (worldCyInstance === cy) worldCyInstance = null; });

    cy.style([
      {
        selector: 'node',
        style: {
          'font-family': 'Inter, system-ui, -apple-system, BlinkMacSystemFont, sans-serif',
          'color': '#f0f9ff'
        }
      },
      {
        selector: 'node.location-node',
        style: {
          'shape': 'ellipse',
          'background-color': '#67e8f9',
          'label': 'data(label)',
          'font-size': '6px',
          'text-valign': 'bottom',
          'text-halign': 'center',
          'text-margin-y': '6px',
          'text-background-color': '#0f172a',
          'text-background-opacity': 0.85,
          'text-background-padding': '2px',
          'text-background-shape': 'roundrectangle',
          'text-wrap': 'wrap',
          'text-max-width': '90px',
          'width': 56,
          'height': 56,
          'border-width': 1.5,
          'border-color': '#082f49',
          'shadow-blur': 8,
          'shadow-color': 'rgba(14, 165, 233, 0.45)'
        }
      },
      {
        selector: 'node.location-node.visited',
        style: {
          'border-width': 2.5,
          'border-color': '#facc15'
        }
      },
      {
        selector: 'node.location-node.visited[imageUrl]',
        style: {
          'background-image': 'data(imageUrl)',
          'background-fit': 'cover',
          'background-clip': 'node',
          'background-position-x': '50%',
          'background-position-y': '50%',
          'background-repeat': 'no-repeat'
        }
      },
      {
        selector: 'node.location-node.stub',
        style: {
          'background-color': '#f472b6'
        }
      },
      {
        selector: 'node.region-label',
        style: {
          'shape': 'roundrectangle',
          'background-opacity': 0,
          'border-width': 0,
          'label': 'data(label)',
          'font-size': '11px',
          'font-weight': 600,
          'text-valign': 'center',
          'text-halign': 'center',
          'text-wrap': 'wrap',
          'text-max-width': '200px',
          'text-background-color': 'data(labelBackground)',
          'text-background-opacity': 0.85,
          'text-background-padding': '4px 10px',
          'text-background-shape': 'roundrectangle',
          'text-outline-width': 4,
          'text-outline-color': 'data(labelOutline)',
          'color': 'data(labelTextColor)',
          'width': 80,
          'height': 32,
          'opacity': 0.98
        }
      },
      {
        selector: 'node.region-group',
        style: {
          'background-color': 'data(groupFill)',
          'background-opacity': 0,
          'border-width': 2,
          'border-color': 'data(groupBorder)',
          'border-opacity': 0,
          'border-style': 'dashed',
          'label': '',
          'width': 20,
          'height': 20,
          'padding': '12px',
          'opacity': 1,
          'events': 'no'
        }
      },
      {
        selector: 'node.region-label:hover',
        style: {
          'cursor': 'pointer',
          'text-outline-width': 5
        }
      },
      {
        selector: 'edge',
        style: {
          'width': 2,
          'curve-style': 'straight',
          'edge-distances': 'node-position',
          'line-color': '#bae6fd',
          'target-arrow-color': '#bae6fd',
          'target-arrow-shape': 'triangle'
        }
      },
      {
        selector: 'node.region-exit-node',
        style: {
          'shape': 'roundrectangle',
          'width': 34,
          'height': 34,
          'background-color': '#10b981',
          'border-color': '#064e3b',
          'border-width': 1.5,
          'label': 'data(label)',
          'font-size': '6px',
          'font-weight': 600,
          'text-wrap': 'wrap',
          'text-max-width': '70px',
          'text-valign': 'center',
          'text-halign': 'center',
          'color': '#ecfccb',
          'text-outline-width': 2,
          'text-outline-color': 'rgba(6, 78, 59, 0.8)',
          'background-image': 'data(symbolImage)',
          'background-fit': 'cover',
          'background-clip': 'node',
          'background-opacity': 0.35,
          'padding': '4px',
          'shadow-blur': 4,
          'shadow-color': 'rgba(16, 185, 129, 0.4)',
          'events': 'no'
        }
      },
      {
        selector: 'edge.region-exit-edge',
        style: {
          'width': 1.5,
          'curve-style': 'straight',
          'line-color': '#34d399',
          'target-arrow-color': '#34d399',
          'target-arrow-shape': 'triangle',
          'target-distance-from-node': 6,
          'line-style': 'dashed'
        }
      },
      {
        selector: 'edge.bidirectional',
        style: {
          'source-arrow-shape': 'triangle',
          'source-arrow-color': '#bae6fd'
        }
      },
      {
        selector: 'node.location-node.current',
        style: {
          'border-color': '#ea580c',
          'border-width': 4,
          'shadow-blur': 18,
          'shadow-color': '#ea580c'
        }
      },
      {
        selector: 'node.vehicle-overlay',
        style: {
          'width': 1,
          'height': 1,
          'background-opacity': 0,
          'border-width': 0,
          'label': 'data(icon)',
          'font-size': '22px',
          'text-valign': 'center',
          'text-halign': 'center',
          'text-margin-y': 0,
          'text-background-opacity': 0,
          'events': 'no',
          'z-index': 9999,
          'z-compound-depth': 'top'
        }
      }
    ]);

    cy.zoomingEnabled(true);
    cy.userZoomingEnabled(true);
    cy.userPanningEnabled(true);
    worldCyInstance = cy;
    return cy;
  }

  function showWorldMapError(message = 'Unable to load world map.') {
    const container = document.getElementById('worldMapContainer');
    if (!container) {
      console.error('World map container missing; cannot render error.');
      return;
    }
    const error = document.createElement('div');
    error.className = 'map-error';
    error.textContent = message;
    getWorldGraphHost(container).status(error, { kind: 'error' });
  }

  function buildRegionLabelNodes(regions, colorLookup) {
    if (!Array.isArray(regions)) return [];
    return regions.map(region => {
      const colors = colorLookup.get(region.id);
      return {
        data: {
          id: `${REGION_NODE_PREFIX}${region.id}`,
          regionId: region.id,
          name: region.name || region.id,
          label: window.CharacterPropertyUi.mapLabel(region.name || region.id, region.characterOwnership),
          characterOwnership: region.characterOwnership,
          regionAverageLevel: region.averageLevel,
          levelDifference: colors.levelDifference,
          labelBackground: colors.labelBackground,
          labelOutline: colors.labelOutline,
          labelTextColor: colors.labelTextColor
        },
        classes: 'region-label',
        grabbable: false,
        selectable: false
      };
    });
  }

  function buildRegionGroupNodes(regions, colorLookup) {
    if (!Array.isArray(regions)) return [];
    return regions.map(region => {
      const colors = colorLookup.get(region.id);
      return {
        data: {
          id: `${REGION_NODE_PREFIX}${region.id}:group`,
          regionId: region.id,
          parent: `${REGION_NODE_PREFIX}${region.id}`,
          regionAverageLevel: region.averageLevel,
          levelDifference: colors.levelDifference,
          groupFill: colors.bubbleFill,
          groupBorder: colors.border
        },
        classes: 'region-group',
        grabbable: false,
        selectable: false
      };
    });
  }

  function buildRegionMembershipLookup(regions = []) {
    const membershipLookup = new Map();
    if (!Array.isArray(regions) || !regions.length) {
      return membershipLookup;
    }

    const index = new Map();
    for (const region of regions) {
      if (region && region.id) {
        index.set(region.id, region);
      }
    }

    const resolveMembership = (regionId, stack = new Set()) => {
      if (!regionId || !index.has(regionId)) {
        return [];
      }
      if (membershipLookup.has(regionId)) {
        return membershipLookup.get(regionId);
      }
      if (stack.has(regionId)) {
        return [regionId];
      }

      stack.add(regionId);
      const region = index.get(regionId);
      const memberships = [region.id];
      const parentId = typeof region.parentRegionId === 'string' && region.parentRegionId.trim()
        ? region.parentRegionId.trim()
        : null;
      if (parentId && index.has(parentId)) {
        memberships.push(...resolveMembership(parentId, stack));
      }
      stack.delete(regionId);

      const uniqueMemberships = Array.from(new Set(memberships));
      membershipLookup.set(regionId, uniqueMemberships);
      return uniqueMemberships;
    };

    for (const region of regions) {
      if (region && region.id) {
        resolveMembership(region.id);
      }
    }
    return membershipLookup;
  }

  function buildExitSymbolImage(symbol = '?') {
    const svg = [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">',
      '<rect width="120" height="120" fill="white" fill-opacity="0"/>',
      `<text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" font-family="\'Segoe UI\', sans-serif" font-size="80">${symbol}</text>`,
      '</svg>'
    ].join('');
    return `data:image/svg+xml,${encodeURIComponent(svg)}`;
  }

  function buildLocationNodes(locations, regionGroupLookup, regionMembershipLookup = new Map()) {
    if (!Array.isArray(locations)) {
      return { nodes: [], orphanLocations: new Map() };
    }
    const nodes = [];
    const orphanLocations = new Map();
    for (const location of locations) {
      const parentId = regionGroupLookup.get(location.regionId);
      if (!parentId) {
        orphanLocations.set(location.id, location);
        continue;
      }

      const classes = ['location-node'];
      if (location.visited) classes.push('visited');
      if (location.isStub) classes.push('stub');
      const membership = regionMembershipLookup.get(location.regionId) || (
        location.regionId ? [location.regionId] : []
      );

      nodes.push({
        data: {
          id: location.id,
          name: location.name || location.id,
          label: window.CharacterPropertyUi.mapLabel(location.name || location.id, location.characterOwnership),
          characterOwnership: location.characterOwnership,
          regionCharacterOwnership: location.regionCharacterOwnership,
          regionId: location.regionId,
          parent: parentId,
          visited: Boolean(location.visited),
          isStub: Boolean(location.isStub),
          isVehicle: Boolean(location.isVehicle),
          vehicleIcon: typeof location.vehicleIcon === 'string' ? location.vehicleIcon.trim() : null,
          imageUrl: location.image?.url || null,
          regionMembership: membership
        },
        classes: classes.join(' ')
      });
    }

    return {
      nodes,
      orphanLocations
    };
  }

  function buildOrphanExitNodes(orphanLocations, locations = [], regionGroupLookup) {
    if (!orphanLocations || orphanLocations.size === 0) {
      return { exitNodes: [], exitEdges: [] };
    }

    const exitNodes = [];
    const exitEdges = [];
    const createdExitNodes = new Map();

    for (const source of locations) {
      const sourceParent = regionGroupLookup.get(source.regionId);
      if (!sourceParent || !Array.isArray(source.exits)) {
        continue;
      }
      for (const exit of source.exits) {
        const destinationId = exit?.destination;
        if (!destinationId || !orphanLocations.has(destinationId)) {
          continue;
        }
        const orphan = orphanLocations.get(destinationId);
        const cacheKey = `${source.id}::${destinationId}`;
        let exitNodeId = createdExitNodes.get(cacheKey);
        if (!exitNodeId) {
          exitNodeId = `region-exit-${source.id}-${destinationId}`;
          createdExitNodes.set(cacheKey, exitNodeId);
          exitNodes.push({
            data: {
              id: exitNodeId,
              label: orphan.name || orphan.id,
              sourceLocationId: source.id,
              targetLocationId: orphan.id,
              parent: sourceParent,
              symbolImage: buildExitSymbolImage('?')
            },
            classes: 'region-exit-node',
            grabbable: false,
            selectable: false
          });
        }

        exitEdges.push({
          data: {
            id: `${source.id}_${exitNodeId}`,
            source: source.id,
            target: exitNodeId,
            regionExit: true
          },
          classes: 'region-exit-edge'
        });
      }
    }

    return { exitNodes, exitEdges };
  }

  function buildLocationEdges(locations, validLocationIds) {
    const locationIds = validLocationIds instanceof Set
      ? validLocationIds
      : new Set(locations.map(loc => loc.id));
    const edgeMap = new Map();

    for (const location of locations) {
      if (!locationIds.has(location.id)) {
        continue;
      }
      for (const exit of location.exits || []) {
        const destinationId = exit.destination;
        if (!destinationId || !locationIds.has(destinationId)) continue;

        const key = `${location.id}->${destinationId}`;
        const reverseKey = `${destinationId}->${location.id}`;
        const isBidirectional = exit.bidirectional !== false;

        if (edgeMap.has(reverseKey)) {
          const reverseEdge = edgeMap.get(reverseKey);
          reverseEdge.data.bidirectional = true;
          reverseEdge.classes = 'bidirectional';
          continue;
        }

        if (!edgeMap.has(key)) {
          edgeMap.set(key, {
            data: {
              id: `${location.id}_${destinationId}`,
              source: location.id,
              target: destinationId,
              bidirectional: isBidirectional
            },
            classes: isBidirectional ? 'bidirectional' : undefined
          });
        }
      }
    }

    return Array.from(edgeMap.values());
  }

  function buildVehicleOverlayNodes(regions = [], locations = []) {
    const overlays = [];
    const addedTargets = new Set();
    const addOverlay = (targetNodeId, icon = '🚗') => {
      if (!targetNodeId || addedTargets.has(targetNodeId)) {
        return;
      }
      addedTargets.add(targetNodeId);
      overlays.push({
        data: {
          id: getVehicleOverlayNodeId(targetNodeId),
          targetId: targetNodeId,
          icon: typeof icon === 'string' && icon.trim() ? icon.trim() : '🚗'
        },
        classes: 'vehicle-overlay',
        grabbable: false,
        selectable: false
      });
    };

    for (const location of locations) {
      if (!location || !location.id || !location.isVehicle) {
        continue;
      }
      addOverlay(location.id, location.vehicleIcon || '🚗');
    }

    for (const region of regions) {
      if (!region || !region.id || !region.isVehicle) {
        continue;
      }
      addOverlay(`${REGION_NODE_PREFIX}${region.id}`, region.vehicleIcon || '🚗');
    }

    return overlays;
  }

  function positionRegionLabels(cy, regions = []) {
    if (!cy) return;
    const locationNodes = cy.nodes('.location-node');
    for (const region of regions) {
      const labelNode = cy.getElementById(`${REGION_NODE_PREFIX}${region.id}`);
      if (!labelNode || !labelNode.isNode()) continue;

      const members = locationNodes.filter(node => node.data('regionId') === region.id);
      if (!members.length) {
        labelNode.style('display', 'none');
        continue;
      }
      const bounds = members.boundingBox();
      const x = bounds.x1 + (bounds.w || 0) / 2;
      const y = bounds.y1 + (bounds.h || 0) / 2;
      labelNode.unlock();
      labelNode.position({ x, y });
      labelNode.lock();
      labelNode.style('display', 'element');
    }
  }

  function applyRegionConvexHulls(cy, regions = [], colorLookup, padding, cornerRadius = 24, pathLookup = new Map()) {
    if (!cy || typeof cy.convexHulls !== 'function') {
      return null;
    }

    const plugin = cy.convexHulls({
      padding,
      cornerRadius,
      fill: 'rgba(56, 189, 248, 0.15)',
      stroke: '#38bdf8',
      lineWidth: 2
    });

    const locationNodes = cy.nodes('.location-node');
    for (const region of regions) {
      const members = locationNodes.filter(node => {
        const membership = node.data('regionMembership');
        if (Array.isArray(membership)) {
          return membership.includes(region.id);
        }
        return node.data('regionId') === region.id;
      });
      if (members.length < 3) {
        continue;
      }
      const colors = colorLookup.get(region.id);
      const path = plugin.addPath(members, {
        padding,
        cornerRadius,
        fill: colors.bubbleFill,
        stroke: colors.border,
        lineWidth: 2.5
      });
      if (path) pathLookup.set(region.id, path);
    }

    return plugin;
  }

  function ensureAdventureTabFocus() {
    if (typeof window.activateTab !== 'function') {
      document.querySelector('[data-tab="adventure"]')?.click();
    } else {
      window.activateTab('adventure');
    }

    if (window.location && window.location.hash !== '#tab-adventure') {
      window.location.hash = '#tab-adventure';
    }
  }

  function handleWorldMapTravelResult(result) {
    if (!result) {
      return;
    }
    if (typeof result.then === 'function') {
      result.then(success => {
        if (success) {
          ensureAdventureTabFocus();
        }
      }).catch(error => {
        console.warn('World map travel failed:', error);
      });
      return;
    }
    if (result === true) {
      ensureAdventureTabFocus();
    }
  }

  function attachWorldMapEvents(cy, container) {
    if (!cy || !container) return;

    cy.off('tap');
    cy.off('cxttap');

    cy.on('tap', 'node.location-node', event => {
      const node = event.target;
      if (!node) return;
      const locationId = node.id();
      if (!locationId || node.hasClass('current')) return;

      if (typeof window.travelToAdjacentLocationFromMap !== 'function') {
        return;
      }
      try {
        const travelResult = window.travelToAdjacentLocationFromMap(locationId);
        handleWorldMapTravelResult(travelResult);
      } catch (error) {
        console.warn('Failed to initiate travel from world map:', error);
      }
    });

    cy.on('cxttap', 'node.location-node', event => {
      const node = event.target;
      if (!node) return;
      const locationId = node.id();
      if (!locationId) return;

      if (event.originalEvent) {
        event.originalEvent.preventDefault?.();
        event.originalEvent.stopPropagation?.();
      }

      const anchorPoint = (() => {
        if (event.originalEvent && Number.isFinite(event.originalEvent.clientX) && Number.isFinite(event.originalEvent.clientY)) {
          return { x: event.originalEvent.clientX, y: event.originalEvent.clientY };
        }
        if (event.renderedPosition) {
          const rect = container.getBoundingClientRect();
          return {
            x: rect.left + event.renderedPosition.x,
            y: rect.top + event.renderedPosition.y
          };
        }
        return null;
      })();

      if (typeof window.openLocationContextMenuForLocationId === 'function') {
        window.openLocationContextMenuForLocationId(locationId, {
          useFloatingMenu: true,
          focusAdventureTab: false,
          anchorPoint
        });
      }
    });

    cy.on('tap', 'node.region-label', event => {
      const node = event.target;
      if (!node) return;
      const regionId = node.data('regionId');
      if (!regionId) return;
      if (typeof window.activateTab === 'function') {
        window.__AIRPG_NEXT_REGION_MAP_ID = regionId;
        window.activateTab('map');
        return;
      }
      window.loadRegionMap?.(regionId);
    });
  }

  function renderWorldMap(world, playerAtRequest) {
    if (!world) throw new Error('World data is required to render the world map.');

    const container = document.getElementById('worldMapContainer');
    if (!container) {
      throw new Error('World map container not found.');
    }

    container.classList.remove('map-placeholder');
    container.innerHTML = '';
    container.dataset.regionCount = String(world.regions?.length || 0);
    container.dataset.locationCount = String(world.locations?.length || 0);
    container.setAttribute('aria-label', 'World map of known regions and locations');

    const cy = ensureWorldCytoscape(container);
    worldCyInstance = cy;
    window.CharacterPropertyUi.bindMapOwnership(cy, getWorldGraphHost(container));
    const regions = Array.isArray(world.regions) ? world.regions : [];
    let mapPlayerLevel = resolvePlayerLevel(world, playerAtRequest, window.currentPlayerData);
    const regionColorLookup = new Map(regions.map(region => [region.id, getRegionColors(region.averageLevel, mapPlayerLevel)]));
    const regionGroupNodes = buildRegionGroupNodes(regions, regionColorLookup);
    const regionGroupLookup = new Map(regionGroupNodes.map(node => [node.data.regionId, node.data.id]));
    const regionMembershipLookup = buildRegionMembershipLookup(regions);
    const { nodes: locationNodes, orphanLocations } = buildLocationNodes(
      world.locations || [],
      regionGroupLookup,
      regionMembershipLookup
    );
    const { exitNodes, exitEdges } = buildOrphanExitNodes(orphanLocations, world.locations || [], regionGroupLookup);
    const regionLabelNodes = buildRegionLabelNodes(regions, regionColorLookup);
    const locationIdSet = new Set(locationNodes.map(node => node.data.id));
    const edges = buildLocationEdges(world.locations || [], locationIdSet);
    const vehicleOverlayNodes = buildVehicleOverlayNodes(regions, world.locations || []);

    cy.add([
      ...regionLabelNodes,
      ...regionGroupNodes,
      ...locationNodes,
      ...vehicleOverlayNodes,
      ...exitNodes,
      ...edges,
      ...exitEdges
    ]);

    attachWorldMapEvents(cy, container);
    cy.nodes('.vehicle-overlay').ungrabify();
    cy.nodes('.vehicle-overlay').lock();
    syncVehicleOverlayPositions(cy);

    attachVehicleOverlayPositionFollower(cy, { selector: 'node.location-node, node.region-label' });

    cy.nodes('node.location-node').forEach(node => {
      node.toggleClass('visited', Boolean(node.data('visited')));
      node.toggleClass('stub', Boolean(node.data('isStub')));
    });

    cy.nodes('node.location-node, node.region-label').forEach(node => {
      if (!node.data('label')) node.data('label', node.id());
    });

    cy.nodes().removeClass('current');
    if (world.currentLocationId) {
      const currentNode = cy.getElementById(world.currentLocationId);
      if (currentNode && currentNode.isNode()) currentNode.addClass('current');
    }

    const getNodeGroupId = node => {
      if (!node || !node.isNode()) {
        return null;
      }
      const parent = node.parent();
      return parent && parent.empty ? null : (parent?.id() || null);
    };

    const layoutOptions = {
      name: 'fcose',
      animate: false,
      randomize: false,
      nodeSeparation: 40,
      nodeRepulsion: 4500,
      gravity: 0.7,
      idealEdgeLength: edge => {
        const sourceGroup = getNodeGroupId(edge.source());
        const targetGroup = getNodeGroupId(edge.target());
        if (sourceGroup && targetGroup && sourceGroup !== targetGroup) {
          return 28;
        }
        return 28;
      },
      edgeElasticity: edge => {
        const sourceGroup = getNodeGroupId(edge.source());
        const targetGroup = getNodeGroupId(edge.target());
        if (sourceGroup && targetGroup && sourceGroup !== targetGroup) {
          return 0.45;
        }
        return 0.45;
      },
      padding: 32,
      nestingFactor: 1.5,
      nodeDimensionsIncludeLabels: true
    };

    const host = getWorldGraphHost(container);
    const signal = host.signal;
    let ownedHull = null;
    const regionHullPaths = new Map();
    host.listen(window, 'airpg:player-level-changed', event => {
      const snapshot = capturePlayerSnapshot(window.currentPlayerData);
      if (event.detail?.playerId !== snapshot.playerId || snapshot.playerLevel === mapPlayerLevel) return;
      mapPlayerLevel = snapshot.playerLevel;
      regions.forEach(region => regionColorLookup.set(region.id, getRegionColors(region.averageLevel, mapPlayerLevel)));
      cy.batch(() => {
        cy.nodes('node.region-label').forEach(node => {
          const colors = regionColorLookup.get(node.data('regionId'));
          node.data({ labelBackground: colors.labelBackground, labelOutline: colors.labelOutline,
            labelTextColor: colors.labelTextColor, levelDifference: colors.levelDifference });
        });
        cy.nodes('node.region-group').forEach(node => {
          const colors = regionColorLookup.get(node.data('regionId'));
          node.data({ groupFill: colors.bubbleFill, groupBorder: colors.border, levelDifference: colors.levelDifference });
        });
      });
      regionHullPaths.forEach((path, regionId) => {
        const colors = regionColorLookup.get(regionId);
        path.options.fill = colors.bubbleFill;
        path.options.stroke = colors.border;
      });
      ownedHull?.render();
    });
    host.own(() => {
      const hull = ownedHull;
      ownedHull = null;
      regionHullPaths.clear();
      if (hullOverlayInstance === hull) hullOverlayInstance = null;
      hull?.destroy();
    });
    const layout = cy.layout(layoutOptions);
    host.own(() => layout.stop());
    layout.on('layoutstop', host.guard(() => {
      positionRegionLabels(cy, regions);
      syncVehicleOverlayPositions(cy);
      const previousHull = ownedHull;
      ownedHull = null;
      if (hullOverlayInstance === previousHull) hullOverlayInstance = null;
      previousHull?.destroy();
      regionHullPaths.clear();
      if (signal.aborted) return;
      const nextHull = applyRegionConvexHulls(cy, regions, regionColorLookup, convexHullPadding, convexHullCornerRadius, regionHullPaths);
      if (signal.aborted) { nextHull?.destroy(); return; }
      ownedHull = nextHull;
      hullOverlayInstance = nextHull;
    }));

    layout.run();
  }

  async function loadWorldMap(options = {}) {
    const container = document.getElementById('worldMapContainer');
    if (!container) {
      console.warn('World map container missing; cannot load.');
      return null;
    }

    const requestId = ++worldMapRequestId;
    try {
      if (!options.silent) getWorldGraphHost(container).status('Loading world map...');
      const playerAtRequest = capturePlayerSnapshot(window.currentPlayerData);
      const response = await fetch('/api/map/world', { cache: 'no-store' });
      const data = await response.json();
      if (requestId !== worldMapRequestId) return null;
      if (!response.ok || data?.success !== true || !data.world) {
        throw new Error(data?.error || `Failed to load world map: HTTP ${response.status}; expected a successful world payload.`);
      }
      renderWorldMap(data.world, playerAtRequest);
      return data.world;
    } catch (error) {
      if (requestId === worldMapRequestId) {
        let reportedError = error;
        try { showWorldMapError(error?.message || String(error)); }
        catch (cleanupError) {
          reportedError = new AggregateError([error, cleanupError], `World map failed:\n${error.stack || error}\nError status cleanup failed:\n${cleanupError.stack || cleanupError}`, { cause: error });
        }
        window.AIRPG_PAGE_FEEDBACK.showError(reportedError, {
          returnFocus: document.getElementById('worldMapReloadButton') || container
        });
      }
      return null;
    }
  }

  window.loadWorldMap = loadWorldMap;
  window.adjustBubblePadding = function adjustBubblePadding(nextPadding, nextCornerRadius = convexHullCornerRadius) {
    const parsed = Number(nextPadding);
    if (!Number.isFinite(parsed) || parsed < 0) {
      console.warn('Ignoring invalid hull padding value:', nextPadding);
      return false;
    }
    convexHullPadding = parsed;
    const parsedRadius = Number(nextCornerRadius);
    if (Number.isFinite(parsedRadius) && parsedRadius >= 0) {
      convexHullCornerRadius = parsedRadius;
    }
    window.loadWorldMap?.({ silent: true });
    return true;
  };
})();
