// site/js/webmcp/entry.js — le seul point d'enregistrement WebMCP du site.
//
// Un site statique multi-pages : chaque page charge ce module, un
// registerTools() par document, désenregistrement au pagehide. Le SDK détecte
// la surface du navigateur et no-op quand il n'y en a pas — aucun test de
// capacité ici, aucune régression possible pour un visiteur humain.
//
// telemetry: false — le SDK envoie sinon ses propres observations à
// ingest.agentlane.com. Ce sont leurs stats, pas les nôtres, et ce flux n'est
// pas déclaré dans notre politique de confidentialité. La mesure du site passe
// par le beacon de config.js.

import { registerTools } from './vendor/nekuda-webmcp-sdk.js';
import { askSite, browseReports } from './tools/site.js';
import { requestReportTeaser } from './tools/lead.js';
import { getMarketSignals } from './tools/intel.js';
import { searchIntelligenceArchive, checkDataCoverage } from './tools/archive.js';

const tools = [askSite, browseReports, getMarketSignals, searchIntelligenceArchive, checkDataCoverage];

// Le gate teaser n'existe que sur les pages qui portent un lien de
// téléchargement : enregistrer l'outil ailleurs serait un contrat cassé.
if (document.querySelector('[data-teaser-download]')) {
  tools.push(requestReportTeaser);
}

// Outil contextuel : le calculateur n'est pilotable que sur sa page.
if (document.getElementById('modelSelect') && document.getElementById('pnlBody')) {
  const { estimateStreamingPnl } = await import('./tools/calculator.js');
  tools.push(estimateStreamingPnl);
}

const reg = registerTools(tools, { telemetry: false });
addEventListener('pagehide', () => reg.unregister(), { once: true });
